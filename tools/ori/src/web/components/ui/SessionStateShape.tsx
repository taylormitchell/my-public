import type { SessionSignal } from "../../../client/todo-state";

/** A session link's icon while its session has something to show, as OpenCode's session tabs do. */
export function SessionStateShape({ signal, size = 17 }: { signal: SessionSignal; size?: number }) {
  return (
    <svg className={`session-shape ${signal}`} width={size} height={size} viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true">
      {signal === "working" ? <circle className="session-spinner" cx="10" cy="10" r="7" strokeDasharray="33 11" /> : null}
      {signal === "attention" ? <path d="M10 3.5v8.5M10 16.3v.1" strokeWidth="2.6" /> : null}
      {signal === "failed" ? <path d="M4.5 4.5l11 11M15.5 4.5l-11 11" strokeWidth="2.4" /> : null}
    </svg>
  );
}
