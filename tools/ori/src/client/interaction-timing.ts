export const INTERACTION_BUDGET_MS = 100;
const FLUSH_INTERVAL_MS = 60_000;

export type InteractionSummary = {
  action: string;
  count: number;
  overBudget: number;
  p50Ms: number;
  p95Ms: number;
  maxMs: number;
};

/**
 * Collects input-to-next-frame durations per action and reports one summary
 * per action each minute, so the log grows with time rather than keystrokes.
 */
export function createInteractionRecorder(report: (summaries: InteractionSummary[]) => Promise<unknown>) {
  const samples = new Map<string, number[]>();
  let pending: { label: string; startedAt: number } | null = null;

  const record = (action: string, ms: number) => {
    const list = samples.get(action) ?? [];
    list.push(ms);
    samples.set(action, list);
  };

  const flush = () => {
    if (samples.size === 0) return;
    const summaries = [...samples].map(([action, list]) => {
      const sorted = [...list].sort((left, right) => left - right);
      const at = (fraction: number) => Math.round(sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * fraction))]!);
      return {
        action,
        count: sorted.length,
        overBudget: sorted.filter((ms) => ms > INTERACTION_BUDGET_MS).length,
        p50Ms: at(0.5),
        p95Ms: at(0.95),
        maxMs: Math.round(sorted.at(-1)!),
      };
    });
    samples.clear();
    void report(summaries).catch(() => undefined);
  };

  const timer = setInterval(flush, FLUSH_INTERVAL_MS);
  // Bun timers would otherwise keep a finished process alive; browsers return a number.
  const handle: unknown = timer;
  if (typeof handle === "object" && handle !== null && "unref" in handle && typeof handle.unref === "function") handle.unref();

  return {
    /** Input arrived; inputs before the next frame share the earliest start. */
    input(label: string) {
      pending ??= { label, startedAt: performance.now() };
    },
    /** Names the pending interaction after the action it dispatched. */
    label(action: string) {
      if (pending) pending.label = action;
    },
    /** A frame was drawn: the pending interaction is complete. */
    frame() {
      if (!pending) return;
      record(pending.label, performance.now() - pending.startedAt);
      pending = null;
    },
    record,
    stop() {
      clearInterval(timer);
      flush();
    },
  };
}
