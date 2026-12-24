import type { Finding, Severity } from "./rules/types.js";

export type Letter = "A" | "B" | "C" | "D" | "F";

export interface Grade {
  score: number;
  letter: Letter;
  counts: Record<Severity, number>;
}

/** Points a rule costs the first time it fires. Info is advice, and free. */
export const WEIGHTS: Record<Severity, number> = { high: 15, medium: 7, low: 3, info: 0 };

export const SEVERITY_ORDER: readonly Severity[] = ["high", "medium", "low", "info"];

/**
 * Start at 100 and subtract. A rule costs its full weight once, then a third
 * of it for each further hit, and never more than double in total: thirty
 * undescribed parameters are one habit, not thirty mistakes.
 */
export function grade(findings: Finding[]): Grade {
  const counts: Record<Severity, number> = { high: 0, medium: 0, low: 0, info: 0 };
  const perRule = new Map<string, number[]>();
  for (const finding of findings) {
    counts[finding.severity] += 1;
    const weights = perRule.get(finding.id) ?? [];
    weights.push(WEIGHTS[finding.severity]);
    perRule.set(finding.id, weights);
  }

  let deduction = 0;
  for (const weights of perRule.values()) {
    weights.sort((a, b) => b - a);
    const first = weights[0] ?? 0;
    const rest = weights.slice(1).reduce((sum, weight) => sum + weight / 3, 0);
    deduction += Math.min(first + rest, first * 2);
  }

  const score = Math.max(0, Math.round(100 - deduction));
  const letter: Letter = score >= 90 ? "A" : score >= 80 ? "B" : score >= 65 ? "C" : score >= 50 ? "D" : "F";
  return { score, letter, counts };
}

export function atOrAbove(severity: Severity, threshold: Severity): boolean {
  return SEVERITY_ORDER.indexOf(severity) <= SEVERITY_ORDER.indexOf(threshold);
}
