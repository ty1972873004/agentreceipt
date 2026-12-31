import { readdir, stat } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { UserError, type CheckIO } from "./check.js";
import { loadConfig, type ModelPricing } from "./config.js";
import { listSessionLogs, parseSessionFile, type SessionLogFile } from "./session.js";
import type { SessionSummary } from "./types.js";
import { VERSION } from "./version.js";

export interface UsageOptions {
  cwd?: string;
  home?: string;
  since?: string;
  until?: string;
  sessionLog?: string;
  configPath?: string;
  pricing?: Record<string, ModelPricing>;
  json?: boolean;
  now?: Date;
}

export interface UsageBucket {
  sessions: number;
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens: number;
  cacheWriteTokens: number;
  reasoningTokens: number;
  totalTokens: number;
  estimatedCostUsd: number;
  pricedSessions: number;
  unpricedSessions: number;
}

export interface UsageModelRow extends UsageBucket {
  model: string;
}

export interface UsageDayRow extends UsageBucket {
  date: string;
}

export interface UsageSourceRow extends UsageBucket {
  source: string;
}

export interface UsageReport {
  schemaVersion: 1;
  toolVersion: string;
  generatedAt: string;
  range: { since?: string; until?: string };
  totals: UsageBucket;
  byDay: UsageDayRow[];
  byModel: UsageModelRow[];
  bySource: UsageSourceRow[];
  unpricedModels: string[];
}

function emptyBucket(): UsageBucket {
  return {
    sessions: 0,
    inputTokens: 0,
    outputTokens: 0,
    cacheReadTokens: 0,
    cacheWriteTokens: 0,
    reasoningTokens: 0,
    totalTokens: 0,
    estimatedCostUsd: 0,
    pricedSessions: 0,
    unpricedSessions: 0,
  };
}

function addSession(bucket: UsageBucket, session: SessionSummary): void {
  bucket.sessions += 1;
  bucket.inputTokens += session.inputTokens;
  bucket.outputTokens += session.outputTokens;
  bucket.cacheReadTokens += session.cacheReadTokens ?? 0;
  bucket.cacheWriteTokens += session.cacheWriteTokens ?? 0;
  bucket.reasoningTokens += session.reasoningTokens ?? 0;
  bucket.totalTokens += session.totalTokens;
  if (session.estimatedCostUsd !== undefined) {
    bucket.estimatedCostUsd += session.estimatedCostUsd;
    bucket.pricedSessions += 1;
  } else {
    bucket.unpricedSessions += 1;
  }
}

function parseBoundary(value: string | undefined, label: string, endOfDay: boolean, now: Date): number | undefined {
  if (value === undefined || value.trim() === "") return undefined;
  const trimmed = value.trim();
  const relative = trimmed.match(/^(\d+)([hdw])$/i);
  if (relative) {
    const amount = Number(relative[1]);
    const unit = relative[2].toLowerCase();
    const ms = unit === "h" ? 3_600_000 : unit === "d" ? 86_400_000 : 604_800_000;
    return now.getTime() - amount * ms;
  }
  const dateOnly = trimmed.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (dateOnly) {
    const start = Date.UTC(Number(dateOnly[1]), Number(dateOnly[2]) - 1, Number(dateOnly[3]));
    return endOfDay ? start + 86_400_000 - 1 : start;
  }
  const parsed = Date.parse(trimmed);
  if (!Number.isFinite(parsed)) {
    throw new UserError(`Invalid --${label} value: ${trimmed} (expected e.g. 7d, 24h, 2026-12-01, or an ISO timestamp)`);
  }
  return parsed;
}

async function walkLogs(dir: string, depth: number, files: string[]): Promise<void> {
  if (depth > 6) return;
  let entries;
  try {
    entries = await readdir(dir, { withFileTypes: true });
  } catch {
    return;
  }
  for (const entry of entries) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) await walkLogs(full, depth + 1, files);
    else if (entry.isFile() && /\.(jsonl|zstd|zst)$/.test(entry.name)) files.push(full);
  }
}

async function resolveLogFiles(opts: UsageOptions): Promise<Array<{ file: string; source?: SessionLogFile["source"]; mtimeMs?: number }>> {
  const wanted = (opts.sessionLog ?? "auto").trim();
  if (wanted === "" || wanted === "auto") {
    return listSessionLogs(opts.home ?? os.homedir());
  }
  const target = path.resolve(opts.cwd ?? process.cwd(), wanted);
  let info;
  try {
    info = await stat(target);
  } catch {
    throw new UserError(`Cannot read session log: ${target}`);
  }
  if (info.isDirectory()) {
    const files: string[] = [];
    await walkLogs(target, 0, files);
    const entries = await Promise.all(
      files.map(async (file) => {
        try {
          const fileInfo = await stat(file);
          return { file, mtimeMs: fileInfo.mtimeMs };
        } catch {
          return null;
        }
      }),
    );
    return entries.filter((entry): entry is { file: string; mtimeMs: number } => entry !== null);
  }
  return [{ file: target, mtimeMs: info.mtimeMs }];
}

function sessionTime(session: SessionSummary, fallbackMtime?: number): Date {
  const stamp = session.startedAt ?? session.endedAt;
  if (stamp) {
    const parsed = Date.parse(stamp);
    if (Number.isFinite(parsed)) return new Date(parsed);
  }
  return new Date(fallbackMtime ?? 0);
}

function formatInt(value: number): string {
  return value.toLocaleString("en-US");
}

function formatUsd(value: number): string {
  return `$${value.toFixed(value > 0 && value < 0.01 ? 4 : 2)}`;
}

export function renderUsageMarkdown(report: UsageReport): string {
  const lines: string[] = [];
  lines.push("# AgentReceipt usage", "");
  lines.push(`_Generated by agentreceipt ${report.toolVersion} at ${report.generatedAt}_`, "");
  const rangeParts: string[] = [];
  if (report.range.since) rangeParts.push(`since ${report.range.since}`);
  if (report.range.until) rangeParts.push(`until ${report.range.until}`);
  if (rangeParts.length > 0) lines.push(`**Range:** ${rangeParts.join(" · ")}`, "");
  const t = report.totals;
  lines.push(
    `**Sessions:** ${formatInt(t.sessions)} · **Tokens:** ${formatInt(t.inputTokens)} input / ${formatInt(t.outputTokens)} output` +
      (t.cacheReadTokens > 0 ? ` / ${formatInt(t.cacheReadTokens)} cache read` : "") +
      (t.reasoningTokens > 0 ? ` / ${formatInt(t.reasoningTokens)} reasoning` : "") +
      ` · **Estimated cost:** ${formatUsd(t.estimatedCostUsd)}${t.unpricedSessions > 0 ? ` (${t.unpricedSessions} session${t.unpricedSessions === 1 ? "" : "s"} unpriced)` : ""}`,
    "",
  );
  if (t.sessions === 0) {
    lines.push("No session logs matched.");
    return `${lines.join("\n")}\n`;
  }

  lines.push("## By day", "", "| Date | Sessions | Input | Output | Cache | Cost |", "|---|---|---|---|---|---|");
  for (const row of report.byDay) {
    const cache = row.cacheReadTokens + row.cacheWriteTokens;
    lines.push(
      `| ${row.date} | ${row.sessions} | ${formatInt(row.inputTokens)} | ${formatInt(row.outputTokens)} | ${formatInt(cache)} | ${formatUsd(row.estimatedCostUsd)} |`,
    );
  }

  lines.push("", "## By model", "", "| Model | Sessions | Tokens | Cost |", "|---|---|---|---|");
  for (const row of report.byModel) {
    lines.push(
      `| ${row.model.replace(/\|/g, "\\|")} | ${row.sessions} | ${formatInt(row.totalTokens)} | ${row.unpricedSessions > 0 && row.pricedSessions === 0 ? "n/a" : formatUsd(row.estimatedCostUsd)} |`,
    );
  }

  lines.push("", "## By source", "", "| Source | Sessions | Tokens | Cost |", "|---|---|---|---|");
  for (const row of report.bySource) {
    lines.push(
      `| ${row.source} | ${row.sessions} | ${formatInt(row.totalTokens)} | ${formatUsd(row.estimatedCostUsd)} |`,
    );
  }

  if (report.unpricedModels.length > 0) {
    lines.push("", `_No pricing configured for: ${report.unpricedModels.join(", ")}. Add them under \`session.pricing\` in .agentreceipt.yml._`);
  }
  return `${lines.join("\n")}\n`;
}

export async function runUsage(
  opts: UsageOptions,
  io: CheckIO,
): Promise<{ exitCode: number; report: UsageReport }> {
  const now = opts.now ?? new Date();
  const sinceMs = parseBoundary(opts.since, "since", false, now);
  const untilMs = parseBoundary(opts.until, "until", true, now);

  let pricing = opts.pricing;
  if (pricing === undefined) {
    const loaded = await loadConfig({ cwd: opts.cwd ?? process.cwd(), configPath: opts.configPath });
    for (const warning of loaded.warnings) io.stderr(`warning: ${warning}\n`);
    pricing = loaded.config.session.pricing;
  }

  const files = await resolveLogFiles(opts);
  const totals = emptyBucket();
  const days = new Map<string, UsageDayRow>();
  const models = new Map<string, UsageModelRow>();
  const sources = new Map<string, UsageSourceRow>();

  for (const entry of files) {
    let session: SessionSummary;
    try {
      session = await parseSessionFile(entry.file, { pricing, ...(entry.source ? { source: entry.source } : {}) });
    } catch (err) {
      io.stderr(`warning: skipping ${entry.file}: ${(err as Error).message}\n`);
      continue;
    }
    const when = sessionTime(session, entry.mtimeMs);
    if (sinceMs !== undefined && when.getTime() < sinceMs) continue;
    if (untilMs !== undefined && when.getTime() > untilMs) continue;

    addSession(totals, session);
    const date = when.toISOString().slice(0, 10);
    let day = days.get(date);
    if (!day) {
      day = { date, ...emptyBucket() };
      days.set(date, day);
    }
    addSession(day, session);

    const modelName = session.model ?? "(unknown)";
    let model = models.get(modelName);
    if (!model) {
      model = { model: modelName, ...emptyBucket() };
      models.set(modelName, model);
    }
    addSession(model, session);

    let source = sources.get(session.source);
    if (!source) {
      source = { source: session.source, ...emptyBucket() };
      sources.set(session.source, source);
    }
    addSession(source, session);
  }

  const round = (value: number) => Math.round(value * 1e6) / 1e6;
  const clean = <T extends UsageBucket>(bucket: T): T => ({ ...bucket, estimatedCostUsd: round(bucket.estimatedCostUsd) });
  const byDay = [...days.values()].sort((a, b) => a.date.localeCompare(b.date)).map(clean);
  const byModel = [...models.values()].sort((a, b) => b.totalTokens - a.totalTokens).map(clean);
  const bySource = [...sources.values()].sort((a, b) => b.totalTokens - a.totalTokens).map(clean);
  const unpricedModels = byModel.filter((row) => row.unpricedSessions > 0).map((row) => row.model);

  const report: UsageReport = {
    schemaVersion: 1,
    toolVersion: VERSION,
    generatedAt: now.toISOString(),
    range: {
      ...(opts.since ? { since: opts.since } : {}),
      ...(opts.until ? { until: opts.until } : {}),
    },
    totals: clean(totals),
    byDay,
    byModel,
    bySource,
    unpricedModels,
  };

  const output = opts.json ? JSON.stringify(report, null, 2) : renderUsageMarkdown(report);
  io.stdout(output.endsWith("\n") ? output : `${output}\n`);
  return { exitCode: 0, report };
}
