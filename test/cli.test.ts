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
    expect(out.join("")).toContain("0.1.0");
  });

  it("exits 2 outside a git repository", async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), "agentverdict-cli-"));
    extraDirs.push(dir);
    const { io, err } = makeIO();
    expect(await runCli(["check", "--no-tests"], io, dir)).toBe(2);
    expect(err.join("")).toContain("Not a git repository");
  });

  it("exits 2 on invalid config", async () => {
    repo = await createTempRepo();
    await repo.write(".agentverdict.yml", "fail_on: [oops\n");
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

  it("returns 1 when medium findings reach --fail-on medium", async () => {
    repo = await createTempRepo();
    await repo.write("src/app.ts", "export const a = 1;\n");
    await repo.commit("base");
    await repo.write("src/app.ts", "export const a = 2;\n");
    const { io } = makeIO();
    expect(await runCli(["check", "--no-tests", "--fail-on", "medium"], io, repo.dir)).toBe(1);
  });
});
