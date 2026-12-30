import { scopeRules } from "./scope.js";
import { sensitiveRules } from "./sensitive.js";
import { depsRules } from "./deps.js";
import { testsRules } from "./tests.js";
import type { Rule } from "./types.js";

export type { Rule, RuleContext } from "./types.js";
export { assessScope } from "./scope.js";

export const RULES: Rule[] = [...scopeRules, ...sensitiveRules, ...depsRules, ...testsRules];
