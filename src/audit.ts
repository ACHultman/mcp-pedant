import { collect, type CollectOptions, type Target } from "./collect.js";
import type { Evidence } from "./evidence.js";
import { reportOf, type AuditConfig, type Report } from "./judge.js";

// Judging is pure and lives in `judge.ts`, where the browser build can reach
// it without also importing the code that starts processes.
export { exercisedOf, judge, reportOf, type AuditConfig, type Exercised, type Report } from "./judge.js";

export interface AuditOptions extends Partial<CollectOptions> {
  config?: AuditConfig;
}

/** Connect to a server, probe it as far as the level allows, and judge what came back. */
export async function audit(target: Target, options: AuditOptions = {}): Promise<{ report: Report; evidence: Evidence }> {
  const { config, ...collectOptions } = options;
  const evidence = await collect(target, collectOptions);
  return { report: reportOf(evidence, config), evidence };
}
