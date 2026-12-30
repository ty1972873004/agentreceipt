import { describe, expect, it } from "vitest";
import { DEFAULT_CONFIG, type Config } from "../src/config.js";
import { buildReceipt } from "../src/engine.js";
import type { RawChangedFile } from "../src/types.js";

const rawChanges: RawChangedFile[] = [
  {
    path: "src/auth/login.ts",
    status: "modified",
    additions: 5,
    deletions: 2,
    binary: false,
    diff: "+const x = 1;",
    before: "old",
    after: "new",
  },
  {
    path: "package.json",
    status: "modified",
    additions: 1,
    deletions: 0,
    binary: false,
    diff: '+  "zod": "^3.0.0"',
    before: JSON.stringify({ dependencies: {} }),
    after: JSON.stringify({ dependencies: { zod: "^3.0.0" } }),
  },
];

function input(config: Config = structuredClone(DEFAULT_CONFIG)) {
  return {
    base: "abc1234",
    head: "def5678",
    task: "update auth login",
    rawChanges,
    config,
    testEvidence: { status: "skipped" as const },
    toolVersion: "0.1.0",
    now: new Date("2026-12-30T12:00:00.000Z"),
  };
}

describe("buildReceipt", () => {
  it("assembles summary, scope, findings and conclusion", () => {
    const receipt = buildReceipt(input());
    expect(receipt.schemaVersion).toBe(1);
    expect(receipt.toolVersion).toBe("0.1.0");
    expect(receipt.generatedAt).toBe("2026-12-30T12:00:00.000Z");
    expect(receipt.summary.files).toBe(2);
    expect(receipt.summary.byCategory.source).toEqual({ files: 1, additions: 5, deletions: 2 });
    expect(receipt.summary.byCategory.deps).toEqual({ files: 1, additions: 1, deletions: 0 });
    expect(receipt.summary.byCategory.docs).toEqual({ files: 0, additions: 0, deletions: 0 });
    expect(Object.keys(receipt.summary.byCategory).sort()).toEqual(
      ["config", "deps", "docs", "generated", "other", "source", "test"],
    );
    expect(receipt.changes[0]).not.toHaveProperty("diff");
    expect(receipt.changes[0]).not.toHaveProperty("before");
    expect(receipt.changes[0]).not.toHaveProperty("after");
    expect(receipt.changes[0].category).toBe("source");
    expect(receipt.changes[1].category).toBe("deps");
    expect(receipt.scope.assessed).toBe(true);
    expect(receipt.scope.outOfScope).toEqual(["package.json"]);
    const ruleIds = receipt.findings.map((f) => f.ruleId);
    expect(ruleIds).toContain("tests.missing");
    expect(ruleIds).toContain("deps.new-dependency");
    expect(receipt.conclusion).toBe("NEEDS REVIEW");
    expect(receipt.reasons.length).toBeGreaterThanOrEqual(2);
  });

  it("returns PASS for an empty change set", () => {
    const receipt = buildReceipt({ ...input(), rawChanges: [], task: null });
    expect(receipt.conclusion).toBe("PASS");
    expect(receipt.summary.files).toBe(0);
    expect(receipt.reasons).toEqual(["No medium or higher findings."]);
    expect(receipt.scope.assessed).toBe(false);
  });

  it("returns FAIL when medium findings reach fail_on medium", () => {
    const config = structuredClone(DEFAULT_CONFIG);
    config.fail_on = "medium";
    const receipt = buildReceipt(input(config));
    expect(receipt.conclusion).toBe("FAIL");
  });
});
