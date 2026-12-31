import { readFile } from "node:fs/promises";
import { describe, expect, it } from "vitest";
import { parse as parseYaml } from "yaml";

describe("action.yml", () => {
  it("is a composite action that runs check and post", async () => {
    const action = parseYaml(await readFile(new URL("../action.yml", import.meta.url), "utf8"));
    expect(action.runs.using).toBe("composite");
    for (const input of ["task", "run_tests", "fail_on", "check", "version"]) {
      expect(action.inputs).toHaveProperty(input);
    }
    expect(action.inputs.run_tests.default).toBe("false");

    const steps = action.runs.steps as Array<{ uses?: string; run?: string; env?: Record<string, string> }>;
    const checkStep = steps.find((step) => step.run?.includes("--config-ref"));
    expect(checkStep).toBeDefined();
    for (const flag of ["--base", "--no-tests", "--task-file", "--out", "--json"]) {
      expect(checkStep?.run).toContain(flag);
    }
    const postStep = steps.find((step) => step.run?.includes("post --receipt") && step.run.includes("--exit-code"));
    expect(postStep).toBeDefined();
    expect(postStep?.run).toContain("--check");
    expect(postStep?.env?.INPUT_CHECK).toBe("${{ inputs.check }}");
    expect(steps.some((step) => step.uses === "actions/setup-node@v4")).toBe(true);
    expect(steps[steps.length - 1].env?.GITHUB_TOKEN).toBe("${{ github.token }}");
  });
});

describe("README", () => {
  it("documents the pull_request edited trigger for the action example", async () => {
    const readme = await readFile(new URL("../README.md", import.meta.url), "utf8");
    expect(readme).toContain("types: [opened, synchronize, reopened, edited]");
  });
});
