import { describe, expect, it } from "vitest";
import { DEFAULT_CONFIG, type Config } from "../src/config.js";
import { testsRules } from "../src/rules/tests.js";
import type { ChangedFile, TestEvidence } from "../src/types.js";
import { change } from "./helpers/fixtures.js";

const deletedRule = testsRules.find((r) => r.id === "tests.deleted")!;
const missingRule = testsRules.find((r) => r.id === "tests.missing")!;
const failedRule = testsRules.find((r) => r.id === "tests.failed")!;
const timeoutRule = testsRules.find((r) => r.id === "tests.timeout")!;
const notRunRule = testsRules.find((r) => r.id === "tests.not-run")!;

function ctx(changes: ChangedFile[], overrides: { config?: Config; testEvidence?: TestEvidence } = {}) {
  return {
    changes,
    task: null,
    config: overrides.config ?? structuredClone(DEFAULT_CONFIG),
    testEvidence: overrides.testEvidence ?? { status: "skipped" as const },
  };
}

describe("tests.deleted rule", () => {
  it("reports deleted test files", () => {
    const findings = deletedRule.evaluate(ctx([change("src/a.test.ts", { category: "test", status: "deleted" })]));
    expect(findings).toHaveLength(1);
    expect(findings[0].title).toBe("Tests deleted or skipped");
    expect(findings[0].message).toContain("src/a.test.ts");
  });

  it("reports skip markers added to test files", () => {
    const js = deletedRule.evaluate(
      ctx([change("src/a.test.ts", { category: "test", diff: "+it.skip(\"works\", () => {});\n" })]),
    );
    expect(js).toHaveLength(1);
    expect(js[0].files).toContain("src/a.test.ts");

    const py = deletedRule.evaluate(
      ctx([change("tests/test_a.py", { category: "test", diff: "+@pytest.mark.skip\n+def test_a():\n" })]),
    );
    expect(py).toHaveLength(1);
  });

  it("does not flag ordinary test additions", () => {
    const findings = deletedRule.evaluate(
      ctx([change("src/a.test.ts", { category: "test", diff: "+it(\"works\", () => {});\n" })]),
    );
    expect(findings).toEqual([]);
  });
});

describe("tests.missing rule", () => {
  it("reports source changes without related test changes", () => {
    const findings = missingRule.evaluate(ctx([change("src/auth/login.ts")]));
    expect(findings).toHaveLength(1);
    expect(findings[0].title).toBe("Source changes without tests");
    expect(findings[0].files).toEqual(["src/auth/login.ts"]);
  });

  it("is satisfied by a related test file", () => {
    const findings = missingRule.evaluate(
      ctx([change("src/auth/login.ts"), change("src/auth/login.test.ts", { category: "test" })]),
    );
    expect(findings).toEqual([]);
  });

  it("is satisfied by a test in an adjacent __tests__ directory", () => {
    const findings = missingRule.evaluate(
      ctx([
        change("src/auth/index.ts"),
        change("src/auth/__tests__/index.test.ts", { category: "test", status: "added" }),
      ]),
    );
    expect(findings).toEqual([]);
  });

  it("can be disabled through require_test_change", () => {
    const config = structuredClone(DEFAULT_CONFIG);
    config.tests.require_test_change = false;
    expect(missingRule.evaluate(ctx([change("src/auth/login.ts")], { config }))).toEqual([]);
  });

  it("does not fire when only tests changed", () => {
    expect(missingRule.evaluate(ctx([change("src/auth/login.test.ts", { category: "test" })]))).toEqual([]);
  });
});

describe("tests.failed rule", () => {
  it("reports failed test runs", () => {
    const findings = failedRule.evaluate(
      ctx([], { testEvidence: { status: "failed", command: "npm test", exitCode: 1, summary: "1 failed" } }),
    );
    expect(findings).toHaveLength(1);
    expect(findings[0].title).toBe("Tests failed");
    expect(findings[0].message).toContain("npm test");
    expect(findings[0].message).toContain("1");
  });

  it("ignores passing runs", () => {
    expect(failedRule.evaluate(ctx([], { testEvidence: { status: "passed", command: "npm test", exitCode: 0 } }))).toEqual([]);
  });
});

describe("tests.not-run rule", () => {
  it("reports skipped tests when source or test files changed", () => {
    const findings = notRunRule.evaluate(ctx([change("src/app.ts")], { testEvidence: { status: "skipped" } }));
    expect(findings).toHaveLength(1);
    expect(findings[0].title).toBe("Tests were not run");
    expect(findings[0].message).toContain("skipped");
    expect(findings[0].files).toEqual(["src/app.ts"]);
  });

  it("reports a missing test command when tests could not be detected", () => {
    const findings = notRunRule.evaluate(ctx([change("src/app.ts")], { testEvidence: { status: "not-found" } }));
    expect(findings).toHaveLength(1);
    expect(findings[0].message).toContain("No test command");
  });

  it("does not fire when tests ran, passed, failed or timed out", () => {
    for (const status of ["passed", "failed", "timeout"] as const) {
      expect(notRunRule.evaluate(ctx([change("src/app.ts")], { testEvidence: { status } }))).toEqual([]);
    }
  });

  it("does not fire when only docs or config changed", () => {
    expect(notRunRule.evaluate(ctx([change("README.md", { category: "docs" })], { testEvidence: { status: "skipped" } }))).toEqual([]);
  });
});

describe("tests.timeout rule", () => {
  it("reports timed out test runs", () => {
    const findings = timeoutRule.evaluate(ctx([], { testEvidence: { status: "timeout", command: "npm test" } }));
    expect(findings).toHaveLength(1);
    expect(findings[0].title).toBe("Test run timed out");
  });
});
