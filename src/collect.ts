import { collectWith, type CollectOptions, type Target } from "./collect-core.js";
import type { Evidence } from "./evidence.js";
import { HttpWire } from "./wire/http.js";
import { StdioWire } from "./wire/stdio.js";

export { DEFAULT_OPTIONS, type CollectOptions, type Target, type WireFactory } from "./collect-core.js";

/**
 * Connect, read the declared surface, and run the probes the level allows.
 * This is the Node entry: it can start a process. Everything it does after
 * opening the connection is in `collect-core.ts`, which the browser build
 * shares.
 */
export function collect(target: Target, overrides: Partial<CollectOptions> = {}): Promise<Evidence> {
  return collectWith((wanted) => (wanted.kind === "stdio" ? new StdioWire(wanted) : new HttpWire(wanted)), target, overrides);
}
