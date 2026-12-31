import { describe, expect, it } from "vitest";
import { DEFAULT_CONFIG } from "../src/config.js";
import { buildReceipt } from "../src/engine.js";
import { COMMENT_MARKER, renderJson, renderMarkdown } from "../src/render.js";
import type { RawChangedFile, Receipt } from "../src/types.js";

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

function makeReceipt(overrides: Partial<Receipt> = {}): Receipt {
  const receipt = buildReceipt({
    base: "abc1234",
    head: "def5678",
    task: "update auth login",
    rawChanges,
    config: structuredClone(DEFAULT_CONFIG),
    testEvidence: { status: "passed", command: "npm test", exitCode: 0, durationMs: 1234, passed: 42, failed: 0, summary: "Tests 42 passed" },
    toolVersion: "0.1.0",
    now: new Date("2026-12-30T12:00:00.000Z"),
  });
  return { ...receipt, ...overrides };
}

describe("renderMarkdown", () => {
  it("starts with the comment marker and includes all sections", () => {
    const md = renderMarkdown(makeReceipt());
    expect(md.startsWith(COMMENT_MARKER)).toBe(true);
    expect(md).toContain("**Conclusion: NEEDS REVIEW**");
    expect(md).toContain("## What changed");
    expect(md).toContain("## Scope");
    expect(md).toContain("## Test evidence");
    expect(md).toContain("## Findings");
    expect(md).toContain("## Conclusion basis");
    expect(md).toContain("src/auth/login.ts");
    expect(md).toContain("deps.new-dependency");
    expect(md).toContain("New dependencies added");
    expect(md).toContain("- **Status:** passed");
    expect(md).toContain("- **Command:** `npm test`");
    expect(md).toContain("- **Duration:** 1.2s");
  });

  it("renders skipped test evidence with status only", () => {
    const md = renderMarkdown(makeReceipt({ testEvidence: { status: "skipped" } }));
    expect(md).toContain("- **Status:** skipped");
    expect(md).not.toContain("- **Command:**");
  });

  it("renders No findings for a clean receipt", () => {
    const clean = makeReceipt({
      findings: [],
      conclusion: "PASS",
      reasons: ["No medium or higher findings."],
      scope: { assessed: false, note: "No task description provided; scope was not assessed." },
    });
    const md = renderMarkdown(clean);
    expect(md).toContain("No findings.");
    expect(md).toContain("**Assessed:** no");
    expect(md).toContain("No task description provided; scope was not assessed.");
  });

  it("sanitizes task text so it cannot inject markdown sections or markers", () => {
    const receipt = makeReceipt({
      task: "fix login\n## Injected heading\n| a | b |\n<!-- agentreceipt -->",
    });
    const md = renderMarkdown(receipt);
    expect(md.split(COMMENT_MARKER).length - 1).toBe(1);
    expect(md).not.toContain("\n## Injected heading");
    expect(md).toContain("**Task:** fix login ## Injected heading | a | b | &lt;!-- agentreceipt --&gt;");
  });

  it("truncates very long task text", () => {
    const receipt = makeReceipt({ task: "x".repeat(400) });
    const md = renderMarkdown(receipt);
    expect(md).toContain(`**Task:** ${"x".repeat(300)}…`);
  });

  it("escapes pipes and newlines in table cells", () => {
    const receipt = makeReceipt({
      findings: [
        {
          ruleId: "scope.out-of-scope",
          severity: "medium",
          title: "Odd | title",
          message: "line one\nline two | more",
        },
      ],
    });
    const md = renderMarkdown(receipt);
    expect(md).toContain("Odd \\| title");
    expect(md).toContain("line one line two \\| more");
  });
});

describe("renderJson", () => {
  it("round-trips the receipt", () => {
    const receipt = makeReceipt();
    expect(JSON.parse(renderJson(receipt))).toEqual(receipt);
  });
});
