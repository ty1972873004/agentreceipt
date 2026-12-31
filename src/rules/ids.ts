export const RULE_IDS = [
  "scope.out-of-scope",
  "scope.large-change",
  "sensitive.changed",
  "config.changed",
  "deps.new-dependency",
  "tests.deleted",
  "tests.missing",
  "tests.failed",
  "tests.timeout",
  "tests.not-run",
] as const;

export type RuleId = (typeof RULE_IDS)[number];
