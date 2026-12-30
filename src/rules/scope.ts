import picomatch from "picomatch";
import type { Config } from "../config.js";
import type { ChangedFile } from "../types.js";
import type { Rule } from "./types.js";

const STOP_SEGMENTS = new Set([
  "src",
  "lib",
  "libs",
  "app",
  "apps",
  "packages",
  "pkg",
  "index",
  "main",
  "test",
  "tests",
  "__tests__",
  "spec",
  "specs",
  "docs",
  "doc",
  "dist",
  "build",
  "out",
  "internal",
  "cmd",
  "utils",
  "common",
  "types",
  "config",
  "configs",
  "scripts",
  "assets",
  "public",
  "static",
]);

export interface ScopeAssessment {
  assessed: boolean;
  note?: string;
  anchors: string[];
  outOfScope: string[];
}

export function pathSegments(filePath: string): string[] {
  const segments = filePath.replace(/\\/g, "/").split("/").filter(Boolean);
  const result: string[] = [];
  segments.forEach((segment, index) => {
    let value = segment.toLowerCase();
    if (index === segments.length - 1) {
      const dot = value.lastIndexOf(".");
      if (dot > 0) value = value.slice(0, dot);
    }
    if (value.length >= 2 && !STOP_SEGMENTS.has(value)) result.push(value);
  });
  return result;
}

function isIgnored(filePath: string, config: Config): boolean {
  return config.scope.ignore_paths.some((glob) => picomatch.isMatch(filePath, glob, { dot: true, nocase: true }));
}

export function assessScope(changes: ChangedFile[], task: string | null, config: Config): ScopeAssessment {
  if (!task || task.trim() === "") {
    return { assessed: false, note: "No task description provided; scope was not assessed.", anchors: [], outOfScope: [] };
  }
  const taskLower = task.toLowerCase();
  const anchors: string[] = [];
  for (const file of changes) {
    for (const segment of pathSegments(file.path)) {
      if (taskLower.includes(segment) && !anchors.includes(segment)) anchors.push(segment);
    }
  }
  if (anchors.length === 0) {
    return {
      assessed: false,
      note: "Task description did not mention any changed paths or modules; scope was not assessed.",
      anchors: [],
      outOfScope: [],
    };
  }
  const outOfScope = changes
    .filter((file) => !isIgnored(file.path, config) && !pathSegments(file.path).some((segment) => anchors.includes(segment)))
    .map((file) => file.path);
  return { assessed: true, anchors, outOfScope };
}

export const scopeRules: Rule[] = [
  {
    id: "scope.out-of-scope",
    defaultSeverity: "medium",
    evaluate(ctx) {
      const assessment = assessScope(ctx.changes, ctx.task, ctx.config);
      if (!assessment.assessed || assessment.outOfScope.length === 0) return [];
      return [
        {
          title: "Out-of-scope changes",
          message: `Files not mentioned in the task: ${assessment.outOfScope.join(", ")}`,
          files: assessment.outOfScope,
        },
      ];
    },
  },
  {
    id: "scope.large-change",
    defaultSeverity: "low",
    evaluate(ctx) {
      const files = ctx.changes.length;
      const lines = ctx.changes.reduce((sum, file) => sum + file.additions + file.deletions, 0);
      const { max_files, max_lines } = ctx.config.scope;
      if (files > max_files || lines > max_lines) {
        return [
          {
            title: "Large change",
            message: `${files} files changed, ${lines} lines changed (limits: ${max_files} files, ${max_lines} lines)`,
          },
        ];
      }
      return [];
    },
  },
];
