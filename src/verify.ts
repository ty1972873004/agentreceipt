import { readFile } from "node:fs/promises";
import path from "node:path";
import { UserError, type CheckIO } from "./check.js";
import { loadConfig, type FailOn } from "./config.js";
import { buildReceipt } from "./engine.js";
import { verifyReceiptIntegrity } from "./integrity.js";
import { collectChanges, headShort, resolveBase } from "./git.js";
import { renderJson } from "./render.js";
import { detectTestCommand, runTests } from "./test-runner.js";
import type { Conclusion, Receipt, TestEvidence } from "./types.js";
import { VERSION } from "./version.js";

export interface VerifyOptions {
  cwd: string;
  receiptPath: string;
  base?: string;
  testCmd?: string;
  noTests?: boolean;
  configPath?: string;
  failOn?: FailOn;
  json?: boolean;
}

export interface VerifyCheck {
  name: string;
  ok: boolean;
  expected: string;
  actual: string;
  detail?: string;
}

export interface VerifyReport {
  schemaVersion: 1;
  toolVersion: string;
  verifiedAt: string;
  receipt: {
    path: string;
    generatedAt: string;
    conclusion: Conclusion;
    base: string;
    head: string;
  };
  result: "VERIFIED" | "DRIFTED" | "FAILED";
  checks: VerifyCheck[];
  current: {
    conclusion: Conclusion;
    files: number;
    additions: number;
    deletions: number;
    testStatus: TestEvidence["status"];
  };
  drift: {
    filesAdded: string[];
    filesRemoved: string[];
    filesChanged: string[];
    scopeChanged: boolean;
    conclusionChanged: boolean;
  };
}

export const VERIFY_MARKER = "<!-- agentreceipt-verify -->";

const CONCLUSIONS: Conclusion[] = ["PASS", "NEEDS REVIEW", "FAIL"];

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function validateReceipt(value: unknown, receiptPath: string): Receipt {
  if (!isRecord(value) || value.schemaVersion !== 1) {
    throw new UserError(`Invalid receipt ${receiptPath}: expected schemaVersion 1`);
  }
  if (typeof value.conclusion !== "string" || !CONCLUSIONS.includes(value.conclusion as Conclusion)) {
    throw new UserError(`Invalid receipt ${receiptPath}: missing conclusion`);
  }
  if (!Array.isArray(value.changes)) throw new UserError(`Invalid receipt ${receiptPath}: missing changes`);
  if (!isRecord(value.testEvidence)) throw new UserError(`Invalid receipt ${receiptPath}: missing testEvidence`);
  if (typeof value.base !== "string") throw new UserError(`Invalid receipt ${receiptPath}: missing base`);
  return value as unknown as Receipt;
}

function signature(change: { path: string; status: string; additions: number; deletions: number }): string {
  return `${change.path}|${change.status}|${change.additions}|${change.deletions}`;
}

function scopeSignature(receipt: Receipt): string {
  const scope = receipt.scope ?? { assessed: false };
  const anchors = [...(scope.anchors ?? [])].sort();
  const outOfScope = [...(scope.outOfScope ?? [])].sort();
  return JSON.stringify({ assessed: Boolean(scope.assessed), anchors, outOfScope });
}

function listPreview(items: string[], limit = 8): string {
  if (items.length === 0) return "none";
  const shown = items.slice(0, limit).join(", ");
  return items.length > limit ? `${shown} (+${items.length - limit} more)` : shown;
}

function cell(value: string): string {
  return value.replace(/\|/g, "\\|").replace(/\r?\n/g, " ");
}

export function renderVerifyMarkdown(report: VerifyReport): string {
  const lines: string[] = [];
  lines.push(VERIFY_MARKER, "# AgentReceipt verification", "");
  lines.push(`**Result: ${report.result}**`, "");
  lines.push(`_Verified by agentreceipt ${report.toolVersion} at ${report.verifiedAt}_`, "");
  lines.push(`- **Receipt:** \`${cell(report.receipt.path)}\` (generated ${report.receipt.generatedAt}, conclusion ${report.receipt.conclusion})`);
  lines.push(
    `- **Current state:** ${report.current.conclusion} · ${report.current.files} files, +${report.current.additions} / -${report.current.deletions} · tests ${report.current.testStatus}`,
  );
  lines.push("", "## Checks", "", "| Check | Result | Expected | Actual |", "|---|---|---|---|");
  for (const check of report.checks) {
    const actual = check.detail ? `${check.actual} — ${check.detail}` : check.actual;
    lines.push(`| ${cell(check.name)} | ${check.ok ? "pass" : "fail"} | ${cell(check.expected)} | ${cell(actual)} |`);
  }
  lines.push("", "## Drift", "");
  lines.push(`- **Files added since receipt:** ${listPreview(report.drift.filesAdded)}`);
  lines.push(`- **Files removed since receipt:** ${listPreview(report.drift.filesRemoved)}`);
  lines.push(`- **Files changed since receipt:** ${listPreview(report.drift.filesChanged)}`);
  lines.push(`- **Scope changed:** ${report.drift.scopeChanged ? "yes" : "no"}`);
  lines.push(`- **Conclusion changed:** ${report.drift.conclusionChanged ? "yes" : "no"}`);
  return `${lines.join("\n")}\n`;
}

export async function runVerify(
  opts: VerifyOptions,
  io: CheckIO,
): Promise<{ exitCode: number; report: VerifyReport }> {
  const receiptPath = path.resolve(opts.cwd, opts.receiptPath);
  let receipt: Receipt;
  try {
    receipt = validateReceipt(JSON.parse(await readFile(receiptPath, "utf8")), receiptPath);
  } catch (err) {
    if (err instanceof UserError) throw err;
    throw new UserError(`Cannot read receipt: ${(err as Error).message}`);
  }

  const integrity = verifyReceiptIntegrity(receipt);

  const loaded = await loadConfig({ cwd: opts.cwd, configPath: opts.configPath });
  for (const warning of loaded.warnings) io.stderr(`warning: ${warning}\n`);
  const config = opts.failOn ? { ...loaded.config, fail_on: opts.failOn } : loaded.config;

  const base = opts.base ?? receipt.base ?? (await resolveBase(opts.cwd));
  const rawChanges = await collectChanges(opts.cwd, base);

  const recordedCommand = receipt.testEvidence.command;
  let testEvidence: TestEvidence;
  if (opts.noTests) {
    testEvidence = { status: "skipped" };
  } else {
    const command = opts.testCmd ?? recordedCommand ?? config.tests.command ?? (await detectTestCommand(opts.cwd));
    testEvidence = command
      ? await runTests({ cwd: opts.cwd, command, timeoutMs: config.tests.timeout_seconds * 1000 })
      : { status: "not-found" };
  }

  const current = buildReceipt({
    base,
    head: await headShort(opts.cwd),
    task: receipt.task,
    rawChanges,
    config,
    testEvidence,
    toolVersion: VERSION,
  });

  const recordedSigs = new Map(receipt.changes.map((change) => [change.path, signature(change)]));
  const currentSigs = new Map(current.changes.map((change) => [change.path, signature(change)]));
  const filesAdded = [...currentSigs.keys()].filter((file) => !recordedSigs.has(file));
  const filesRemoved = [...recordedSigs.keys()].filter((file) => !currentSigs.has(file));
  const filesChanged = [...currentSigs.keys()].filter((file) => recordedSigs.has(file) && recordedSigs.get(file) !== currentSigs.get(file));
  const filesOk = filesAdded.length === 0 && filesRemoved.length === 0 && filesChanged.length === 0;

  const scopeOk = scopeSignature(receipt) === scopeSignature(current);
  const conclusionOk = receipt.conclusion === current.conclusion;

  const testFailed = testEvidence.status === "failed" || testEvidence.status === "timeout";
  let testOk = true;
  let testDetail: string | undefined;
  let testExpected = `${receipt.testEvidence.status}${recordedCommand ? ` (${recordedCommand})` : ""}`;
  let testActual = `${testEvidence.status}${testEvidence.command ? ` (${testEvidence.command})` : ""}`;
  if (opts.noTests) {
    testExpected = `${receipt.testEvidence.status}${recordedCommand ? ` (${recordedCommand})` : ""}`;
    testActual = "skipped (--no-tests)";
    testDetail = "tests were not re-run";
  } else if (testFailed) {
    testOk = false;
    testDetail = `exit code ${testEvidence.exitCode ?? "unknown"}`;
  } else {
    if (recordedCommand && testEvidence.command && recordedCommand !== testEvidence.command) {
      testOk = false;
      testDetail = "test command changed since the receipt";
    }
    if (receipt.testEvidence.status === "passed" && testEvidence.status !== "passed") {
      testOk = false;
      testDetail = testDetail ?? "recorded passing tests did not reproduce";
    }
    if (receipt.testEvidence.status === "failed" && testEvidence.status === "passed") {
      testOk = false;
      testDetail = testDetail ?? "receipt recorded failing tests, but they now pass";
    }
  }

  const checks: VerifyCheck[] = [
    {
      name: "Integrity",
      ok: integrity.ok,
      expected: integrity.expected,
      actual: integrity.actual,
      ...(integrity.detail ? { detail: integrity.detail } : {}),
    },
    {
      name: "Changes",
      ok: filesOk,
      expected: `${receipt.changes.length} files`,
      actual: `${current.changes.length} files`,
      ...(filesOk ? {} : { detail: `added: ${listPreview(filesAdded)}; removed: ${listPreview(filesRemoved)}; changed: ${listPreview(filesChanged)}` }),
    },
    {
      name: "Scope",
      ok: scopeOk,
      expected: listPreview([...(receipt.scope.outOfScope ?? [])]),
      actual: listPreview([...(current.scope.outOfScope ?? [])]),
    },
    {
      name: "Tests",
      ok: testOk,
      expected: testExpected,
      actual: testActual,
      ...(testDetail ? { detail: testDetail } : {}),
    },
    {
      name: "Conclusion",
      ok: conclusionOk,
      expected: receipt.conclusion,
      actual: current.conclusion,
    },
  ];

  const result: VerifyReport["result"] = !integrity.ok || testFailed ? "FAILED" : checks.every((check) => check.ok) ? "VERIFIED" : "DRIFTED";
  const report: VerifyReport = {
    schemaVersion: 1,
    toolVersion: VERSION,
    verifiedAt: new Date().toISOString(),
    receipt: {
      path: receiptPath,
      generatedAt: receipt.generatedAt,
      conclusion: receipt.conclusion,
      base: receipt.base,
      head: receipt.head,
    },
    result,
    checks,
    current: {
      conclusion: current.conclusion,
      files: current.summary.files,
      additions: current.summary.additions,
      deletions: current.summary.deletions,
      testStatus: testEvidence.status,
    },
    drift: {
      filesAdded,
      filesRemoved,
      filesChanged,
      scopeChanged: !scopeOk,
      conclusionChanged: !conclusionOk,
    },
  };

  const output = opts.json ? renderJson(report) : renderVerifyMarkdown(report);
  io.stdout(output.endsWith("\n") ? output : `${output}\n`);
  return { exitCode: result === "VERIFIED" ? 0 : 1, report };
}
