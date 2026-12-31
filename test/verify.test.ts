import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { runCheck } from "../src/check.js";
import { renderJson } from "../src/render.js";
import { runVerify } from "../src/verify.js";
import { createTempRepo, type TempRepo } from "./helpers/repo.js";

let repo: TempRepo | null = null;
afterEach(async () => {
  await repo?.cleanup();
  repo = null;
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

async function setupRepo(): Promise<{ repo: TempRepo; receiptPath: string }> {
  repo = await createTempRepo();
  await repo.write("package.json", JSON.stringify({ name: "demo", scripts: { test: "node test.js" } }, null, 2));
  await repo.write("test.js", "console.log('2 passed');\n");
  await repo.write("src/app.ts", "export const a = 1;\n");
  await repo.commit("base");
  await repo.write("src/app.ts", "export const a = 2;\n");
  const receiptPath = path.join(repo.dir, ".agentreceipt", "receipt.json");
  const { io } = makeIO();
  const { receipt } = await runCheck({ cwd: repo.dir, task: "update app", noTests: false }, io);
  await mkdir(path.dirname(receiptPath), { recursive: true });
  await writeFile(receiptPath, renderJson(receipt));
  return { repo, receiptPath };
}

describe("runVerify", () => {
  it("returns VERIFIED when changes, scope and tests still match the receipt", async () => {
    const { repo, receiptPath } = await setupRepo();
    const { io, out } = makeIO();
    const { exitCode, report } = await runVerify({ cwd: repo.dir, receiptPath }, io);
    expect(exitCode).toBe(0);
    expect(report.result).toBe("VERIFIED");
    expect(report.checks.every((check) => check.ok)).toBe(true);
    expect(report.current.testStatus).toBe("passed");
    expect(out.join("")).toContain("Result: VERIFIED");
  });

  it("returns DRIFTED when files changed after the receipt was generated", async () => {
    const { repo, receiptPath } = await setupRepo();
    await repo.write("src/other.ts", "export const b = 1;\n");
    const { io } = makeIO();
    const { exitCode, report } = await runVerify({ cwd: repo.dir, receiptPath }, io);
    expect(exitCode).toBe(1);
    expect(report.result).toBe("DRIFTED");
    expect(report.drift.filesAdded).toContain("src/other.ts");
    expect(report.checks.find((check) => check.name === "Changes")?.ok).toBe(false);
  });

  it("returns FAILED when the recorded tests no longer pass", async () => {
    const { repo, receiptPath } = await setupRepo();
    await repo.write("test.js", "console.log('1 failed'); process.exit(1);\n");
    const { io } = makeIO();
    const { exitCode, report } = await runVerify({ cwd: repo.dir, receiptPath }, io);
    expect(exitCode).toBe(1);
    expect(report.result).toBe("FAILED");
    expect(report.current.testStatus).toBe("failed");
  });

  it("skips the test check with --no-tests", async () => {
    const { repo, receiptPath } = await setupRepo();
    const { io } = makeIO();
    const { exitCode, report } = await runVerify({ cwd: repo.dir, receiptPath, noTests: true }, io);
    expect(exitCode).toBe(0);
    expect(report.result).toBe("VERIFIED");
    expect(report.checks.find((check) => check.name === "Tests")?.actual).toBe("skipped (--no-tests)");
  });

  it("returns FAILED when the receipt was edited after generation", async () => {
    const { repo, receiptPath } = await setupRepo();
    const original = JSON.parse(await readFile(receiptPath, "utf8"));
    original.conclusion = "PASS";
    await writeFile(receiptPath, JSON.stringify(original));
    const { io } = makeIO();
    const { exitCode, report } = await runVerify({ cwd: repo.dir, receiptPath }, io);
    expect(exitCode).toBe(1);
    expect(report.result).toBe("FAILED");
    expect(report.checks.find((check) => check.name === "Integrity")?.ok).toBe(false);
    expect(report.checks.find((check) => check.name === "Integrity")?.detail).toContain("do not match");
  });

  it("outputs JSON with --json", async () => {
    const { repo, receiptPath } = await setupRepo();
    const { io, out } = makeIO();
    await runVerify({ cwd: repo.dir, receiptPath, json: true }, io);
    const parsed = JSON.parse(out.join(""));
    expect(parsed.schemaVersion).toBe(1);
    expect(parsed.result).toBe("VERIFIED");
  });

  it("rejects a missing or invalid receipt", async () => {
    repo = await createTempRepo();
    await repo.commit("base");
    const { io } = makeIO();
    await expect(runVerify({ cwd: repo.dir, receiptPath: "missing.json" }, io)).rejects.toThrow("Cannot read receipt");
    await repo.write("bad.json", JSON.stringify({ schemaVersion: 2 }));
    await expect(runVerify({ cwd: repo.dir, receiptPath: "bad.json" }, io)).rejects.toThrow("expected schemaVersion 1");
  });
});
