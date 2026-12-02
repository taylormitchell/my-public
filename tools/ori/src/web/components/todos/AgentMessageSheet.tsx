import { useEffect, useState } from "react";
import { agentMessageTarget, displayTitle, itemSession, itemSessionTitle, type OriItem, type OriOpenCodeSessionSummary } from "../../../client/types";
import { useOriStore } from "../../../client/store";
import { store } from "../../lib/api";
import { openExternalUri } from "../../lib/item";
import { BottomSheet } from "../ui/BottomSheet";
import { Icon } from "../ui/Icon";
import { SearchPanel } from "../ui/SearchPanel";
import { commonDirectory, orderSessions, SessionResult } from "../ui/SessionResult";
import { showSentToast } from "../ui/SentToast";

type Target =
  | { kind: "session"; serverId: string; sessionId: string; title: string; uri: string; state: string }
  | { kind: "new"; serverId: string };

/** Where a message goes by default: the assigned or linked session, else a new one. */
function defaultTarget(item: OriItem, servers: string[]): Target | null {
  const target = agentMessageTarget(item, servers);
  const own = itemSession(item);
  if (!target) return null;
  if (target.kind === "new") return target;
  if (!own) return null;
  return { ...target, title: itemSessionTitle(item) ?? own.uri, uri: own.uri, state: own.session?.state ?? "unknown" };
}

/**
 * Sends a message about an item to an agent and closes: to a todo's assigned
 * session, a new one, or another chosen session. A todo with no assignee is
 * assigned to whichever session receives it (AGT-12). A new session needs no
 * text: it then gets the standard handoff, or a line naming the item.
 */
export function AgentMessageSheet({ item, onClose }: { item: OriItem; onClose(): void }) {
  const servers = useOriStore((state) => state.config?.opencodeServers) ?? [];
  const [target, setTarget] = useState<Target | null>(() => defaultTarget(item, servers));
  const [text, setText] = useState("");
  const [choosing, setChoosing] = useState(false);

  if (choosing) {
    return <TargetChooser item={item} servers={servers} onChoose={(chosen) => { setTarget(chosen); setChoosing(false); }} onClose={() => setChoosing(false)} />;
  }

  const message = text.trim();
  const canSend = target !== null && (message !== "" || target.kind === "new");

  const send = () => {
    if (!canSend || !target) return;
    onClose();
    const label = target.kind === "new" ? "a new session" : target.title;
    store.getState().setStatus(`Sending to ${label}…`);
    void store.getState().messageAgent({
      path: item.path,
      text: message,
      target: target.kind === "session"
        ? { kind: "session", serverId: target.serverId, sessionId: target.sessionId }
        : target,
    }).then((sent) => {
      if (sent) showSentToast(`Sent to ${label}${sent.assigned ? " and assigned" : ""}`, sent.uri);
    });
  };

  return (
    <BottomSheet title={displayTitle(item)} onClose={onClose} autoFocus={false}>
      {target ? (
        <div className="agent-message-target">
          <button type="button" className="agent-target-pill" onClick={() => setChoosing(true)} aria-label="Choose where to send">
            <span className={`state-dot${target.kind === "new" ? " new" : target.state === "working" ? " working" : target.state === "failed" ? " failed" : " idle"}`} />
            <span className="agent-target-name">{target.kind === "session" ? target.title : "New session"}</span>
            <Icon name="chevron" size={14} />
          </button>
          {target.kind === "session" ? (
            <button type="button" className="icon-button" aria-label="Open session" title="Open session" onClick={() => openExternalUri(target.uri)}>
              <Icon name="link" size={18} />
            </button>
          ) : null}
        </div>
      ) : <p className="field-error" role="alert">No agent servers are configured.</p>}
      <textarea
        className="agent-message-input"
        rows={3}
        autoFocus
        placeholder={target?.kind === "new" ? "Message a new session (optional)…" : "Message this session…"}
        value={text}
        onChange={(event) => setText(event.target.value)}
        onKeyDown={(event) => {
          if (event.key === "Enter" && (event.metaKey || event.ctrlKey)) {
            event.preventDefault();
            send();
          }
        }}
      />
      <div className="agent-message-foot">
        {item.type === "todo" && !item.assignee && target ? <span className="agent-message-note">Sending assigns this todo to the session.</span> : null}
        <button type="button" className="primary" data-dialog-save aria-keyshortcuts="Meta+Enter Control+Enter" disabled={!canSend} onClick={send}>
          Send
        </button>
      </div>
    </BottomSheet>
  );
}

/** The assigned session, a new session, then recent sessions across servers. */
function TargetChooser({ item, servers, onChoose, onClose }: { item: OriItem; servers: string[]; onChoose(target: Target): void; onClose(): void }) {
  const [query, setQuery] = useState("");
  const [sessions, setSessions] = useState<OriOpenCodeSessionSummary[]>([]);
  const [loading, setLoading] = useState(true);
  useEffect(() => {
    let active = true;
    const timer = window.setTimeout(() => {
      void store.getState().searchOpenCodeSessions(query).then((result) => {
        if (!active) return;
        setSessions(orderSessions(result));
        setLoading(false);
      });
    }, 120);
    return () => { active = false; window.clearTimeout(timer); };
  }, [query]);
  const assigned = defaultTarget(item, servers);
  const common = commonDirectory(sessions);
  const choose = (session: OriOpenCodeSessionSummary) => onChoose({ kind: "session", serverId: session.serverId, sessionId: session.sessionId, title: session.title, uri: session.uri, state: session.state });
  const others = sessions.filter((session) => !(assigned?.kind === "session" && session.sessionId === assigned.sessionId));
  return (
    <SearchPanel label="Send to" caption="Send to" placeholder="Search sessions" query={query} onQuery={setQuery} onClose={onClose}>
      {!query.trim() && assigned?.kind === "session" ? (
        <button type="button" className="result session-result" onClick={() => onChoose(assigned)}>
          <span className={`state-dot${assigned.state === "working" ? " working" : ""}`} />
          <span className="result-title">{assigned.title}</span>
          <span className="result-path">Assigned</span>
        </button>
      ) : null}
      {!query.trim() && servers.map((serverId) => (
        <button key={serverId} type="button" className="result" onClick={() => onChoose({ kind: "new", serverId })}>
          <Icon name="plus" size={16} />
          <span className="result-title">New session</span>
          <span className="result-path">{serverId}</span>
        </button>
      ))}
      {loading ? <p className="search-panel-empty">Searching sessions…</p> : null}
      {others.map((session) => <SessionResult key={session.uri} session={session} common={common} onChoose={() => choose(session)} />)}
    </SearchPanel>
  );
}
