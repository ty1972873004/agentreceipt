import { describe, expect, it } from "vitest";
import { renderCardHtml } from "../src/card.js";
import { DEFAULT_CONFIG } from "../src/config.js";
import { buildReceipt } from "../src/engine.js";
import type { Receipt } from "../src/types.js";

function makeReceipt(overrides: Partial<Receipt> = {}): Receipt {
  const receipt = buildReceipt({
    base: "abc1234",
    head: "def5678",
    task: "add rate limit to auth login",
    rawChanges: [
      {
        path: "src/auth/login.ts",
        status: "modified",
        additions: 12,
        deletions: 3,
        binary: false,
        diff: "+export const a = 2;",
        before: "export const a = 1;",
        after: "export const a = 2;",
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
    ],
    config: structuredClone(DEFAULT_CONFIG),
    testEvidence: {
      status: "passed",
      command: "npm test",
      exitCode: 0,
      durationMs: 1234,
      passed: 42,
      failed: 0,
      summary: "42 passed",
      outputHash: "sha256:deadbeef",
      outputTail: "42 passed\n<script>alert('x')</script>",
    },
    session: {
      source: "claude-code",
      model: "claude-sonnet-4-5",
      inputTokens: 1000,
      outputTokens: 200,
      totalTokens: 1200,
      estimatedCostUsd: 0.42,
      costSource: "authoritative",
      toolCalls: 3,
      durationMs: 65000,
      commands: ["npm test"],
    },
    toolVersion: "0.3.0",
    now: new Date("2026-12-31T12:00:00.000Z"),
  });
  return { ...receipt, ...overrides };
}

describe("renderCardHtml", () => {
  it("renders a self-contained card with the conclusion, changes, evidence and cost", () => {
    const receipt = makeReceipt();
    const html = renderCardHtml(receipt);
    expect(html.startsWith("<!doctype html>")).toBe(true);
    expect(html).toContain("NEEDS REVIEW");
    expect(html).toContain("src/auth/login.ts");
    expect(html).toContain("npm test");
    expect(html).toContain("$0.42");
    expect(html).toContain("sha256:deadbeef");
    expect(html).toContain(receipt.integrity.digest.slice(0, 23));
    expect(html).toContain("deps.new-dependency");
    expect(html).not.toMatch(/https?:\/\//);
  });

  it("escapes HTML in task, paths, findings and test output", () => {
    const receipt = makeReceipt({
      task: "fix <script>alert('task')</script>",
      testEvidence: {
        status: "passed",
        command: "npm test && echo <img src=x onerror=alert(1)>",
        summary: "<b>summary</b>",
        outputTail: "<script>alert('tail')</script>",
      },
    });
    const html = renderCardHtml(receipt);
    expect(html).not.toContain("<script>alert('task')</script>");
    expect(html).not.toContain("<script>alert('tail')</script>");
    expect(html).not.toContain("<img src=x");
    expect(html).toContain("&lt;script&gt;alert(&#39;task&#39;)&lt;/script&gt;");
    expect(html).toContain("&lt;b&gt;summary&lt;/b&gt;");
  });

  it("renders PASS and FAIL states with distinct styling and no-session cost fallback", () => {
    const pass = renderCardHtml(
      makeReceipt({ findings: [], conclusion: "PASS", reasons: ["No medium or higher findings."], session: undefined }),
    );
    expect(pass).toContain("pill pass");
    expect(pass).toContain("No findings.");
    expect(pass).toContain("no session log");
    const fail = renderCardHtml(
      makeReceipt({
        conclusion: "FAIL",
        findings: [{ ruleId: "tests.failed", severity: "high", title: "Tests failed", message: "exit 1" }],
      }),
    );
    expect(fail).toContain("pill fail");
    expect(fail).toContain("sev-high");
  });
});
