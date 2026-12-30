import type { FailOn } from "./config.js";
import type { Conclusion, Finding, Severity } from "./types.js";
import { RULES } from "./rules/index.js";
import type { Rule, RuleContext } from "./rules/types.js";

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
