import type { OriOpenCodeSessionSummary } from "../../../client/types";

const ACTIVE_STATES = new Set(["working", "watching", "permission", "question", "replied", "blocked"]);

/** Active sessions first, then the most recently updated. */
export function orderSessions(sessions: OriOpenCodeSessionSummary[]): OriOpenCodeSessionSummary[] {
  const rank = (session: OriOpenCodeSessionSummary) => (ACTIVE_STATES.has(session.state) ? 0 : 1);
  return [...sessions].sort((left, right) => rank(left) - rank(right) || right.updatedAt - left.updatedAt);
}

/** The directory most sessions run in, which rows leave unmentioned. */
export function commonDirectory(sessions: OriOpenCodeSessionSummary[]): string {
  const counts = new Map<string, number>();
  for (const session of sessions) counts.set(session.directory, (counts.get(session.directory) ?? 0) + 1);
  return [...counts].sort((left, right) => right[1] - left[1])[0]?.[0] ?? "";
}

/** One line per session in a SearchPanel: state dot, title, the directory when unusual, and the host at the right. */
export function SessionResult({
  session,
  common,
  disabled,
  onChoose,
}: {
  session: OriOpenCodeSessionSummary;
  common: string;
  disabled?: boolean;
  onChoose(): void;
}) {
  const unusual = session.directory !== common;
  const dot = session.state === "working" || session.state === "failed" ? ` ${session.state}` : "";
  return (
    <button
      type="button"
      className="result session-result"
      disabled={disabled}
      title={[session.title, session.activity, session.directory].filter(Boolean).join("\n")}
      onClick={onChoose}
    >
      <span className={`state-dot${dot}`} />
      <span className="result-title">{session.title}</span>
      {unusual ? <span className="session-result-directory">{session.directory.split("/").filter(Boolean).at(-1) ?? session.directory}</span> : null}
      <span className="result-path">{session.serverId}</span>
    </button>
  );
}
