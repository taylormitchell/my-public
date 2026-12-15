import type { AgentGlyphState, LinkMark, TodoDisplayState } from "../../../client/todo-state";

/** The shapes a link provider may draw in place of its state's own (docs/PLUGINS.md), on the box's 20-unit grid. */
const MARKS: Record<LinkMark, string> = {
  merge: "M6.6 14.4v-1.6Q6.6 9.4 10 9.4T13.4 12.8v1.6M10 9.4V5.4M8.1 7.2L10 5.3l1.9 1.9",
  queue: "M6 6.8h8M6 10h8M6 13.2h8",
  review: "M4.9 10Q10 3.6 15.1 10Q10 16.4 4.9 10zM10 9.2a.8.8 0 1 1 0 1.6.8.8 0 1 1 0-1.6z",
};

/** A checkbox whose shape, not color, shows the todo's state, as the TUI's glyphs do. An assigned agent's state, when it outranks the todo's own, takes the inside of the box, drawn as its provider's mark when it gives one. */
export function TodoStateShape({ state, agent = null, mark = null, size = 20 }: { state: TodoDisplayState; agent?: AgentGlyphState | null; mark?: LinkMark | null; size?: number }) {
  const shown = agent ? null : state;
  const filled = shown === "done" || shown === "closed";
  const tone = agent === "permission" || agent === "question" ? "attention" : agent;
  return (
    <svg className="todo-shape" width={size} height={size} viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <rect x="1.8" y="1.8" width="16.4" height="16.4" rx="4.5" strokeDasharray={shown === "backlog" ? "3 2.4" : undefined} fill={filled ? "currentColor" : "none"} />
      {shown === "done" ? <path d="M5.6 10.4l3 3 5.8-6.6" stroke="var(--bg)" strokeWidth="2" /> : null}
      {shown === "closed" ? <path d="M6.5 6.5l7 7M13.5 6.5l-7 7" stroke="var(--bg)" strokeWidth="1.8" /> : null}
      {shown === "active" ? <path d="M10 2.6h3.6a3.6 3.6 0 0 1 3.6 3.6v7.6a3.6 3.6 0 0 1-3.6 3.6H10z" fill="currentColor" stroke="none" /> : null}
      {shown === "blocked" ? <path d="M5.5 5.5l9 9" /> : null}
      {shown === "scheduled" ? <><circle cx="10" cy="10" r="4.6" strokeWidth="1.3" /><path d="M10 7.6v2.6l1.7 1" strokeWidth="1.3" /></> : null}
      {shown === "review" ? <circle cx="10" cy="10" r="3.2" fill="currentColor" stroke="none" /> : null}
      {agent && mark ? <path className={`agent-mark ${tone}`} d={MARKS[mark]} strokeWidth="1.6" data-mark={mark} /> : null}
      {!mark && (agent === "working" || agent === "watching") ? <circle className={`session-spinner agent-mark ${agent}`} cx="10" cy="10" r="4.4" strokeWidth="1.8" strokeDasharray="20 7.7" /> : null}
      {!mark && agent === "permission" ? <path className="agent-mark attention" d="M10 5.6v5.2M10 14.2v.1" strokeWidth="2.2" /> : null}
      {!mark && agent === "question" ? <path className="agent-mark attention" d="M7.9 7.6a2.2 2.2 0 1 1 3.1 2c-.6.3-1 .8-1 1.5v.4M10 14.2v.1" strokeWidth="1.8" /> : null}
      {!mark && agent === "failed" ? <path className="agent-mark failed" d="M7 7l6 6M13 7l-6 6" strokeWidth="1.8" /> : null}
    </svg>
  );
}
