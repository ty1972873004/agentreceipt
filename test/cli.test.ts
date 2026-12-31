import { mkdtemp, readFile, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { runCli } from "../src/cli.js";
import { createTempRepo, type TempRepo } from "./helpers/repo.js";

let repo: TempRepo | null = null;
const extraDirs: string[] = [];
afterEach(async () => {
  await repo?.cleanup();
  repo = null;
  await Promise.all(extraDirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })));
});

function makeIO() {
  const out: string[] = [];
  const err: string[] = [];
  return {
    io: { stdout: (s: string) => out.push(s), stderr: (s: string) => err.push(s) },
    out,
    err,
  };
}

describe("runCli", () => {
  it("prints the version", async () => {
    const { io, out } = makeIO();
    expect(await runCli(["--version"], io)).toBe(0);
    expect(out.join("")).toContain("0.3.0");
  });

  it("exits 2 outside a git repository", async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), "agentreceipt-cli-"));
    extraDirs.push(dir);
    const { io, err } = makeIO();
    expect(await runCli(["check", "--no-tests"], io, dir)).toBe(2);
    expect(err.join("")).toContain("Not a git repository");
  });

  it("exits 2 on invalid config", async () => {
    repo = await createTempRepo();
    await repo.write(".agentreceipt.yml", "fail_on: [oops\n");
    await repo.commit("base");
    const { io, err } = makeIO();
    expect(await runCli(["check", "--no-tests"], io, repo.dir)).toBe(2);
    expect(err.join("")).toContain("Invalid config");
  });

  it("runs check with --json and --out", async () => {
    repo = await createTempRepo();
    await repo.write("src/app.ts", "export const a = 1;\n");
    await repo.commit("base");
    await repo.write("src/app.ts", "export const a = 2;\n");
    const { io, out } = makeIO();
    const code = await runCli(["check", "--no-tests", "--json", "--out", "receipt.json"], io, repo.dir);
    expect(code).toBe(0);
    const parsed = JSON.parse(out.join(""));
    expect(parsed.schemaVersion).toBe(1);
    expect(parsed.testEvidence.status).toBe("skipped");
    const written = JSON.parse(await readFile(path.join(repo.dir, "receipt.json"), "utf8"));
    expect(written.schemaVersion).toBe(1);
  });

  it("verifies a saved receipt with the verify command", async () => {
    repo = await createTempRepo();
    await repo.write("src/app.ts", "export const a = 1;\n");
    await repo.commit("base");
    await repo.write("src/app.ts", "export const a = 2;\n");
    const { io: checkIO } = makeIO();
    await runCli(["check", "--no-tests", "--json", "--out", ".agentreceipt/receipt.json"], checkIO, repo.dir);
    const { io, out } = makeIO();
    expect(await runCli(["verify", "--receipt", ".agentreceipt/receipt.json", "--no-tests"], io, repo.dir)).toBe(0);
    expect(out.join("")).toContain("Result: VERIFIED");
    await repo.write("src/extra.ts", "export const b = 1;\n");
    const { io: io2 } = makeIO();
    expect(await runCli(["verify", "--receipt", ".agentreceipt/receipt.json", "--no-tests"], io2, repo.dir)).toBe(1);
  });

  it("attaches session cost evidence with --session-log", async () => {
    repo = await createTempRepo();
    await repo.write("src/app.ts", "export const a = 1;\n");
    await repo.write("session.jsonl", [
      JSON.stringify({ type: "assistant", timestamp: "2026-12-31T10:00:00.000Z", message: { id: "m1", model: "demo-model", usage: { input_tokens: 1000, output_tokens: 100 }, content: [] } }),
    ].join("\n"));
    await repo.write(".agentreceipt.yml", "session:\n  pricing:\n    demo-model: { input: 1, output: 2 }\n");
    await repo.commit("base");
    await repo.write("src/app.ts", "export const a = 2;\n");
    const { io, out } = makeIO();
    const code = await runCli(["check", "--no-tests", "--json", "--session-log", "session.jsonl"], io, repo.dir);
    expect(code).toBe(0);
    const parsed = JSON.parse(out.join(""));
    expect(parsed.session.source).toBe("claude-code");
    expect(parsed.session.model).toBe("demo-model");
    expect(parsed.session.inputTokens).toBe(1000);
    expect(parsed.session.estimatedCostUsd).toBeCloseTo(0.0012, 6);
  });

  it("writes an HTML card with check --html and renders it with the card command", async () => {
    repo = await createTempRepo();
    await repo.write("src/app.ts", "export const a = 1;\n");
    await repo.commit("base");
    await repo.write("src/app.ts", "export const a = 2;\n");
    const { io } = makeIO();
    expect(
      await runCli(["check", "--no-tests", "--json", "--out", ".agentreceipt/receipt.json", "--html", ".agentreceipt/card.html"], io, repo.dir),
    ).toBe(0);
    const html = await readFile(path.join(repo.dir, ".agentreceipt/card.html"), "utf8");
    expect(html).toContain("<!doctype html>");
    expect(html).toContain("NEEDS REVIEW");
    const { io: cardIO, out } = makeIO();
    expect(await runCli(["card", "--receipt", ".agentreceipt/receipt.json"], cardIO, repo.dir)).toBe(0);
    expect(out.join("")).toContain("AgentReceipt");
  });

  it("creates config and workflow with init", async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), "agentreceipt-cli-"));
    extraDirs.push(dir);
    const { io, out } = makeIO();
    expect(await runCli(["init"], io, dir)).toBe(0);
    expect(out.join("")).toContain("wrote .agentreceipt.yml");
    const workflow = await readFile(path.join(dir, ".github/workflows/agentreceipt.yml"), "utf8");
    expect(workflow).toContain("pull-requests: write");
  });

  it("returns 1 when medium findings reach --fail-on medium", async () => {
    repo = await createTempRepo();
    await repo.write("src/app.ts", "export const a = 1;\n");
    await repo.commit("base");
    await repo.write("src/app.ts", "export const a = 2;\n");
    const { io } = makeIO();
    expect(await runCli(["check", "--no-tests", "--fail-on", "medium"], io, repo.dir)).toBe(1);
  });
});
