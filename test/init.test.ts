import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { runInit } from "../src/init.js";

const dirs: string[] = [];
async function tmpDir() {
  const dir = await mkdtemp(path.join(os.tmpdir(), "agentreceipt-init-"));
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

describe("runInit", () => {
  it("writes a config file and a pull_request workflow", async () => {
    const dir = await tmpDir();
    const { io, out } = makeIO();
    const result = await runInit({ cwd: dir }, io);
    expect(result.written).toEqual([".agentreceipt.yml", ".github/workflows/agentreceipt.yml"]);
    const config = await readFile(path.join(dir, ".agentreceipt.yml"), "utf8");
    expect(config).toContain("fail_on: high");
    expect(config).toContain("pricing: {}");
    const workflow = await readFile(path.join(dir, ".github/workflows/agentreceipt.yml"), "utf8");
    expect(workflow).toContain("types: [opened, synchronize, reopened, edited]");
    expect(workflow).toContain("pull-requests: write");
    expect(workflow).toContain("checks: write");
    expect(workflow).toContain("ty1972873004/agentreceipt@v0.3.0");
    expect(out.join("")).toContain("wrote .agentreceipt.yml");
  });

  it("does not overwrite existing files unless --force is set", async () => {
    const dir = await tmpDir();
    await writeFile(path.join(dir, ".agentreceipt.yml"), "custom: true\n");
    const first = makeIO();
    const result = await runInit({ cwd: dir, workflowOnly: true }, first.io);
    expect(result.written).toEqual([".github/workflows/agentreceipt.yml"]);
    expect(await readFile(path.join(dir, ".agentreceipt.yml"), "utf8")).toBe("custom: true\n");

    const second = makeIO();
    const skipped = await runInit({ cwd: dir }, second.io);
    expect(skipped.written).toEqual([]);
    expect(skipped.skipped).toEqual([".agentreceipt.yml", ".github/workflows/agentreceipt.yml"]);
    expect(second.err.join("")).toContain("already exists");

    const third = makeIO();
    const forced = await runInit({ cwd: dir, configOnly: true, force: true }, third.io);
    expect(forced.written).toEqual([".agentreceipt.yml"]);
    expect(await readFile(path.join(dir, ".agentreceipt.yml"), "utf8")).toContain("fail_on: high");
  });
});
