import { mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { runCheck } from "../src/check.js";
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

describe("runCheck", () => {
  it("returns PASS for an empty change set", async () => {
    repo = await createTempRepo();
    await repo.write("README.md", "hello\n");
    await repo.commit("base");
    const { io, out } = makeIO();
    const { exitCode, receipt } = await runCheck({ cwd: repo.dir, noTests: true }, io);
    expect(exitCode).toBe(0);
    expect(receipt.conclusion).toBe("PASS");
    expect(receipt.summary.files).toBe(0);
    expect(out.join("")).toMatch(/^<!-- agentverdict -->/);
  });

  it("includes committed changes on a local main branch without a remote", async () => {
    repo = await createTempRepo();
    await repo.write("README.md", "hello\n");
    await repo.commit("base");
    await repo.write("src/auth/login.ts", "export const login = () => true;\n");
    await repo.commit("agent work");
    const { io } = makeIO();
    const { receipt } = await runCheck({ cwd: repo.dir, noTests: true, task: "update auth login" }, io);
    expect(receipt.summary.files).toBe(1);
    expect(receipt.conclusion).toBe("NEEDS REVIEW");
  });

  it("flags source changes without tests as NEEDS REVIEW", async () => {
    repo = await createTempRepo();
    await repo.write("src/app.ts", "export const a = 1;\n");
    await repo.commit("base");
    await repo.write("src/app.ts", "export const a = 2;\n");
    const { io } = makeIO();
    const { exitCode, receipt } = await runCheck({ cwd: repo.dir, noTests: true }, io);
    expect(exitCode).toBe(0);
    expect(receipt.conclusion).toBe("NEEDS REVIEW");
    expect(receipt.findings.map((f) => f.ruleId)).toContain("tests.missing");
  });

  it("flags out-of-scope changes and new dependencies, and fails on medium when configured", async () => {
    repo = await createTempRepo();
    await repo.write("src/auth/login.ts", "export const login = () => true;\n");
    await repo.write("src/billing/charge.ts", "export const charge = () => 0;\n");
    await repo.write("package.json", JSON.stringify({ name: "demo", dependencies: {} }));
    await repo.commit("base");
    await repo.write("src/auth/login.ts", "export const login = () => false;\n");
    await repo.write("src/billing/charge.ts", "export const charge = () => 1;\n");
    await repo.write("package.json", JSON.stringify({ name: "demo", dependencies: { zod: "^3.0.0" } }));

    const { io } = makeIO();
    const normal = await runCheck(
      { cwd: repo.dir, noTests: true, task: "add rate limit to auth login" },
      io,
    );
    const ids = normal.receipt.findings.map((f) => f.ruleId);
    expect(ids).toContain("scope.out-of-scope");
    expect(ids).toContain("deps.new-dependency");

    const strict = await runCheck(
      { cwd: repo.dir, noTests: true, task: "add rate limit to auth login", failOn: "medium" },
      io,
    );
    expect(strict.receipt.conclusion).toBe("FAIL");
    expect(strict.exitCode).toBe(1);
  });

  it("records failing test commands and passes with passing ones", async () => {
    repo = await createTempRepo();
    await repo.write("src/app.ts", "export const a = 1;\n");
    await repo.commit("base");
    await repo.write("src/app.ts", "export const a = 2;\n");
    const { io } = makeIO();

    const failed = await runCheck({ cwd: repo.dir, testCmd: 'node -e "process.exit(1)"' }, io);
    expect(failed.receipt.findings.map((f) => f.ruleId)).toContain("tests.failed");
    expect(failed.receipt.conclusion).toBe("FAIL");
    expect(failed.exitCode).toBe(1);

    const passed = await runCheck({ cwd: repo.dir, testCmd: 'node -e "console.log(\'2 passed\')"' }, io);
    expect(passed.receipt.testEvidence.status).toBe("passed");
    expect(passed.receipt.testEvidence.passed).toBe(2);
  });

  it("skips tests when noTests is set", async () => {
    repo = await createTempRepo();
    await repo.write("src/app.ts", "export const a = 1;\n");
    await repo.commit("base");
    const { io } = makeIO();
    const { receipt } = await runCheck({ cwd: repo.dir, noTests: true, testCmd: "exit 1" }, io);
    expect(receipt.testEvidence.status).toBe("skipped");
  });

  it("outputs JSON when requested", async () => {
    repo = await createTempRepo();
    await repo.write("README.md", "hello\n");
    await repo.commit("base");
    const { io, out } = makeIO();
    await runCheck({ cwd: repo.dir, noTests: true, json: true }, io);
    const parsed = JSON.parse(out.join(""));
    expect(parsed.schemaVersion).toBe(1);
  });

  it("reads the task from a file", async () => {
    repo = await createTempRepo();
    await repo.write("src/auth/login.ts", "export const login = () => true;\n");
    await repo.commit("base");
    await repo.write("src/auth/login.ts", "export const login = () => false;\n");
    const dir = await mkdtemp(path.join(os.tmpdir(), "agentverdict-task-"));
    extraDirs.push(dir);
    const taskFile = path.join(dir, "task.txt");
    await writeFile(taskFile, "update auth login\n");
    const { io } = makeIO();
    const { receipt } = await runCheck({ cwd: repo.dir, noTests: true, taskFile }, io);
    expect(receipt.task).toBe("update auth login");
  });

  it("rejects unknown base refs", async () => {
    repo = await createTempRepo();
    await repo.write("README.md", "hello\n");
    await repo.commit("base");
    const { io } = makeIO();
    await expect(runCheck({ cwd: repo.dir, base: "no-such-ref", noTests: true }, io)).rejects.toThrow(
      /Base ref not found/,
    );
  });

  it("rejects directories that are not git repositories", async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), "agentverdict-nogit-"));
    extraDirs.push(dir);
    const { io } = makeIO();
    await expect(runCheck({ cwd: dir, noTests: true }, io)).rejects.toThrow(/Not a git repository/);
  });

  it("loads config from configRef instead of the working tree", async () => {
    repo = await createTempRepo();
    await repo.write("src/a.test.ts", "it('works', () => {});\n");
    await repo.write(".agentverdict.yml", "fail_on: never\n");
    await repo.commit("base");
    await repo.write(".agentverdict.yml", "fail_on: high\n");
    await repo.commit("pr config");
    await repo.remove("src/a.test.ts");
    const { io } = makeIO();

    const fromBase = await runCheck({ cwd: repo.dir, noTests: true, configRef: "HEAD~1" }, io);
    expect(fromBase.receipt.findings.map((f) => f.ruleId)).toContain("tests.deleted");
    expect(fromBase.receipt.conclusion).not.toBe("FAIL");

    const fromWorktree = await runCheck({ cwd: repo.dir, noTests: true }, io);
    expect(fromWorktree.receipt.conclusion).toBe("FAIL");
  });
});
