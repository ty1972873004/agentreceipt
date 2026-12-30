import type { Config } from "../config.js";
import type { ChangedFile, RuleFinding, Severity, TestEvidence } from "../types.js";
import type { RuleId } from "./ids.js";

export interface RuleContext {
  changes: ChangedFile[];
  task: string | null;
  config: Config;
  testEvidence: TestEvidence;
}

export interface Rule {
  id: RuleId;
  defaultSeverity: Severity;
  evaluate(ctx: RuleContext): RuleFinding[];
}
