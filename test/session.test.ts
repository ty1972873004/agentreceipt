import { mkdir, mkdtemp, rm, utimes, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import zlib from "node:zlib";
import { afterEach, describe, expect, it } from "vitest";
import { renderMarkdown } from "../src/render.js";
import {
  estimateCost,
  findLatestSessionLog,
  listSessionLogs,
  parseSessionFile,
  parseSessionText,
  resolvePricing,
} from "../src/session.js";
import { buildReceipt } from "../src/engine.js";
import { DEFAULT_CONFIG } from "../src/config.js";
import { VERSION } from "../src/version.js";

const extraDirs: string[] = [];
afterEach(async () => {
  await Promise.all(extraDirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })));
});

const CLAUDE_LOG = [
  JSON.stringify({ type: "user", sessionId: "sess-1", timestamp: "2026-12-31T10:00:00.000Z", message: { role: "user", content: "add a test" } }),
  JSON.stringify({
    type: "assistant",
    sessionId: "sess-1",
    timestamp: "2026-12-31T10:00:05.000Z",
    message: {
      id: "msg_1",
      role: "assistant",
      model: "claude-sonnet-4-5",
      usage: { input_tokens: 1000, output_tokens: 500, cache_read_input_tokens: 2000, cache_creation_input_tokens: 300 },
      content: [{ type: "tool_use", name: "Bash", input: { command: "npm test" } }],
    },
  }),
  JSON.stringify({
    type: "assistant",
    sessionId: "sess-1",
    timestamp: "2026-12-31T10:00:06.000Z",
    message: {
      id: "msg_1",
      role: "assistant",
      model: "claude-sonnet-4-5",
      usage: { input_tokens: 1000, output_tokens: 500, cache_read_input_tokens: 2000, cache_creation_input_tokens: 300 },
      content: [{ type: "tool_use", name: "Read", input: { file_path: "README.md" } }],
    },
  }),
  JSON.stringify({
    type: "assistant",
    sessionId: "sess-1",
    timestamp: "2026-12-31T10:01:05.000Z",
    message: {
      id: "msg_2",
      role: "assistant",
      model: "claude-sonnet-4-5",
      usage: { input_tokens: 200, output_tokens: 100, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 },
      content: [{ type: "text", text: "done" }],
    },
  }),
].join("\n");

const PRICING = { "claude-sonnet-4-5": { input: 3, output: 15, cache_read: 0.3, cache_write: 3.75 } };

describe("parseSessionText", () => {
  it("parses a Claude Code session, dedupes message ids and counts tool calls", () => {
    const summary = parseSessionText(CLAUDE_LOG, { pricing: PRICING, file: "/tmp/session.jsonl" });
    expect(summary.source).toBe("claude-code");
    expect(summary.sessionId).toBe("sess-1");
    expect(summary.model).toBe("claude-sonnet-4-5");
    expect(summary.inputTokens).toBe(1200);
    expect(summary.outputTokens).toBe(600);
    expect(summary.cacheReadTokens).toBe(2000);
    expect(summary.cacheWriteTokens).toBe(300);
    expect(summary.totalTokens).toBe(4100);
    expect(summary.toolCalls).toBe(2);
    expect(summary.commands).toEqual(["npm test"]);
    expect(summary.durationMs).toBe(65000);
    expect(summary.startedAt).toBe("2026-12-31T10:00:00.000Z");
    expect(summary.endedAt).toBe("2026-12-31T10:01:05.000Z");
    expect(summary.file).toBe("/tmp/session.jsonl");
  });

  it("computes estimated cost from configured pricing", () => {
    const summary = parseSessionText(CLAUDE_LOG, { pricing: PRICING });
    expect(summary.costSource).toBe("pricing");
    expect(summary.estimatedCostUsd).toBeCloseTo(0.014325, 6);
  });

  it("prefers authoritative cost-state totals when Claude Code reports them", () => {
    const withCostState = `${CLAUDE_LOG}\n${JSON.stringify({
      type: "cost-state",
      sessionId: "sess-1",
      totalCostUSD: 0.42,
      modelUsage: {
        "claude-sonnet-4-5": {
          inputTokens: 5000,
          outputTokens: 700,
          cacheReadInputTokens: 9000,
          cacheCreationInputTokens: 100,
          thinkingTokens: 50,
        },
      },
    })}`;
    const summary = parseSessionText(withCostState, { pricing: PRICING });
    expect(summary.estimatedCostUsd).toBe(0.42);
    expect(summary.costSource).toBe("authoritative");
    expect(summary.inputTokens).toBe(5000);
    expect(summary.outputTokens).toBe(700);
    expect(summary.cacheReadTokens).toBe(9000);
    expect(summary.cacheWriteTokens).toBe(100);
    expect(summary.reasoningTokens).toBe(50);
  });

  it("parses a DSH session JSONL with usage and tool calls", () => {
    const dshLog = [
      JSON.stringify({ type: "session", version: 4, id: "session-abc", createdAt: 1798699529000, cwd: "/tmp/repo" }),
      JSON.stringify({ type: "request/header", seq: 1, time: 1798699529000, data: { header: { config: { model: "deepseek-v4.1-flash", provider: "capy" } } } }),
      JSON.stringify({ type: "assistant/message", seq: 2, time: 1798699530000, data: { turn: 1, step: 1, usage: { inputTokens: 1000, outputTokens: 200, reasoningTokens: 50 }, message: { role: "assistant", content: [] } } }),
      JSON.stringify({ type: "tool/call", seq: 3, time: 1798699535000, data: { turn: 1, step: 1, callId: "c1", name: "bash", arguments: JSON.stringify({ command: "npm test" }) } }),
      JSON.stringify({ type: "turn/end", seq: 4, time: 1798699540000, data: { turn: 1, reason: { kind: "completed" } } }),
    ].join("\n");
    const summary = parseSessionText(dshLog);
    expect(summary.source).toBe("dsh");
    expect(summary.sessionId).toBe("session-abc");
    expect(summary.model).toBe("deepseek-v4.1-flash");
    expect(summary.inputTokens).toBe(1000);
    expect(summary.outputTokens).toBe(200);
    expect(summary.reasoningTokens).toBe(50);
    expect(summary.toolCalls).toBe(1);
    expect(summary.commands).toEqual(["npm test"]);
    expect(summary.durationMs).toBe(11000);
  });

  it("parses generic JSONL usage entries", () => {
    const log = [
      JSON.stringify({ type: "assistant", id: "a1", model: "gpt-x", usage: { input_tokens: 100, output_tokens: 20 } }),
      JSON.stringify({ type: "assistant", id: "a2", model: "gpt-x", usage: { input_tokens: 50, output_tokens: 10 } }),
    ].join("\n");
    const summary = parseSessionText(log);
    expect(summary.source).toBe("generic");
    expect(summary.inputTokens).toBe(150);
    expect(summary.outputTokens).toBe(30);
    expect(summary.totalTokens).toBe(180);
    expect(summary.estimatedCostUsd).toBeUndefined();
  });
});

describe("pricing helpers", () => {
  it("matches exact and dated model names", () => {
    expect(resolvePricing("claude-sonnet-4-5-20250929", PRICING)?.key).toBe("claude-sonnet-4-5");
    expect(resolvePricing("CLAUDE-SONNET-4-5", PRICING)?.key).toBe("claude-sonnet-4-5");
    expect(resolvePricing("unknown-model", PRICING)).toBeUndefined();
  });

  it("estimates cost per million tokens", () => {
    expect(estimateCost({ input: 1_000_000, output: 0, cacheRead: 0, cacheWrite: 0, reasoning: 0 }, { input: 3, output: 15 })).toBe(3);
    expect(estimateCost({ input: 0, output: 1_000_000, cacheRead: 0, cacheWrite: 0, reasoning: 0 }, { input: 3, output: 15 })).toBe(15);
  });
});

describe("parseSessionFile and discovery", () => {
  it("reads plain and zstd-compressed session logs", async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), "agentreceipt-session-"));
    extraDirs.push(dir);
    const plain = path.join(dir, "session.jsonl");
    await writeFile(plain, CLAUDE_LOG);
    const plainSummary = await parseSessionFile(plain, { pricing: PRICING });
    expect(plainSummary.inputTokens).toBe(1200);

    const compressed = path.join(dir, "session.v4.jsonl.zstd");
    const zstd = (zlib as unknown as { zstdCompressSync?: (input: Buffer) => Buffer }).zstdCompressSync;
    if (typeof zstd === "function") {
      await writeFile(compressed, zstd(Buffer.from(CLAUDE_LOG, "utf8")));
      const compressedSummary = await parseSessionFile(compressed, { pricing: PRICING });
      expect(compressedSummary.inputTokens).toBe(1200);
    }
  });

  it("finds the newest Claude Code or DSH session log under a home directory", async () => {
    const home = await mkdtemp(path.join(os.tmpdir(), "agentreceipt-home-"));
    extraDirs.push(home);
    const claudeDir = path.join(home, ".claude", "projects", "-tmp-repo");
    const dshDir = path.join(home, ".dsh", "sessions", "ws", "session-1");
    await mkdir(claudeDir, { recursive: true });
    await mkdir(dshDir, { recursive: true });
    const claudeFile = path.join(claudeDir, "old.jsonl");
    const dshFile = path.join(dshDir, "session.v4.jsonl.zstd");
    await writeFile(claudeFile, CLAUDE_LOG);
    await writeFile(dshFile, Buffer.from("dummy"));
    await utimes(claudeFile, new Date(1700000000000), new Date(1700000000000));
    await utimes(dshFile, new Date(1700000100000), new Date(1700000100000));
    const found = await findLatestSessionLog(home);
    expect(found).toBe(dshFile);
  });
});

describe("Codex session logs", () => {
  const CODEX_LOG = [
    JSON.stringify({ timestamp: "2026-12-31T09:00:00.000Z", type: "session_meta", payload: { id: "codex-sess-1", cwd: "/tmp/repo" } }),
    JSON.stringify({ timestamp: "2026-12-31T09:00:01.000Z", type: "turn_context", payload: { model: "gpt-5-codex" } }),
    JSON.stringify({
      timestamp: "2026-12-31T09:00:10.000Z",
      type: "event_msg",
      payload: {
        type: "token_count",
        info: {
          total_token_usage: { input_tokens: 500, cached_input_tokens: 100, output_tokens: 200, reasoning_output_tokens: 50, total_tokens: 850 },
        },
      },
    }),
    JSON.stringify({
      timestamp: "2026-12-31T09:00:11.000Z",
      type: "response_item",
      payload: { type: "function_call", name: "shell", arguments: JSON.stringify({ command: ["bash", "-lc", "npm test"] }), call_id: "c1" },
    }),
    JSON.stringify({
      timestamp: "2026-12-31T09:00:15.000Z",
      type: "event_msg",
      payload: { type: "token_count", info: { total_token_usage: { input_tokens: 700, cached_input_tokens: 150, output_tokens: 250, reasoning_output_tokens: 60, total_tokens: 1160 } } },
    }),
  ].join("\n");

  it("parses Codex rollout logs with cumulative usage, model and shell calls", () => {
    const summary = parseSessionText(CODEX_LOG, { pricing: { "gpt-5-codex": { input: 1, output: 2, cache_read: 0.1 } } });
    expect(summary.source).toBe("codex");
    expect(summary.sessionId).toBe("codex-sess-1");
    expect(summary.model).toBe("gpt-5-codex");
    expect(summary.inputTokens).toBe(700);
    expect(summary.outputTokens).toBe(250);
    expect(summary.cacheReadTokens).toBe(150);
    expect(summary.reasoningTokens).toBe(60);
    expect(summary.totalTokens).toBe(1100);
    expect(summary.toolCalls).toBe(1);
    expect(summary.commands).toEqual(["bash -lc npm test"]);
    expect(summary.startedAt).toBe("2026-12-31T09:00:00.000Z");
    expect(summary.endedAt).toBe("2026-12-31T09:00:15.000Z");
    expect(summary.estimatedCostUsd).toBeCloseTo((700 * 1 + 250 * 2 + 150 * 0.1) / 1_000_000, 6);
  });

  it("lists session logs across Claude Code, DSH and Codex", async () => {
    const home = await mkdtemp(path.join(os.tmpdir(), "agentreceipt-home-"));
    extraDirs.push(home);
    const claudeDir = path.join(home, ".claude", "projects", "-tmp-repo");
    const codexDir = path.join(home, ".codex", "sessions", "2026", "12", "31");
    const dshDir = path.join(home, ".dsh", "sessions", "ws", "session-1");
    await mkdir(claudeDir, { recursive: true });
    await mkdir(codexDir, { recursive: true });
    await mkdir(dshDir, { recursive: true });
    const claudeFile = path.join(claudeDir, "a.jsonl");
    const codexFile = path.join(codexDir, "rollout-1.jsonl");
    const dshFile = path.join(dshDir, "session.v4.jsonl.zstd");
    await writeFile(claudeFile, CLAUDE_LOG);
    await writeFile(codexFile, CODEX_LOG);
    await writeFile(dshFile, Buffer.from("dummy"));
    const logs = await listSessionLogs(home);
    expect(logs.map((entry) => entry.source).sort()).toEqual(["claude-code", "codex", "dsh"]);
    expect(await findLatestSessionLog(home)).toBe(logs[0].file);
  });
});

describe("session rendering", () => {
  it("includes a Session & cost section in the Markdown receipt", () => {
    const summary = parseSessionText(CLAUDE_LOG, { pricing: PRICING });
    const receipt = buildReceipt({
      base: "abc123",
      head: "def456",
      task: "add a test",
      rawChanges: [],
      config: DEFAULT_CONFIG,
      testEvidence: { status: "skipped" },
      session: summary,
      toolVersion: VERSION,
    });
    const markdown = renderMarkdown(receipt);
    expect(markdown).toContain("## Session & cost");
    expect(markdown).toContain("**Source:** claude-code (session sess-1)");
    expect(markdown).toContain("**Model:** claude-sonnet-4-5");
    expect(markdown).toContain("1,200 input / 600 output / 2,000 cache read / 300 cache write");
    expect(markdown).toContain("Estimated cost");
    expect(markdown).toContain("`npm test`");
    expect(receipt.session?.estimatedCostUsd).toBeGreaterThan(0);
  });
});
