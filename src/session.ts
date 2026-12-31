import { readFile, readdir, stat } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import zlib from "node:zlib";
import type { ModelPricing } from "./config.js";
import type { SessionSummary } from "./types.js";

interface TokenTotals {
  input: number;
  output: number;
  cacheRead: number;
  cacheWrite: number;
  reasoning: number;
}

interface Accumulator {
  claude: boolean;
  dsh: boolean;
  codex: boolean;
  generic: boolean;
  sessionId?: string;
  models: Map<string, number>;
  totals: TokenTotals;
  authoritativeCost?: number;
  authoritativeTotals?: TokenTotals;
  codexTotalUsage?: TokenTotals;
  codexLastSum?: TokenTotals;
  seenIds: Set<string>;
  toolCalls: number;
  commands: string[];
  firstTime?: number;
  lastTime?: number;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function num(value: unknown): number {
  return typeof value === "number" && Number.isFinite(value) && value > 0 ? value : 0;
}

function emptyAccumulator(): Accumulator {
  return {
    claude: false,
    dsh: false,
    codex: false,
    generic: false,
    models: new Map(),
    totals: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, reasoning: 0 },
    seenIds: new Set(),
    toolCalls: 0,
    commands: [],
  };
}

function bumpModel(acc: Accumulator, model: unknown): void {
  if (typeof model !== "string" || model.trim() === "") return;
  const name = model.trim();
  acc.models.set(name, (acc.models.get(name) ?? 0) + 1);
}

function touch(acc: Accumulator, time: unknown): void {
  let ms: number | undefined;
  if (typeof time === "number" && Number.isFinite(time)) ms = time > 1e12 ? time : time * 1000;
  else if (typeof time === "string") {
    const parsed = Date.parse(time);
    if (Number.isFinite(parsed)) ms = parsed;
  }
  if (ms === undefined) return;
  if (acc.firstTime === undefined || ms < acc.firstTime) acc.firstTime = ms;
  if (acc.lastTime === undefined || ms > acc.lastTime) acc.lastTime = ms;
}

function addCommand(acc: Accumulator, command: unknown): void {
  if (typeof command !== "string") return;
  const trimmed = command.replace(/\s+/g, " ").trim().slice(0, 200);
  if (trimmed === "" || acc.commands.includes(trimmed) || acc.commands.length >= 20) return;
  acc.commands.push(trimmed);
}

const SHELL_TOOL_NAMES = new Set(["bash", "shell", "sh", "exec", "terminal", "run_command", "run_shell", "bash_local", "bash-local"]);

function extractCommand(args: unknown): string | undefined {
  if (typeof args === "string") {
    try {
      return extractCommand(JSON.parse(args));
    } catch {
      return undefined;
    }
  }
  if (!isRecord(args)) return undefined;
  for (const key of ["command", "cmd", "script"]) {
    const value = args[key];
    if (typeof value === "string") return value;
    if (Array.isArray(value) && value.every((part) => typeof part === "string")) return value.join(" ");
  }
  return undefined;
}

function addUsage(acc: Accumulator, usage: unknown): void {
  if (!isRecord(usage)) return;
  const input = num(usage.input_tokens ?? usage.inputTokens);
  const output = num(usage.output_tokens ?? usage.outputTokens);
  const cacheRead = num(usage.cache_read_input_tokens ?? usage.cacheReadInputTokens ?? usage.cacheReadTokens);
  const cacheWrite = num(
    usage.cache_creation_input_tokens ?? usage.cacheCreationInputTokens ?? usage.cacheWriteTokens ?? usage.cacheCreationTokens,
  );
  const reasoning = num(usage.reasoning_tokens ?? usage.reasoningTokens ?? usage.thinkingTokens);
  acc.totals.input += input;
  acc.totals.output += output;
  acc.totals.cacheRead += cacheRead;
  acc.totals.cacheWrite += cacheWrite;
  acc.totals.reasoning += reasoning;
}

function scanToolUses(acc: Accumulator, content: unknown): void {
  if (!Array.isArray(content)) return;
  for (const block of content) {
    if (!isRecord(block)) continue;
    const kind = block.type;
    if (kind !== "tool_use" && kind !== "tool-call" && kind !== "tool_call") continue;
    acc.toolCalls += 1;
    const name = typeof block.name === "string" ? block.name.toLowerCase() : "";
    if (SHELL_TOOL_NAMES.has(name)) {
      addCommand(acc, extractCommand(block.input ?? block.arguments));
    }
  }
}

function scanClaudeAssistant(acc: Accumulator, entry: Record<string, unknown>): void {
  acc.claude = true;
  touch(acc, entry.timestamp);
  if (typeof entry.sessionId === "string") acc.sessionId = entry.sessionId;
  const message = entry.message;
  if (!isRecord(message)) return;
  const id = typeof message.id === "string" ? message.id : undefined;
  const duplicate = id !== undefined && acc.seenIds.has(id);
  if (id !== undefined && duplicate) {
    // Claude Code writes one JSONL line per content block for the same API message.
    scanToolUses(acc, message.content);
    return;
  }
  if (id !== undefined) acc.seenIds.add(id);
  bumpModel(acc, message.model);
  addUsage(acc, message.usage);
  scanToolUses(acc, message.content);
}

function scanClaudeCostState(acc: Accumulator, entry: Record<string, unknown>): void {
  acc.claude = true;
  if (typeof entry.totalCostUSD === "number" && Number.isFinite(entry.totalCostUSD)) {
    acc.authoritativeCost = entry.totalCostUSD;
  }
  if (!isRecord(entry.modelUsage)) return;
  const totals: TokenTotals = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, reasoning: 0 };
  let seen = false;
  for (const [model, value] of Object.entries(entry.modelUsage)) {
    if (!isRecord(value)) continue;
    seen = true;
    bumpModel(acc, model);
    totals.input += num(value.inputTokens);
    totals.output += num(value.outputTokens);
    totals.cacheRead += num(value.cacheReadInputTokens);
    totals.cacheWrite += num(value.cacheCreationInputTokens);
    totals.reasoning += num(value.thinkingTokens);
  }
  if (seen) acc.authoritativeTotals = totals;
}

function scanDshEvent(acc: Accumulator, entry: Record<string, unknown>): void {
  acc.dsh = true;
  if (entry.type === "session") {
    if (typeof entry.id === "string") acc.sessionId = entry.id;
    touch(acc, entry.createdAt);
    return;
  }
  touch(acc, entry.time);
  const data = isRecord(entry.data) ? entry.data : {};
  if (entry.type === "request/header") {
    const header = isRecord(data.header) ? data.header : {};
    const config = isRecord(header.config) ? header.config : {};
    bumpModel(acc, config.model);
    return;
  }
  if (entry.type === "assistant/message") {
    const key = `dsh:${String(data.turn)}:${String(data.step)}`;
    if (!acc.seenIds.has(key)) {
      acc.seenIds.add(key);
      addUsage(acc, data.usage);
    }
    const message = isRecord(data.message) ? data.message : {};
    if (isRecord(message.source)) bumpModel(acc, message.source.model);
    scanToolUses(acc, message.content);
    return;
  }
  if (entry.type === "tool/call") {
    acc.toolCalls += 1;
    const name = typeof data.name === "string" ? data.name.toLowerCase() : "";
    if (SHELL_TOOL_NAMES.has(name)) addCommand(acc, extractCommand(data.arguments ?? data.args));
    return;
  }
  if (entry.type === "assistant/chunk" && isRecord(data.chunk) && data.chunk.type === "usage") {
    const key = `dsh-usage:${String(data.turn)}:${String(data.step)}`;
    if (!acc.seenIds.has(key)) {
      acc.seenIds.add(key);
      addUsage(acc, data.chunk.usage);
    }
  }
}

function codexTokens(usage: unknown): TokenTotals | undefined {
  if (!isRecord(usage)) return undefined;
  const input = num(usage.input_tokens ?? usage.inputTokens);
  const output = num(usage.output_tokens ?? usage.outputTokens);
  const cacheRead = num(usage.cached_input_tokens ?? usage.cache_read_input_tokens ?? usage.cacheReadInputTokens);
  const reasoning = num(usage.reasoning_output_tokens ?? usage.reasoning_tokens);
  if (input + output + cacheRead + reasoning === 0) return undefined;
  return { input, output, cacheRead, cacheWrite: 0, reasoning };
}

function addTotals(target: TokenTotals, add: TokenTotals): void {
  target.input += add.input;
  target.output += add.output;
  target.cacheRead += add.cacheRead;
  target.cacheWrite += add.cacheWrite;
  target.reasoning += add.reasoning;
}

const CODEX_ENTRY_TYPES = new Set(["session_meta", "turn_context", "event_msg", "response_item"]);

function scanCodexEntry(acc: Accumulator, entry: Record<string, unknown>): void {
  acc.codex = true;
  touch(acc, entry.timestamp ?? entry.time);
  const payload = isRecord(entry.payload) ? entry.payload : {};
  if (entry.type === "session_meta") {
    if (typeof payload.id === "string") acc.sessionId = payload.id;
    return;
  }
  if (entry.type === "turn_context") {
    bumpModel(acc, payload.model);
    return;
  }
  if (entry.type === "event_msg" && payload.type === "token_count") {
    const info = isRecord(payload.info) ? payload.info : {};
    const total = codexTokens(info.total_token_usage);
    if (total) {
      acc.codexTotalUsage = total;
    } else {
      const last = codexTokens(info.last_token_usage);
      if (last) {
        acc.codexLastSum ??= { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, reasoning: 0 };
        addTotals(acc.codexLastSum, last);
      }
    }
    return;
  }
  if (entry.type === "response_item" && (payload.type === "function_call" || payload.type === "custom_tool_call")) {
    acc.toolCalls += 1;
    const name = typeof payload.name === "string" ? payload.name.toLowerCase() : "";
    if (SHELL_TOOL_NAMES.has(name) || name === "exec_command" || name === "shell_command" || name === "local_shell") {
      addCommand(acc, extractCommand(payload.arguments ?? payload.input));
    }
  }
}

function scanGenericEntry(acc: Accumulator, entry: Record<string, unknown>): void {
  acc.generic = true;
  touch(acc, entry.timestamp ?? entry.time ?? entry.createdAt);
  if (typeof entry.sessionId === "string" && !acc.sessionId) acc.sessionId = entry.sessionId;
  bumpModel(acc, entry.model);
  const usage = isRecord(entry.usage) ? entry.usage : isRecord(entry.data) && isRecord(entry.data.usage) ? entry.data.usage : undefined;
  if (usage) {
    const id = typeof entry.id === "string" ? entry.id : undefined;
    if (id === undefined || !acc.seenIds.has(id)) {
      if (id !== undefined) acc.seenIds.add(id);
      addUsage(acc, usage);
    }
  }
  if (entry.type === "tool_use" || entry.type === "tool-call") {
    acc.toolCalls += 1;
    const name = typeof entry.name === "string" ? entry.name.toLowerCase() : "";
    if (SHELL_TOOL_NAMES.has(name)) addCommand(acc, extractCommand(entry.input ?? entry.arguments));
  }
}

function normalizeModelKey(value: string): string {
  return value.trim().toLowerCase();
}

export function resolvePricing(
  model: string | undefined,
  pricing: Record<string, ModelPricing> | undefined,
): { key: string; pricing: ModelPricing } | undefined {
  if (!model || !pricing) return undefined;
  const wanted = normalizeModelKey(model);
  const entries = Object.entries(pricing).map(([key, value]) => [normalizeModelKey(key), key, value] as const);
  const exact = entries.find(([normalized]) => normalized === wanted);
  if (exact) return { key: exact[1], pricing: exact[2] };
  const prefixMatches = entries
    .filter(([normalized]) => wanted.startsWith(normalized) || normalized.startsWith(wanted))
    .sort((a, b) => b[0].length - a[0].length);
  if (prefixMatches.length > 0) return { key: prefixMatches[0][1], pricing: prefixMatches[0][2] };
  return undefined;
}

export function estimateCost(totals: TokenTotals, pricing: ModelPricing): number {
  const perMillion =
    totals.input * pricing.input +
    totals.output * pricing.output +
    totals.cacheRead * (pricing.cache_read ?? 0) +
    totals.cacheWrite * (pricing.cache_write ?? pricing.input ?? 0);
  return Math.round((perMillion / 1_000_000) * 1e6) / 1e6;
}

export interface ParseSessionOptions {
  pricing?: Record<string, ModelPricing>;
  source?: string;
  file?: string;
}

export function parseSessionText(text: string, opts: ParseSessionOptions = {}): SessionSummary {
  const acc = emptyAccumulator();
  for (const line of text.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (trimmed === "") continue;
    let entry: unknown;
    try {
      entry = JSON.parse(trimmed);
    } catch {
      continue;
    }
    if (!isRecord(entry)) continue;
    const type = typeof entry.type === "string" ? entry.type : "";
    if (type === "assistant" && isRecord(entry.message)) {
      scanClaudeAssistant(acc, entry);
    } else if (type === "cost-state") {
      scanClaudeCostState(acc, entry);
    } else if (type === "session" || type === "assistant/message" || type === "tool/call" || type === "request/header" || type === "assistant/chunk") {
      scanDshEvent(acc, entry);
    } else if (CODEX_ENTRY_TYPES.has(type) && isRecord(entry.payload)) {
      scanCodexEntry(acc, entry);
    } else if (isRecord(entry.message) && Array.isArray(entry.message.content)) {
      // Claude Code user/tool-result entries; keep timestamps and session id only.
      acc.claude = true;
      touch(acc, entry.timestamp);
      if (typeof entry.sessionId === "string") acc.sessionId = entry.sessionId;
    } else {
      scanGenericEntry(acc, entry);
    }
  }

  const totals = acc.authoritativeTotals ?? acc.codexTotalUsage ?? acc.codexLastSum ?? acc.totals;
  const totalTokens = totals.input + totals.output + totals.cacheRead + totals.cacheWrite;
  const model = [...acc.models.entries()].sort((a, b) => b[1] - a[1])[0]?.[0];
  const matched = resolvePricing(model, opts.pricing);
  let estimatedCostUsd: number | undefined;
  let costSource: "authoritative" | "pricing" | undefined;
  if (acc.authoritativeCost !== undefined) {
    estimatedCostUsd = Math.round(acc.authoritativeCost * 1e6) / 1e6;
    costSource = "authoritative";
  } else if (matched) {
    estimatedCostUsd = estimateCost(totals, matched.pricing);
    costSource = "pricing";
  }

  const source = acc.dsh ? "dsh" : acc.codex ? "codex" : acc.claude ? "claude-code" : (opts.source ?? "generic");
  const summary: SessionSummary = {
    source,
    ...(opts.file ? { file: opts.file } : {}),
    ...(acc.sessionId ? { sessionId: acc.sessionId } : {}),
    ...(model ? { model } : {}),
    inputTokens: totals.input,
    outputTokens: totals.output,
    ...(totals.cacheRead > 0 ? { cacheReadTokens: totals.cacheRead } : {}),
    ...(totals.cacheWrite > 0 ? { cacheWriteTokens: totals.cacheWrite } : {}),
    ...(totals.reasoning > 0 ? { reasoningTokens: totals.reasoning } : {}),
    totalTokens,
    ...(estimatedCostUsd !== undefined ? { estimatedCostUsd, costSource } : {}),
    ...(acc.toolCalls > 0 ? { toolCalls: acc.toolCalls } : {}),
    ...(acc.commands.length > 0 ? { commands: acc.commands } : {}),
    ...(acc.firstTime !== undefined && acc.lastTime !== undefined
      ? { durationMs: Math.max(0, acc.lastTime - acc.firstTime), startedAt: new Date(acc.firstTime).toISOString(), endedAt: new Date(acc.lastTime).toISOString() }
      : {}),
  };
  return summary;
}

export async function parseSessionFile(filePath: string, opts: ParseSessionOptions = {}): Promise<SessionSummary> {
  let buffer: Buffer;
  try {
    buffer = await readFile(filePath);
  } catch (err) {
    throw new Error(`Cannot read session log ${filePath}: ${(err as Error).message}`);
  }
  let text: string;
  if (filePath.endsWith(".zstd") || filePath.endsWith(".zst")) {
    const zstd = (zlib as unknown as { zstdDecompressSync?: (input: Buffer) => Buffer }).zstdDecompressSync;
    if (typeof zstd !== "function") throw new Error("Reading .zstd session logs requires Node.js 22.15+ or 24+");
    text = zstd(buffer).toString("utf8");
  } else {
    text = buffer.toString("utf8");
  }
  return parseSessionText(text, { ...opts, file: opts.file ?? filePath });
}

async function newestFile(files: string[]): Promise<string | null> {
  let best: { file: string; mtime: number } | null = null;
  for (const file of files) {
    try {
      const info = await stat(file);
      if (!info.isFile()) continue;
      if (best === null || info.mtimeMs > best.mtime) best = { file, mtime: info.mtimeMs };
    } catch {
      // unreadable entry, ignore
    }
  }
  return best?.file ?? null;
}

async function claudeSessionFiles(home: string): Promise<string[]> {
  const root = path.join(home, ".claude", "projects");
  const files: string[] = [];
  let projects: string[];
  try {
    projects = await readdir(root);
  } catch {
    return files;
  }
  for (const project of projects) {
    try {
      const entries = await readdir(path.join(root, project));
      for (const entry of entries) {
        if (entry.endsWith(".jsonl")) files.push(path.join(root, project, entry));
      }
    } catch {
      // skip unreadable project directory
    }
  }
  return files;
}

async function walkSessionFiles(dir: string, depth: number, files: string[]): Promise<void> {
  if (depth > 6) return;
  let entries: Array<{ name: string; isDirectory(): boolean; isFile(): boolean }>;
  try {
    entries = await readdir(dir, { withFileTypes: true });
  } catch {
    return;
  }
  for (const entry of entries) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) await walkSessionFiles(full, depth + 1, files);
    else if (entry.isFile() && entry.name.endsWith(".jsonl")) files.push(full);
  }
}

async function codexSessionFiles(home: string): Promise<string[]> {
  const files: string[] = [];
  await walkSessionFiles(path.join(home, ".codex", "sessions"), 0, files);
  return files;
}

async function dshSessionFiles(home: string): Promise<string[]> {
  const root = path.join(home, ".dsh", "sessions");
  const files: string[] = [];
  let workspaces: string[];
  try {
    workspaces = await readdir(root);
  } catch {
    return files;
  }
  for (const workspace of workspaces) {
    try {
      const sessions = await readdir(path.join(root, workspace));
      for (const session of sessions) {
        const dir = path.join(root, workspace, session);
        try {
          const entries = await readdir(dir);
          for (const entry of entries) {
            if (/^session\..*\.jsonl(\.zstd)?$/.test(entry)) files.push(path.join(dir, entry));
          }
        } catch {
          // skip
        }
      }
    } catch {
      // skip
    }
  }
  return files;
}

export interface SessionLogFile {
  file: string;
  mtimeMs: number;
  source: "claude-code" | "dsh" | "codex";
}

export async function listSessionLogs(home: string = os.homedir()): Promise<SessionLogFile[]> {
  const [claude, dsh, codex] = await Promise.all([
    claudeSessionFiles(home),
    dshSessionFiles(home),
    codexSessionFiles(home),
  ]);
  const tagged: Array<{ file: string; source: SessionLogFile["source"] }> = [
    ...claude.map((file) => ({ file, source: "claude-code" as const })),
    ...dsh.map((file) => ({ file, source: "dsh" as const })),
    ...codex.map((file) => ({ file, source: "codex" as const })),
  ];
  const withTimes = await Promise.all(
    tagged.map(async (entry) => {
      try {
        const info = await stat(entry.file);
        return { ...entry, mtimeMs: info.mtimeMs };
      } catch {
        return null;
      }
    }),
  );
  return withTimes.filter((entry): entry is SessionLogFile => entry !== null).sort((a, b) => b.mtimeMs - a.mtimeMs);
}

export async function findLatestSessionLog(home: string = os.homedir()): Promise<string | null> {
  const logs = await listSessionLogs(home);
  if (logs.length > 0) return logs[0].file;
  const [claude, dsh] = await Promise.all([
    claudeSessionFiles(home).then(newestFile),
    dshSessionFiles(home).then(newestFile),
  ]);
  if (claude && dsh) {
    const [a, b] = await Promise.all([stat(claude), stat(dsh)]);
    return a.mtimeMs >= b.mtimeMs ? claude : dsh;
  }
  return claude ?? dsh;
}
