import picomatch from "picomatch";
import type { Rule } from "./types.js";

function matchesAny(filePath: string, globs: string[]): boolean {
  return globs.some((glob) => picomatch.isMatch(filePath, glob, { dot: true, nocase: true }));
}

export const sensitiveRules: Rule[] = [
  {
    id: "sensitive.changed",
    defaultSeverity: "high",
    evaluate(ctx) {
      const files = ctx.changes
        .map((file) => file.path)
        .filter((filePath) => matchesAny(filePath, ctx.config.scope.sensitive_paths));
      if (files.length === 0) return [];
      return [
        {
          title: "Sensitive files changed",
          message: `Changes touch sensitive paths: ${files.join(", ")}`,
          files,
        },
      ];
    },
  },
  {
    id: "config.changed",
    defaultSeverity: "high",
    evaluate(ctx) {
      const changed = ctx.changes.some((file) => file.path === ".agentverdict.yml");
      if (!changed) return [];
      return [
        {
          title: "Verdict config changed",
          message: "The .agentverdict.yml file was modified; in CI the base branch config is used instead.",
          files: [".agentverdict.yml"],
        },
      ];
    },
  },
];
