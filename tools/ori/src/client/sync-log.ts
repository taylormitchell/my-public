/**
 * What this client's sync is doing and has done lately, in memory. The Sync and diagnostics sheet draws it, central telemetry
 * (`sync.*` events, tools/telemetry README) reports it and Copy all prints it, so the three cannot drift. The web has one
 * sync loop: the 15-second `/changes/poll` and the reload it asks for.
 */
export type SyncState = "idle" | "polling" | "reloading" | "error" | "offline";

export type SyncActivity = { at: number; kind: "poll" | "reload" | "error" | "request"; text: string; ms: number | null };

export type TelemetryEvent = { id: string; occurredAt: string; level: "info" | "warn"; kind: "log"; message: string; logger: "sync"; context: Record<string, unknown> };

type Window = { start: number; polls: number; errors: number; changed: number; pollMs: number[]; reloadMs: number[]; slow: number; from: number | null; to: number | null };

const SLOW_MS = 10_000;
const SUMMARY_MS = 600_000;
const ACTIVITY_CAP = 50;
const QUEUE_CAP = 500;

const newWindow = (now: number): Window => ({ start: now, polls: 0, errors: 0, changed: 0, pollMs: [], reloadMs: [], slow: 0, from: null, to: null });

function stats(list: number[]) {
  if (list.length === 0) return null;
  const sorted = [...list].sort((a, b) => a - b);
  const at = (fraction: number) => Math.round(sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * fraction))]!);
  return { p50Ms: at(0.5), p95Ms: at(0.95), maxMs: Math.round(sorted.at(-1)!) };
}

export function createSyncLog(clock: () => number = Date.now) {
  let state: SyncState = "idle";
  let since = clock();
  let step: { name: "poll" | "reload"; began: number } | null = null;
  let slowSent = 0;
  let revision: number | null = null;
  let lastOk: number | null = null;
  let offlineSince: number | null = null;
  let window = newWindow(clock());
  const errors: SyncActivity[] = [];
  const activity: SyncActivity[] = [];
  const requests: SyncActivity[] = [];
  const queue: TelemetryEvent[] = [];
  const session = Math.random().toString(36).slice(2, 10);
  let counter = 0;
  let where = { server: "", build: "", userAgent: "" };
  let sender: ((events: TelemetryEvent[]) => Promise<boolean>) | null = null;
  const listeners = new Set<() => void>();

  const changed = () => listeners.forEach((listener) => listener());
  const keep = (list: SyncActivity[], entry: SyncActivity, cap = ACTIVITY_CAP) => {
    list.unshift(entry);
    list.length = Math.min(list.length, cap);
  };
  const emit = (message: string, context: Record<string, unknown>, level: "info" | "warn" = "info") => {
    queue.push({ id: `web-${session}-${++counter}`, occurredAt: new Date(clock()).toISOString(), level, kind: "log", message, logger: "sync", context: { session, ...context } });
    if (queue.length > QUEUE_CAP) queue.splice(0, queue.length - QUEUE_CAP);
  };
  const move = (next: SyncState, detail?: string) => {
    if (next === state) return;
    const now = clock();
    const from = state;
    const fromMs = now - since;
    state = next;
    since = now;
    if (!(from === "polling" && next === "idle")) emit("sync.state", { from, to: next, fromMs, detail: detail ?? null, revision });
    changed();
  };

  let sending = false;
  const flush = async () => {
    if (!sender || sending) return;
    sending = true;
    try {
      while (queue.length > 0) {
        const batch = queue.splice(0, 200);
        const delivered = await sender(batch).catch(() => false);
        if (!delivered) {
          queue.unshift(...batch);
          return;
        }
      }
    } finally {
      sending = false;
    }
  };

  const closeWindow = (all: boolean) => {
    const now = clock();
    if (window.polls === 0 || (!all && now - window.start < SUMMARY_MS)) return;
    emit("sync.summary", {
      windowStart: new Date(window.start).toISOString(), windowSec: Math.round((now - window.start) / 1000), polls: window.polls, errors: window.errors, changed: window.changed,
      poll: stats(window.pollMs), reload: stats(window.reloadMs), slowEvents: window.slow, revisionFrom: window.from, revisionTo: window.to, state, offline: state === "offline",
    });
    window = newWindow(now);
  };

  const tick = () => {
    const now = clock();
    if (step) {
      const busy = now - step.began;
      const due = slowSent === 0 ? SLOW_MS : SLOW_MS + 20_000 + 60_000 * (slowSent - 1);
      if (busy >= due && slowSent < 5) {
        slowSent += 1;
        window.slow += 1;
        emit("sync.slow", { state, step: step.name, busyMs: busy, stateMs: now - since, revision, offline: state === "offline" }, "warn");
      }
    }
    closeWindow(false);
    void flush();
  };

  const sections = (now: number) => {
    const clockText = (at: number) => new Date(at).toLocaleTimeString();
    const ago = (at: number) => `${Math.max(0, Math.round((now - at) / 1000))} s ago`;
    const line = (entry: SyncActivity) => ({ label: `${clockText(entry.at)} ${entry.kind}${entry.ms === null ? "" : ` ${Math.round(entry.ms)} ms`}`, value: entry.text });
    return [
      { title: "Sync now", rows: [
        { label: "State", value: `${state}${step ? ` (${step.name} for ${((now - step.began) / 1000).toFixed(1)} s)` : ""}, for ${Math.round((now - since) / 1000)} s` },
        { label: "Last success", value: lastOk === null ? "never" : ago(lastOk) },
        { label: "Pending local changes", value: "none: the server writes each change as it is made" },
        { label: "Change revision", value: revision === null ? "unknown" : String(revision) },
        { label: "Network", value: state === "offline" ? `offline since ${ago(offlineSince ?? now)}` : "reachable" },
        { label: "Telemetry buffered", value: String(queue.length) },
        { label: "In flight", value: step ? `${step.name} ${((now - step.began) / 1000).toFixed(1)} s` : "none" },
        { label: "Last errors", value: errors.length === 0 ? "none" : errors.map((error) => `${clockText(error.at)} ${error.text}`).join("\n") },
      ] },
      { title: "Where", rows: [{ label: "Server", value: where.server }, { label: "Browser", value: where.userAgent }, { label: "Session", value: session }] },
      { title: "Versions", rows: [{ label: "Web build", value: where.build }] },
      { title: "Sync steps, newest first", rows: activity.map(line) },
      { title: "Recent requests, newest first", rows: requests.map(line) },
    ];
  };

  return {
    /** Where this client talks to and what it runs, for the sheet. */
    configure(next: { server: string; build: string; userAgent: string; send: (events: TelemetryEvent[]) => Promise<boolean> }) {
      where = { server: next.server, build: next.build, userAgent: next.userAgent };
      sender = next.send;
    },
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
    tick,
    flush,

    /** A `/changes/poll` has started. */
    pollStarted() {
      step = { name: "poll", began: clock() };
      slowSent = 0;
      if (state === "idle") move("polling");
    },
    /** It was answered (`error` null) or failed. */
    pollEnded(result: { ms: number; revisionBefore: number | null; revisionAfter: number | null; changed: boolean; error: string | null; offline: boolean }) {
      const now = clock();
      step = null;
      window.polls += 1;
      window.pollMs.push(result.ms);
      window.from ??= result.revisionBefore;
      window.to = result.revisionAfter ?? window.to;
      if (result.revisionAfter !== null) revision = result.revisionAfter;
      if (result.error) {
        window.errors += 1;
        const entry: SyncActivity = { at: now, kind: "error", text: `poll failed: ${result.error}`, ms: result.ms };
        keep(errors, entry, 5);
        keep(activity, entry);
        emit("sync.round", { kind: "poll", ms: Math.round(result.ms), revisionBefore: result.revisionBefore, revisionAfter: result.revisionAfter, changed: false, error: result.error }, "warn");
        if (result.offline) {
          offlineSince ??= now;
          move("offline", result.error);
        } else {
          move("error", result.error);
        }
        return;
      }
      lastOk = now;
      if (offlineSince !== null) {
        emit("sync.online", { offlineMs: now - offlineSince, buffered: queue.length });
        offlineSince = null;
        void flush();
      }
      if (result.changed || result.ms >= 1000) {
        window.changed += result.changed ? 1 : 0;
        keep(activity, { at: now, kind: "poll", text: `revision ${result.revisionBefore ?? "none"} to ${result.revisionAfter ?? "none"}${result.changed ? ", another client changed the workspace" : ""}`, ms: result.ms });
        if (result.ms >= 1000) emit("sync.round", { kind: "poll", ms: Math.round(result.ms), revisionBefore: result.revisionBefore, revisionAfter: result.revisionAfter, changed: result.changed, error: null });
      }
      if (!result.changed) move("idle");
    },
    reloadStarted() {
      step = { name: "reload", began: clock() };
      slowSent = 0;
      move("reloading");
    },
    reloadEnded(ms: number, error: string | null) {
      const now = clock();
      step = null;
      window.reloadMs.push(ms);
      keep(activity, { at: now, kind: error ? "error" : "reload", text: error ? `reload failed: ${error}` : "reloaded the views and settings after the change", ms });
      if (error || ms >= 1000) emit("sync.round", { kind: "reload", ms: Math.round(ms), revisionAfter: revision, error }, error ? "warn" : "info");
      if (error) keep(errors, { at: now, kind: "error", text: `reload failed: ${error}`, ms }, 5);
      move(error ? "error" : "idle", error ?? undefined);
    },
    /** A request the user's actions made, for the sheet's request list. */
    request(route: string, ms: number, status: string) {
      keep(requests, { at: clock(), kind: "request", text: `${route} ${status}`, ms });
      changed();
    },
    /** Sends the open window and what is buffered, as the page goes. */
    leaving() {
      closeWindow(true);
      void flush();
    },

    sections: (now = clock()) => sections(now),
    report(now = clock()) {
      const lines = [`Ori web sync report, ${new Date(now).toISOString()}`];
      for (const section of sections(now)) lines.push("", section.title, ...section.rows.map((row) => `- ${row.label}: ${row.value}`));
      return lines.join("\n");
    },
  };
}

export type SyncLog = ReturnType<typeof createSyncLog>;

export const syncLog = createSyncLog();
