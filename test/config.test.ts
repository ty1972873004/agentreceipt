import { mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { ConfigError, DEFAULT_CONFIG, loadConfig, parseConfig } from "../src/config.js";
import { createTempRepo } from "./helpers/repo.js";

const tmpDirs: string[] = [];
async function tmpDir() {
  const dir = await mkdtemp(path.join(os.tmpdir(), "agentverdict-config-"));
  tmpDirs.push(dir);
  return dir;
}
afterEach(async () => {
  await Promise.all(tmpDirs.splice(0).map((d) => rm(d, { recursive: true, force: true })));
});

describe("parseConfig", () => {
  it("returns defaults for empty text", () => {
    const { config, warnings } = parseConfig("", "test");
    expect(config).toEqual(DEFAULT_CONFIG);
    expect(warnings).toEqual([]);
  });

  it("merges overrides and replaces arrays", () => {
    const { config } = parseConfig(
      [
        "fail_on: medium",
        "scope:",
        "  max_files: 3",
        "  ignore_paths: ['docs/**']",
        "tests:",
        "  require_test_change: false",
        "rules:",
        "  tests.deleted: { enabled: false }",
        "  deps.new-dependency: { severity: low }",
      ].join("\n"),
      "test",
    );
    expect(config.fail_on).toBe("medium");
    expect(config.scope.max_files).toBe(3);
    expect(config.scope.max_lines).toBe(500);
    expect(config.scope.ignore_paths).toEqual(["docs/**"]);
    expect(config.tests.require_test_change).toBe(false);
    expect(config.tests.timeout_seconds).toBe(600);
    expect(config.rules["tests.deleted"]).toEqual({ enabled: false });
    expect(config.rules["deps.new-dependency"]).toEqual({ severity: "low" });
  });

  it("warns about unknown rule ids and drops them", () => {
    const { config, warnings } = parseConfig("rules:\n  nope.rule: { enabled: false }\n", "test");
    expect(warnings).toHaveLength(1);
    expect(warnings[0]).toContain("nope.rule");
    expect("nope.rule" in config.rules).toBe(false);
  });

  it("throws ConfigError on invalid YAML", () => {
    expect(() => parseConfig("a: [unclosed", "test")).toThrow(ConfigError);
  });

  it("throws ConfigError on non-object YAML", () => {
    expect(() => parseConfig("- a\n- b\n", "test")).toThrow(ConfigError);
  });

  it("throws ConfigError on invalid fail_on and severity", () => {
    expect(() => parseConfig("fail_on: sometimes", "test")).toThrow(ConfigError);
    expect(() => parseConfig("rules:\n  tests.deleted: { severity: critical }\n", "test")).toThrow(ConfigError);
    expect(() => parseConfig("scope:\n  max_files: -1\n", "test")).toThrow(ConfigError);
  });
});

describe("loadConfig", () => {
  it("returns defaults when .agentverdict.yml is missing", async () => {
    const dir = await tmpDir();
    const loaded = await loadConfig({ cwd: dir });
    expect(loaded.source).toBe("default");
    expect(loaded.config).toEqual(DEFAULT_CONFIG);
  });

  it("loads .agentverdict.yml from the working directory", async () => {
    const dir = await tmpDir();
    await writeFile(path.join(dir, ".agentverdict.yml"), "fail_on: never\n");
    const loaded = await loadConfig({ cwd: dir });
    expect(loaded.source).toBe("file");
    expect(loaded.config.fail_on).toBe("never");
  });

  it("loads a custom config path", async () => {
    const dir = await tmpDir();
    await writeFile(path.join(dir, "custom.yml"), "scope:\n  max_files: 2\n");
    const loaded = await loadConfig({ cwd: dir, configPath: "custom.yml" });
    expect(loaded.config.scope.max_files).toBe(2);
  });

  it("rejects invalid config with ConfigError", async () => {
    const dir = await tmpDir();
    await writeFile(path.join(dir, ".agentverdict.yml"), "fail_on: [oops\n");
    await expect(loadConfig({ cwd: dir })).rejects.toBeInstanceOf(ConfigError);
  });

  it("loads config from a git ref when ref is given", async () => {
    const repo = await createTempRepo();
    try {
      await repo.write(".agentverdict.yml", "fail_on: medium\n");
      await repo.commit("base config");
      await repo.write(".agentverdict.yml", "fail_on: never\n");
      await repo.commit("pr config");
      const loaded = await loadConfig({ cwd: repo.dir, ref: "HEAD~1" });
      expect(loaded.source).toBe("ref");
      expect(loaded.config.fail_on).toBe("medium");
    } finally {
      await repo.cleanup();
    }
  });
});
