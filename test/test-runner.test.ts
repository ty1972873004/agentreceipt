import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { detectTestCommand, parseTestCounts, runTests } from "../src/test-runner.js";

const dirs: string[] = [];
async function tmpDir() {
  const dir = await mkdtemp(path.join(os.tmpdir(), "agentreceipt-tr-"));
  dirs.push(dir);
  return dir;
}
async function write(dir: string, file: string, content: string) {
  const full = path.join(dir, file);
  await mkdir(path.dirname(full), { recursive: true });
  await writeFile(full, content);
}
afterEach(async () => {
  await Promise.all(dirs.splice(0).map((d) => rm(d, { recursive: true, force: true })));
});

describe("detectTestCommand", () => {
  it("uses npm test for a package.json test script", async () => {
    const dir = await tmpDir();
    await write(dir, "package.json", JSON.stringify({ scripts: { test: "vitest run" } }));
    expect(await detectTestCommand(dir)).toBe("npm test");
  });

  it("prefers pnpm and yarn when their lockfiles exist", async () => {
    const pnpmDir = await tmpDir();
    await write(pnpmDir, "package.json", JSON.stringify({ scripts: { test: "vitest run" } }));
    await write(pnpmDir, "pnpm-lock.yaml", "");
    expect(await detectTestCommand(pnpmDir)).toBe("pnpm test");

    const yarnDir = await tmpDir();
    await write(yarnDir, "package.json", JSON.stringify({ scripts: { test: "vitest run" } }));
    await write(yarnDir, "yarn.lock", "");
    expect(await detectTestCommand(yarnDir)).toBe("yarn test");
  });

  it("skips the npm placeholder test script", async () => {
    const dir = await tmpDir();
    await write(dir, "package.json", JSON.stringify({ scripts: { test: 'echo "Error: no test specified" && exit 1' } }));
    expect(await detectTestCommand(dir)).toBeNull();
  });

  it("detects pytest from pyproject.toml or pytest.ini", async () => {
    const a = await tmpDir();
    await write(a, "pyproject.toml", "[tool.pytest.ini_options]\n");
    expect(await detectTestCommand(a)).toBe("pytest -q");

    const b = await tmpDir();
    await write(b, "pytest.ini", "[pytest]\n");
    expect(await detectTestCommand(b)).toBe("pytest -q");
  });

  it("detects Go, Rust, Maven and Gradle test commands", async () => {
    const go = await tmpDir();
    await write(go, "go.mod", "module example.com/demo\n");
    expect(await detectTestCommand(go)).toBe("go test ./...");

    const rust = await tmpDir();
    await write(rust, "Cargo.toml", "[package]\nname = \"demo\"\n");
    expect(await detectTestCommand(rust)).toBe("cargo test");

    const maven = await tmpDir();
    await write(maven, "pom.xml", "<project/>");
    expect(await detectTestCommand(maven)).toBe("mvn test");

    const gradle = await tmpDir();
    await write(gradle, "build.gradle", "plugins {}\n");
    expect(await detectTestCommand(gradle)).toBe("gradle test");
    await write(gradle, "gradlew", "#!/bin/sh\n");
    expect(await detectTestCommand(gradle)).toBe("./gradlew test");
  });

  it("detects a make test target", async () => {
    const dir = await tmpDir();
    await write(dir, "Makefile", "build:\n\techo build\ntest:\n\techo test\n");
    expect(await detectTestCommand(dir)).toBe("make test");
  });

  it("returns null in an empty directory", async () => {
    expect(await detectTestCommand(await tmpDir())).toBeNull();
  });
});

describe("parseTestCounts", () => {
  it("parses failed and passed counts", () => {
    expect(parseTestCounts("Tests  2 failed | 40 passed (42)")).toEqual({ passed: 40, failed: 2 });
    expect(parseTestCounts("42 passed in 1.2s")).toEqual({ passed: 42 });
    expect(parseTestCounts("no numbers here")).toEqual({});
  });
});

describe("runTests", () => {
  it("returns not-found for a null command", async () => {
    const dir = await tmpDir();
    expect(await runTests({ cwd: dir, command: null, timeoutMs: 1000 })).toEqual({ status: "not-found" });
  });

  it("reports passing runs with parsed counts", async () => {
    const dir = await tmpDir();
    const command = 'node -e "console.log(\'2 passed\'); process.exit(0)"';
    const evidence = await runTests({ cwd: dir, command, timeoutMs: 10000 });
    expect(evidence).toMatchObject({ status: "passed", exitCode: 0, passed: 2, command });
    expect(evidence.durationMs).toBeGreaterThanOrEqual(0);
    expect(evidence.outputHash).toMatch(/^sha256:[0-9a-f]{64}$/);
    expect(evidence.outputTail).toContain("2 passed");
  });

  it("reports failing runs with summary", async () => {
    const dir = await tmpDir();
    const command = 'node -e "console.log(\'1 failed\'); process.exit(1)"';
    const evidence = await runTests({ cwd: dir, command, timeoutMs: 10000 });
    expect(evidence).toMatchObject({ status: "failed", exitCode: 1, failed: 1, command });
    expect(evidence.summary).toContain("1 failed");
  });

  it("kills hanging commands at the timeout", async () => {
    const dir = await tmpDir();
    const command = 'node -e "setTimeout(() => {}, 10000)"';
    const evidence = await runTests({ cwd: dir, command, timeoutMs: 500 });
    expect(evidence.status).toBe("timeout");
    expect(evidence.command).toBe(command);
  });
});
