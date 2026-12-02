import { AsyncLocalStorage } from "node:async_hooks";
import { appendFileSync } from "node:fs";

// Interactions must respond within 100 ms, so a request may only do work in
// proportion to what it touches. Whole-workspace work (scans, full rebuilds,
// full snapshot reloads) belongs in the background. See docs/ARCHITECTURE.md.
const requests = new AsyncLocalStorage<{ label: string; logPath: string }>();

export function onCriticalPath<T>(label: string, logPath: string, run: () => T): T {
  return requests.run({ label, logPath }, run);
}

/**
 * Runs work outside the current request's critical path: background work it
 * starts, or blocking work it cannot avoid, such as a first build or a refresh
 * the user asked for.
 */
export function offCriticalPath<T>(run: () => T): T {
  return requests.exit(run);
}

/**
 * Marks whole-workspace work. On a request's critical path it is logged to the
 * stall log, or thrown when ORI_STRICT_CRITICAL_PATH is set, as tests do.
 */
export function assertOffCriticalPath(work: string): void {
  const request = requests.getStore();
  if (!request) return;
  const message = `${work} ran on the critical path of ${request.label}`;
  if (process.env.ORI_STRICT_CRITICAL_PATH) {
    // Callers may turn the error into a status message, so say it here too.
    console.error(message);
    throw new Error(message);
  }
  try {
    appendFileSync(request.logPath, `${new Date().toISOString()} ${message}\n`);
  } catch {
    // Diagnostics must never break the request.
  }
}
