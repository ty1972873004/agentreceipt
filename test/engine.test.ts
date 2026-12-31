import { describe, expect, it } from "vitest";
import { DEFAULT_CONFIG, type Config } from "../src/config.js";
import { computeConclusion, runRules } from "../src/engine.js";
import type { Rule } from "../src/rules/types.js";
import type { ChangedFile, Finding } from "../src/types.js";
import { change } from "./helpers/fixtures.js";

function ctx(changes: ChangedFile[] = [], config: Config = structuredClone(DEFAULT_CONFIG)) {
  return { changes, task: null, config, testEvidence: { status: "skipped" as const } };
}

describe("runRules", () => {
  it("runs rules in order with rule ids and default severities", () => {
    const changes = Array.from({ length: 11 }, (_, i) =>
      i === 0 ? change(".github/workflows/ci.yml", { category: "config" }) : change(`src/f${i}.ts`),
    );
    const config = structuredClone(DEFAULT_CONFIG);
    config.tests.require_test_change = false;
    const findings = runRules(ctx(changes, config));
    expect(findings.map((f) => f.ruleId)).toEqual(["scope.large-change", "sensitive.changed", "tests.not-run"]);
    expect(findings.find((f) => f.ruleId === "sensitive.changed")?.severity).toBe("high");
    expect(findings.find((f) => f.ruleId === "scope.large-change")?.severity).toBe("low");
    expect(findings.find((f) => f.ruleId === "tests.not-run")?.severity).toBe("medium");
  });

  it("skips disabled rules", () => {
    const custom: Rule[] = [{ id: "tests.deleted", defaultSeverity: "high", evaluate: () => [{ title: "Deleted", message: "x" }] }];
    const config = structuredClone(DEFAULT_CONFIG);
    config.rules["tests.deleted"] = { enabled: false };
    expect(runRules(ctx([], config), custom)).toEqual([]);
  });

  it("applies severity overrides", () => {
    const custom: Rule[] = [{ id: "tests.deleted", defaultSeverity: "high", evaluate: () => [{ title: "Deleted", message: "x" }] }];
    const config = structuredClone(DEFAULT_CONFIG);
    config.rules["tests.deleted"] = { severity: "low" };
    const findings = runRules(ctx([], config), custom);
    expect(findings).toHaveLength(1);
    expect(findings[0]).toMatchObject({ ruleId: "tests.deleted", severity: "low", title: "Deleted" });
  });
});

describe("computeConclusion", () => {
  const finding = (severity: Finding["severity"], ruleId = "x.rule"): Finding => ({ ruleId, severity, title: "T", message: "m" });

  it("returns PASS with no findings", () => {
    expect(computeConclusion([], "high")).toEqual({ conclusion: "PASS", reasons: ["No medium or higher findings."] });
  });

  it("returns PASS with only low findings", () => {
    expect(computeConclusion([finding("low")], "high").conclusion).toBe("PASS");
  });

  it("returns NEEDS REVIEW for medium findings and lists the rule id", () => {
    const result = computeConclusion([finding("medium", "deps.new-dependency")], "high");
    expect(result.conclusion).toBe("NEEDS REVIEW");
    expect(result.reasons.join(" ")).toContain("deps.new-dependency");
  });

  it("returns FAIL when high reaches fail_on high", () => {
    expect(computeConclusion([finding("high")], "high").conclusion).toBe("FAIL");
  });

  it("returns NEEDS REVIEW when fail_on is never", () => {
    expect(computeConclusion([finding("high")], "never").conclusion).toBe("NEEDS REVIEW");
  });

  it("returns FAIL when medium reaches fail_on medium", () => {
    expect(computeConclusion([finding("medium")], "medium").conclusion).toBe("FAIL");
  });
});
