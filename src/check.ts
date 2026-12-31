import { readFile } from "node:fs/promises";
import path from "node:path";
import { loadConfig, type FailOn } from "./config.js";
import { buildReceipt } from "./engine.js";
import { collectChanges, headShort, resolveBase } from "./git.js";
import { renderJson, renderMarkdown } from "./render.js";
import { findLatestSessionLog, parseSessionFile } from "./session.js";
import { detectTestCommand, runTests } from "./test-runner.js";
import type { Receipt, SessionSummary, TestEvidence } from "./types.js";
import { VERSION } from "./version.js";

export interface CheckOptions {
  cwd: string;
  base?: string;
  task?: string;
  taskFile?: string;
  testCmd?: string;
  noTests?: boolean;
  configPath?: string;
  configRef?: string;
  failOn?: FailOn;
  json?: boolean;
  sessionLog?: string;
  noSession?: boolean;
  session?: SessionSummary;
}

export interface CheckIO {
  stdout: (s: string) => void;
  stderr: (s: string) => void;
}

export class UserError extends Error {}

const FAIL_ON_VALUES: FailOn[] = ["high", "medium", "never"];

export async function runCheck(
  opts: CheckOptions,
  io: CheckIO,
): Promise<{ exitCode: number; receipt: Receipt }> {
  if (opts.failOn && !FAIL_ON_VALUES.includes(opts.failOn)) {
    throw new UserError(`Invalid --fail-on value: ${opts.failOn} (expected high, medium, or never)`);
  }

  let rawTask = opts.task;
  if (rawTask === undefined && opts.taskFile) {
    try {
      rawTask = await readFile(path.resolve(opts.cwd, opts.taskFile), "utf8");
    } catch (err) {
      throw new UserError(`Cannot read task file: ${(err as Error).message}`);
    }
  }
  const task = rawTask && rawTask.trim() !== "" ? rawTask.trim() : null;

  const loaded = await loadConfig({ cwd: opts.cwd, configPath: opts.configPath, ref: opts.configRef });
  for (const warning of loaded.warnings) io.stderr(`warning: ${warning}\n`);
  const config = opts.failOn ? { ...loaded.config, fail_on: opts.failOn } : loaded.config;

  const baseSha = await resolveBase(opts.cwd, opts.base);
  const rawChanges = await collectChanges(opts.cwd, baseSha);

  let testEvidence: TestEvidence;
  if (opts.noTests) {
    testEvidence = { status: "skipped" };
  } else {
    const command = opts.testCmd ?? config.tests.command ?? (await detectTestCommand(opts.cwd));
    testEvidence = command
      ? await runTests({ cwd: opts.cwd, command, timeoutMs: config.tests.timeout_seconds * 1000 })
      : { status: "not-found" };
  }

  let session = opts.session;
  if (!session && !opts.noSession) {
    const configured = opts.sessionLog ?? config.session.log ?? undefined;
    if (configured !== undefined && configured !== null && configured.trim() !== "") {
      const wanted = configured.trim();
      const logPath = wanted === "auto" ? await findLatestSessionLog() : path.resolve(opts.cwd, wanted);
      if (logPath === null) {
        io.stderr("warning: no session log found; continuing without session cost\n");
      } else {
        session = await parseSessionFile(logPath, { pricing: config.session.pricing });
      }
    }
  }

  const receipt = buildReceipt({
    base: baseSha,
    head: await headShort(opts.cwd),
    task,
    rawChanges,
    config,
    testEvidence,
    ...(session ? { session } : {}),
    toolVersion: VERSION,
  });

  const output = opts.json ? renderJson(receipt) : renderMarkdown(receipt);
  io.stdout(output.endsWith("\n") ? output : `${output}\n`);

  return { exitCode: receipt.conclusion === "FAIL" ? 1 : 0, receipt };
}
