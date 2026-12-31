import path from "node:path";
import type { Rule } from "./types.js";

const SKIP_PATTERNS = [
  /\.skip\s*\(/,
  /\bxit\s*\(/,
  /\bxdescribe\s*\(/,
  /@pytest\.mark\.skip/,
  /\bt\.Skip\s*\(/,
  /#\[ignore\]/,
];

function addedLines(diff: string): string[] {
  return diff
    .split("\n")
    .filter((line) => line.startsWith("+") && !line.startsWith("+++"))
    .map((line) => line.slice(1));
}

export const testsRules: Rule[] = [
  {
    id: "tests.deleted",
    defaultSeverity: "high",
    evaluate(ctx) {
      const deletedTests = ctx.changes
        .filter((file) => file.category === "test" && file.status === "deleted")
        .map((file) => file.path);
      const skippedTests = ctx.changes
        .filter(
          (file) =>
            file.category === "test" &&
            addedLines(file.diff).some((line) => SKIP_PATTERNS.some((pattern) => pattern.test(line))),
        )
        .map((file) => file.path);
      if (deletedTests.length === 0 && skippedTests.length === 0) return [];
      const parts: string[] = [];
      if (deletedTests.length > 0) parts.push(`Deleted test files: ${deletedTests.join(", ")}`);
      if (skippedTests.length > 0) parts.push(`Added skip markers in: ${skippedTests.join(", ")}`);
      return [
        {
          title: "Tests deleted or skipped",
          message: parts.join("; "),
          files: [...new Set([...deletedTests, ...skippedTests])],
        },
      ];
    },
  },
  {
    id: "tests.missing",
    defaultSeverity: "medium",
    evaluate(ctx) {
      if (!ctx.config.tests.require_test_change) return [];
      const sourceFiles = ctx.changes.filter((file) => file.category === "source" && file.status !== "deleted");
      const testFiles = ctx.changes.filter((file) => file.category === "test" && file.status !== "deleted");
      const missing: string[] = [];
      for (const source of sourceFiles) {
        const sourcePath = source.path.replace(/\\/g, "/");
        const base = path.posix.basename(sourcePath);
        const ext = path.posix.extname(base);
        let stem = ext ? base.slice(0, -ext.length) : base;
        if (stem === "index" || stem === "main") {
          stem = path.posix.basename(path.posix.dirname(sourcePath));
        }
        const dir = path.posix.dirname(sourcePath);
        const related = testFiles.some((test) => {
          const testPath = test.path.replace(/\\/g, "/");
          if (stem && testPath.includes(stem)) return true;
          if (dir !== "." && testPath.startsWith(`${dir}/`)) return true;
          return false;
        });
        if (!related) missing.push(source.path);
      }
      if (missing.length === 0) return [];
      return [
        {
          title: "Source changes without tests",
          message: `No related test changes for: ${missing.join(", ")}`,
          files: missing,
        },
      ];
    },
  },
  {
    id: "tests.failed",
    defaultSeverity: "high",
    evaluate(ctx) {
      const evidence = ctx.testEvidence;
      if (evidence.status !== "failed") return [];
      const detail = evidence.summary ? `: ${evidence.summary}` : "";
      return [
        {
          title: "Tests failed",
          message: `Test command failed (${evidence.command ?? "unknown command"}, exit code ${evidence.exitCode ?? "?"})${detail}`,
        },
      ];
    },
  },
  {
    id: "tests.not-run",
    defaultSeverity: "medium",
    evaluate(ctx) {
      const evidence = ctx.testEvidence;
      if (evidence.status !== "skipped" && evidence.status !== "not-found") return [];
      const touched = ctx.changes.filter((file) => file.category === "source" || file.category === "test");
      if (touched.length === 0) return [];
      const reason =
        evidence.status === "not-found"
          ? "No test command was detected or configured."
          : "Tests were skipped (--no-tests).";
      return [
        {
          title: "Tests were not run",
          message: `${reason} Changed: ${touched.map((file) => file.path).join(", ")}`,
          files: touched.map((file) => file.path),
        },
      ];
    },
  },
  {
    id: "tests.timeout",
    defaultSeverity: "medium",
    evaluate(ctx) {
      const evidence = ctx.testEvidence;
      if (evidence.status !== "timeout") return [];
      return [
        {
          title: "Test run timed out",
          message: `Test command exceeded the timeout (${evidence.command ?? "unknown command"}).`,
        },
      ];
    },
  },
];
