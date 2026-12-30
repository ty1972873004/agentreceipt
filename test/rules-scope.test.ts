import { describe, expect, it } from "vitest";
import { DEFAULT_CONFIG, type Config } from "../src/config.js";
import { assessScope, scopeRules } from "../src/rules/scope.js";
import type { ChangedFile } from "../src/types.js";
import { change } from "./helpers/fixtures.js";

const outOfScopeRule = scopeRules.find((r) => r.id === "scope.out-of-scope")!;
const largeChangeRule = scopeRules.find((r) => r.id === "scope.large-change")!;

function ctx(changes: ChangedFile[], task: string | null, config: Config = structuredClone(DEFAULT_CONFIG)) {
  return { changes, task, config, testEvidence: { status: "skipped" as const } };
}

describe("assessScope", () => {
  it("flags changed files outside the paths mentioned in the task", () => {
    const changes = [change("src/auth/login.ts"), change("src/billing/charge.ts")];
    const result = assessScope(changes, "add rate limit to auth login", structuredClone(DEFAULT_CONFIG));
    expect(result.assessed).toBe(true);
    expect(result.anchors).toEqual(expect.arrayContaining(["auth", "login"]));
    expect(result.outOfScope).toEqual(["src/billing/charge.ts"]);
  });

  it("ignores paths matched by ignore_paths", () => {
    const changes = [change("src/auth/login.ts"), change("src/billing/charge.ts"), change("README.md")];
    const result = assessScope(changes, "add rate limit to auth login", structuredClone(DEFAULT_CONFIG));
    expect(result.outOfScope).not.toContain("README.md");
    expect(result.outOfScope).toContain("src/billing/charge.ts");
  });

  it("ignores nested paths matched by ignore_paths", () => {
    const changes = [change("src/auth/login.ts"), change("docs/README.md"), change("sub/Cargo.lock")];
    const result = assessScope(changes, "update auth login", structuredClone(DEFAULT_CONFIG));
    expect(result.outOfScope).not.toContain("docs/README.md");
    expect(result.outOfScope).not.toContain("sub/Cargo.lock");
  });

  it("is not assessed when the task is missing or blank", () => {
    for (const task of [null, "   "]) {
      const result = assessScope([change("src/auth/login.ts")], task, structuredClone(DEFAULT_CONFIG));
      expect(result.assessed).toBe(false);
      expect(result.note).toBeTruthy();
      expect(result.outOfScope).toEqual([]);
    }
  });

  it("is not assessed when the task mentions none of the changed modules", () => {
    const result = assessScope([change("src/auth/login.ts")], "fix the bug", structuredClone(DEFAULT_CONFIG));
    expect(result.assessed).toBe(false);
    expect(result.note).toBeTruthy();
  });

  it("does not treat generic directory names as anchors", () => {
    const result = assessScope([change("src/auth/login.ts")], "update src files", structuredClone(DEFAULT_CONFIG));
    expect(result.assessed).toBe(false);
  });
});

describe("scope.out-of-scope rule", () => {
  it("reports out-of-scope files", () => {
    const findings = outOfScopeRule.evaluate(
      ctx([change("src/auth/login.ts"), change("src/billing/charge.ts")], "add rate limit to auth login"),
    );
    expect(findings).toHaveLength(1);
    expect(findings[0].title).toBe("Out-of-scope changes");
    expect(findings[0].files).toContain("src/billing/charge.ts");
  });

  it("returns nothing when all changes are in scope", () => {
    const findings = outOfScopeRule.evaluate(ctx([change("src/auth/login.ts")], "update auth login"));
    expect(findings).toEqual([]);
  });
});

describe("scope.large-change rule", () => {
  it("fires above max_files", () => {
    const changes = Array.from({ length: 11 }, (_, i) => change(`src/f${i}.ts`));
    const findings = largeChangeRule.evaluate(ctx(changes, null));
    expect(findings).toHaveLength(1);
    expect(findings[0].title).toBe("Large change");
  });

  it("fires above max_lines", () => {
    const changes = Array.from({ length: 10 }, (_, i) => change(`src/f${i}.ts`, { additions: i === 0 ? 492 : 1 }));
    expect(largeChangeRule.evaluate(ctx(changes, null))).toHaveLength(1);
  });

  it("stays quiet at the limits", () => {
    const changes = Array.from({ length: 10 }, (_, i) => change(`src/f${i}.ts`, { additions: i === 0 ? 491 : 1 }));
    expect(largeChangeRule.evaluate(ctx(changes, null))).toEqual([]);
  });

  it("respects configured max_files", () => {
    const config = structuredClone(DEFAULT_CONFIG);
    config.scope.max_files = 1;
    const findings = largeChangeRule.evaluate(ctx([change("src/a.ts"), change("src/b.ts")], null, config));
    expect(findings).toHaveLength(1);
  });
});
