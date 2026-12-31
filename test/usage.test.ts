import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { runCli } from "../src/cli.js";
import { runUsage } from "../src/usage.js";

const dirs: string[] = [];
async function tmpDir(prefix = "agentreceipt-usage-") {
  const dir = await mkdtemp(path.join(os.tmpdir(), prefix));
  dirs.push(dir);
  return dir;
}
afterEach(async () => {
  await Promise.all(dirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })));
});

function makeIO() {
  const out: string[] = [];
  const err: string[] = [];
  return { io: { stdout: (s: string) => out.push(s), stderr: (s: string) => err.push(s) }, out, err };
}

const CLAUDE_LOG = [
  JSON.stringify({ type: "user", sessionId: "sess-1", timestamp: "2026-12-30T10:00:00.000Z", message: { role: "user", content: "hi" } }),
  JSON.stringify({
    type: "assistant",
    sessionId: "sess-1",
    timestamp: "2026-12-30T10:00:05.000Z",
    message: {
      id: "m1",
      role: "assistant",
      model: "claude-sonnet-4-5",
      usage: { input_tokens: 1000, output_tokens: 100 },
      content: [{ type: "tool_use", name: "Bash", input: { command: "npm test" } }],
    },
  }),
].join("\n");

const CODEX_LOG = [
  JSON.stringify({ timestamp: "2026-12-31T09:00:00.000Z", type: "session_meta", payload: { id: "codex-1", cwd: "/tmp/repo" } }),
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
].join("\n");

const PRICING = {
  "claude-sonnet-4-5": { input: 3, output: 15 },
  "gpt-5-codex": { input: 1, output: 2, cache_read: 0.1 },
};

async function seedHome(): Promise<string> {
  const home = await tmpDir("agentreceipt-home-");
  const claudeDir = path.join(home, ".claude", "projects", "-tmp-repo");
  const codexDir = path.join(home, ".codex", "sessions", "2026", "12", "31");
  await mkdir(claudeDir, { recursive: true });
  await mkdir(codexDir, { recursive: true });
  await writeFile(path.join(claudeDir, "sess-1.jsonl"), CLAUDE_LOG);
  await writeFile(path.join(codexDir, "rollout-codex-1.jsonl"), CODEX_LOG);
  return home;
}

describe("runUsage", () => {
  it("aggregates Claude Code and Codex sessions by day, model and source", async () => {
    const home = await seedHome();
    const { io, out } = makeIO();
    const { exitCode, report } = await runUsage({ home, pricing: PRICING, now: new Date("2026-12-31T12:00:00.000Z") }, io);
    expect(exitCode).toBe(0);
    expect(report.totals.sessions).toBe(2);
    expect(report.totals.inputTokens).toBe(1500);
    expect(report.totals.outputTokens).toBe(300);
    expect(report.totals.cacheReadTokens).toBe(100);
    expect(report.totals.reasoningTokens).toBe(50);
    expect(report.totals.totalTokens).toBe(1100 + 800);
    expect(report.totals.estimatedCostUsd).toBeCloseTo(0.0045 + 0.00091, 6);
    expect(report.totals.unpricedSessions).toBe(0);
    expect(report.byDay.map((row) => row.date)).toEqual(["2026-12-30", "2026-12-31"]);
    expect(report.bySource.map((row) => row.source).sort()).toEqual(["claude-code", "codex"]);
    expect(report.byModel.map((row) => row.model).sort()).toEqual(["claude-sonnet-4-5", "gpt-5-codex"]);
    expect(out.join("")).toContain("# AgentReceipt usage");
    expect(out.join("")).toContain("## By day");
    expect(out.join("")).toContain("gpt-5-codex");
  });

  it("filters by since and until and reports unpriced models", async () => {
    const home = await seedHome();
    const { io, out } = makeIO();
    const { report } = await runUsage(
      { home, since: "2026-12-31", now: new Date("2026-12-31T12:00:00.000Z") },
      io,
    );
    expect(report.totals.sessions).toBe(1);
    expect(report.bySource.map((row) => row.source)).toEqual(["codex"]);
    expect(report.unpricedModels).toEqual(["gpt-5-codex"]);
    expect(out.join("")).toContain("No pricing configured for: gpt-5-codex");

    const untilOnly = makeIO();
    const filtered = await runUsage(
      { home, until: "2026-12-30", pricing: PRICING, now: new Date("2026-12-31T12:00:00.000Z") },
      untilOnly.io,
    );
    expect(filtered.report.totals.sessions).toBe(1);
    expect(filtered.report.bySource.map((row) => row.source)).toEqual(["claude-code"]);
  });

  it("supports JSON output and a directory session log", async () => {
    const home = await seedHome();
    const { io, out } = makeIO();
    const { report } = await runUsage(
      { sessionLog: path.join(home, ".codex", "sessions"), pricing: PRICING, json: true },
      io,
    );
    expect(report.totals.sessions).toBe(1);
    const parsed = JSON.parse(out.join(""));
    expect(parsed.schemaVersion).toBe(1);
    expect(parsed.bySource[0].source).toBe("codex");
  });

  it("rejects an invalid since value", async () => {
    const { io } = makeIO();
    await expect(runUsage({ home: await tmpDir(), since: "not-a-date" }, io)).rejects.toThrow("Invalid --since value");
  });

  it("runs through the CLI usage command", async () => {
    const home = await seedHome();
    const cwd = await tmpDir();
    await writeFile(path.join(cwd, ".agentreceipt.yml"), "session:\n  pricing:\n    claude-sonnet-4-5: { input: 3, output: 15 }\n");
    const { io, out } = makeIO();
    const code = await runCli(["usage", "--home", home, "--json"], io, cwd);
    expect(code).toBe(0);
    const parsed = JSON.parse(out.join(""));
    expect(parsed.totals.sessions).toBe(2);
    expect(parsed.totals.pricedSessions).toBe(1);
  });
});
