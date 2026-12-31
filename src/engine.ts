import type { Config, FailOn } from "./config.js";
import { classifyFile } from "./classify.js";
import { withIntegrity } from "./integrity.js";
import { assessScope, RULES } from "./rules/index.js";
import type { Rule, RuleContext } from "./rules/types.js";
import type {
  CategorySummary,
  ChangedFile,
  Conclusion,
  FileCategory,
  Finding,
  RawChangedFile,
  Receipt,
  SessionSummary,
  Severity,
  TestEvidence,
} from "./types.js";

export const SEVERITY_RANK: Record<Severity, number> = { info: 0, low: 1, medium: 2, high: 3 };

export function runRules(ctx: RuleContext, rules: Rule[] = RULES): Finding[] {
  const findings: Finding[] = [];
  for (const rule of rules) {
    const override = ctx.config.rules[rule.id];
    if (override?.enabled === false) continue;
    const severity = override?.severity ?? rule.defaultSeverity;
    for (const finding of rule.evaluate(ctx)) {
      findings.push({ ...finding, ruleId: rule.id, severity });
    }
  }
  return findings;
}

export function computeConclusion(findings: Finding[], failOn: FailOn): { conclusion: Conclusion; reasons: string[] } {
  const describe = (f: Finding) => `${f.severity} ${f.ruleId}: ${f.title}`;
  const highest = findings.reduce((max, f) => Math.max(max, SEVERITY_RANK[f.severity]), -1);
  if (failOn !== "never" && highest >= SEVERITY_RANK[failOn]) {
    return {
      conclusion: "FAIL",
      reasons: findings.filter((f) => SEVERITY_RANK[f.severity] >= SEVERITY_RANK[failOn]).map(describe),
    };
  }
  const review = findings.filter((f) => SEVERITY_RANK[f.severity] >= SEVERITY_RANK.medium);
  if (review.length > 0) {
    return { conclusion: "NEEDS REVIEW", reasons: review.map(describe) };
  }
  return { conclusion: "PASS", reasons: ["No medium or higher findings."] };
}

export const CATEGORIES: FileCategory[] = ["source", "test", "docs", "config", "deps", "generated", "other"];

export interface BuildReceiptInput {
  base: string;
  head: string;
  task: string | null;
  rawChanges: RawChangedFile[];
  config: Config;
  testEvidence: TestEvidence;
  session?: SessionSummary;
  toolVersion: string;
  now?: Date;
}

export function buildReceipt(input: BuildReceiptInput): Receipt {
  const changes: ChangedFile[] = input.rawChanges.map((file) => ({
    ...file,
    category: classifyFile(file.path, file.binary),
  }));
  const byCategory = Object.fromEntries(
    CATEGORIES.map((category) => [category, { files: 0, additions: 0, deletions: 0 }]),
  ) as Record<FileCategory, CategorySummary>;
  for (const file of changes) {
    const bucket = byCategory[file.category];
    bucket.files += 1;
    bucket.additions += file.additions;
    bucket.deletions += file.deletions;
  }
  const assessment = assessScope(changes, input.task, input.config);
  const findings = runRules({ changes, task: input.task, config: input.config, testEvidence: input.testEvidence });
  const { conclusion, reasons } = computeConclusion(findings, input.config.fail_on);
  return withIntegrity({
    schemaVersion: 1,
    toolVersion: input.toolVersion,
    generatedAt: (input.now ?? new Date()).toISOString(),
    base: input.base,
    head: input.head,
    task: input.task,
    summary: {
      files: changes.length,
      additions: changes.reduce((sum, file) => sum + file.additions, 0),
      deletions: changes.reduce((sum, file) => sum + file.deletions, 0),
      byCategory,
    },
    changes: changes.map(({ path, oldPath, status, additions, deletions, binary, category }) => ({
      path,
      ...(oldPath ? { oldPath } : {}),
      status,
      additions,
      deletions,
      binary,
      category,
    })),
    scope: assessment.assessed
      ? { assessed: true, anchors: assessment.anchors, outOfScope: assessment.outOfScope }
      : { assessed: false, ...(assessment.note ? { note: assessment.note } : {}) },
    testEvidence: input.testEvidence,
    ...(input.session ? { session: input.session } : {}),
    findings,
    conclusion,
    reasons,
  });
}
