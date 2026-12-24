import { behaviourRules } from "./behaviour.js";
import { protocolRules } from "./protocol.js";
import { toolRules } from "./tools.js";
import type { Rule } from "./types.js";

export const rules: readonly Rule[] = [...protocolRules, ...toolRules, ...behaviourRules];

export function ruleById(id: string): Rule | undefined {
  return rules.find((rule) => rule.id === id);
}

export type { Basis, Finding, Hit, Rule, RuleMeta, Severity } from "./types.js";
