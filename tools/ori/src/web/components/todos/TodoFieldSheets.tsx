import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { assigneeDisplayLabel, isSessionTarget, todoBlockedBy, todoBlockedReason, todoBlocker, type OriItem, type OriOpenCodeSessionSummary } from "../../../client/types";
import { store } from "../../lib/api";
import { keepKeyboardOpen } from "../../lib/keyboard";
import { useOriStore } from "../../../client/store";
import { BottomSheet } from "../ui/BottomSheet";
import { itemLabel } from "../../lib/item";
import { sheetActions } from "../../lib/actions";
import { pageRow } from "../../lib/row-actions";
import type { ActionId } from "../../../client/actions";
import { Icon } from "../ui/Icon";
import { ItemShape } from "../ui/ItemShape";
import { useItemSearch } from "../sheets/search";
import { SearchPanel } from "../ui/SearchPanel";
import { commonDirectory, orderSessions, SessionResult } from "../ui/SessionResult";
import { useCapturedTodoField } from "./todo-field-target";

export type TodoFieldSheet =
  | { kind: "blocked" }
  | { kind: "assign" }
  | { kind: "link" }
  | { kind: "start" }
  | { kind: "assignee" };

export function TodoFieldSheets({
  item,
  sheet,
  onClose,
  onFeedback,
}: {
  item: OriItem;
  sheet: TodoFieldSheet | null;
  onClose(): void;
  onFeedback(message: string): void;
}) {
  if (!sheet) return null;
  switch (sheet.kind) {
    case "blocked":
      return <BlockedSheet item={item} onClose={onClose} />;
    case "assign":
    case "link":
    case "start":
      return <AgentChooserSheet key={sheet.kind} item={item} kind={sheet.kind} onClose={onClose} onFeedback={onFeedback} />;
    case "assignee":
      return <AssigneeSheet item={item} onClose={onClose} />;
  }
}

export function BlockedSheet({ item, onClose }: { item: OriItem; onClose(): void }) {
  const itemsByPath = useOriStore((state) => state.itemsByPath);
  const searchResults = useOriStore((state) => state.searchResults);
  const searchLoading = useOriStore((state) => state.searchLoading);
  const revalidate = useCapturedTodoField(item, "blocked");
  const [reason, setReason] = useState(() => todoBlockedReason(item) ?? "");
  const [blockerId, setBlockerId] = useState(() => todoBlockedBy(item));
  const [search, setSearch] = useState("");
  const [choosing, setChoosing] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const chooserInput = useRef<HTMLInputElement>(null);
  const cachedTodos = Object.values(itemsByPath).filter((candidate) => candidate.type === "todo" && candidate.path !== item.path);
  const choices = search.trim()
    ? searchResults.flatMap((path) => {
        const candidate = itemsByPath[path];
        return candidate?.type === "todo" && candidate.path !== item.path ? [candidate] : [];
      })
    : cachedTodos;
  const chosen = Object.values(itemsByPath).find(
    (candidate) => candidate.type === "todo" && candidate.frontmatter.id === blockerId,
  );
  const currentBlocker = chosen
    ? { title: chosen.title ?? chosen.name, path: chosen.path }
    : blockerId === todoBlockedBy(item) ? todoBlocker(item, itemsByPath) : null;

  useLayoutEffect(() => {
    if (choosing) chooserInput.current?.focus();
  }, [choosing]);

  const save = async () => {
    const id = typeof item.frontmatter.id === "string" ? item.frontmatter.id : null;
    if (blockerId && blockerId === id) {
      setError("A todo cannot block itself.");
      return;
    }
    setSaving(true);
    const target = await revalidate();
    if (!target) {
      setSaving(false);
      setError(store.getState().error ?? `/${item.path} is no longer the same item.`);
      return;
    }
    const saved = await store.getState().setTodoBlocked(target.path, reason, blockerId);
    setSaving(false);
    if (saved) onClose();
    else setError(store.getState().error ?? "Could not save the blocked field.");
  };

  if (choosing) {
    return (
      <BottomSheet title="Choose blocker" onClose={onClose}>
        <button type="button" className="field-button" onClick={() => setChoosing(false)}>Back to blocked field</button>
        <label className="field">
          <span>Search todos</span>
          <input
            ref={chooserInput}
            type="search"
            value={search}
            onChange={(event) => {
              setSearch(event.target.value);
              void store.getState().search(event.target.value);
            }}
          />
        </label>
        <div className="sheet-actions">
          <button type="button" className="sheet-action" onClick={() => { setBlockerId(null); setChoosing(false); }}>
            No blocker
          </button>
          {choices.map((candidate) => {
            const id = typeof candidate.frontmatter.id === "string" ? candidate.frontmatter.id : null;
            return id ? (
              <button
                key={candidate.path}
                type="button"
                className="sheet-action"
                onClick={() => { setBlockerId(id); setChoosing(false); }}
              >
                {candidate.title ?? candidate.name} · /{candidate.path}
              </button>
            ) : null;
          })}
          {search.trim() && searchLoading ? <p>Searching todos…</p> : null}
          {!searchLoading && choices.length === 0 ? <p>No matching todos.</p> : null}
        </div>
      </BottomSheet>
    );
  }

  return (
    <BottomSheet title="Blocked" onClose={onClose}>
      <label className="field">
        <span>Reason</span>
        <textarea rows={3} value={reason} onChange={(event) => { setReason(event.target.value); setError(null); }} />
      </label>
      <div className="field">
        <span>Blocker</span>
        <button type="button" className="field-button" onClick={() => { keepKeyboardOpen(); setChoosing(true); }}>
          {currentBlocker ? `${currentBlocker.title} · /${currentBlocker.path}` : blockerId ? "Unavailable blocker" : "Choose a todo"}
        </button>
      </div>
      {blockerId && !currentBlocker ? (
        <button type="button" onClick={() => setBlockerId(null)}>Clear unavailable blocker</button>
      ) : null}
      {error ? <p className="field-error" role="alert">{error}</p> : null}
      <div className="sheet-buttons">
        {reason || blockerId ? (
          <button
            type="button"
            className="secondary"
            disabled={saving}
            onClick={async () => {
              setSaving(true);
              const target = await revalidate();
              if (!target) {
                setSaving(false);
                setError(store.getState().error ?? `/${item.path} is no longer the same item.`);
                return;
              }
              const saved = await store.getState().setTodoBlocked(target.path, "", null);
              setSaving(false);
              if (saved) onClose();
              else setError(store.getState().error ?? "Could not unblock this todo.");
            }}
          >
            Unblock
          </button>
        ) : null}
        <button type="button" className="primary" data-dialog-save aria-keyshortcuts="Meta+Enter Control+Enter" disabled={saving} onClick={() => void save()}>
          Save
        </button>
      </div>
    </BottomSheet>
  );
}

/** Desktop blocker chooser: picking a todo applies at once, and "No blocker" removes the current one. */
export function BlockerChooser({
  item,
  blockerId,
  onChoose,
  onClose,
}: {
  item: OriItem;
  blockerId: string | null;
  onChoose(id: string | null): void;
  onClose(): void;
}) {
  const itemsByPath = useOriStore((state) => state.itemsByPath);
  const workspaceRoot = useOriStore((state) => state.config?.workspaceRoot);
  const [query, setQuery] = useState("");
  const found = useItemSearch(query);
  const choices = (query.trim() ? found : Object.values(itemsByPath)).filter(
    (candidate) => candidate.type === "todo" && candidate.path !== item.path && typeof candidate.frontmatter.id === "string",
  );
  return (
    <SearchPanel label="Choose blocker" caption="Choose the todo this one waits on." placeholder="Search todos" query={query} onQuery={setQuery} onClose={onClose}>
      {blockerId && !query.trim() ? (
        <button type="button" className="result" onClick={() => onChoose(null)}>
          <Icon name="close" size={16} />
          <span className="result-title">No blocker</span>
        </button>
      ) : null}
      {choices.map((candidate) => (
        <button key={candidate.path} type="button" className="result" onClick={() => onChoose(candidate.frontmatter.id as string)}>
          <ItemShape item={candidate} />
          <span className="result-title">{itemLabel(candidate, workspaceRoot)}</span>
          <span className="result-path">/{candidate.path}</span>
        </button>
      ))}
      {query.trim() && choices.length === 0 ? <p className="search-panel-empty">No matching todos</p> : null}
    </SearchPanel>
  );
}

function AgentChooserSheet({
  item,
  kind,
  onClose,
  onFeedback,
}: {
  item: OriItem;
  kind: "assign" | "link" | "start";
  onClose(): void;
  onFeedback(message: string): void;
}) {
  const serverIds = useOriStore((state) => state.config?.opencodeServers);
  const revalidate = useCapturedTodoField(item, kind === "link" ? "session-link" : "assignee");
  const [query, setQuery] = useState("");
  const [sessions, setSessions] = useState<OriOpenCodeSessionSummary[]>([]);
  const [agents, setAgents] = useState<Array<{ serverId: string; agent: string }>>([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    setLoading(true);
    if (kind !== "start") {
      if (!serverIds?.length) {
        setSessions([]);
        setLoading(false);
        return () => { active = false; };
      }
      const timer = window.setTimeout(() => {
        void store.getState().searchOpenCodeSessions(query).then((result) => {
          if (!active) return;
          setSessions(orderSessions(result));
          setLoading(false);
        });
      }, 120);
      return () => { active = false; window.clearTimeout(timer); };
    } else if (serverIds?.length) {
      void store.getState().listOpenCodeAgents().then((result) => {
        if (!active) return;
        setAgents(result);
        setLoading(false);
      });
    } else {
      setAgents([]);
      setLoading(false);
    }
    return () => { active = false; };
  }, [kind, query, serverIds]);

  const assign = async (uri: string) => {
    setBusy(true);
    const target = await revalidate();
    if (!target) {
      setBusy(false);
      setError(store.getState().error ?? `/${item.path} is no longer the same item.`);
      return;
    }
    const saved = await store.getState().assignTodo(target.path, uri);
    setBusy(false);
    if (saved) onClose();
    else setError(store.getState().error ?? "Could not assign this session.");
  };

  const link = async (session: OriOpenCodeSessionSummary) => {
    setBusy(true);
    const target = await revalidate();
    if (!target) {
      setBusy(false);
      setError(store.getState().error ?? `/${item.path} is no longer the same item.`);
      return;
    }
    const created = await store.getState().createItem({
      parentPath: target.path,
      title: `${session.sessionId}.uri`,
      name: `${session.sessionId}.uri`,
      type: "file",
      body: `${session.uri}\n`,
      position: "end",
    });
    setBusy(false);
    if (created) {
      onFeedback(`Linked ${session.title} in /${target.path}.`);
      onClose();
    } else {
      setError(store.getState().error ?? `Could not link ${session.title}.`);
    }
  };

  const start = async (serverId: string, agent: string) => {
    setBusy(true);
    const target = await revalidate();
    if (!target) {
      setBusy(false);
      setError(store.getState().error ?? `/${item.path} is no longer the same item.`);
      return;
    }
    const started = await store.getState().startTodoAgent({ path: target.path, serverId, agent });
    setBusy(false);
    if (started) {
      onFeedback(store.getState().status);
      onClose();
    } else {
      setError(store.getState().error ?? `Could not start ${agent} on ${serverId}.`);
    }
  };

  const title = kind === "assign" ? "Assign agent" : kind === "link" ? "Link agent session" : "Start agent";
  const needle = query.trim().toLowerCase();
  const shownAgents = agents.filter(({ serverId, agent }) => `${agent} ${serverId}`.toLowerCase().includes(needle));
  const common = commonDirectory(sessions);

  return (
    <SearchPanel
      label={title}
      caption={title}
      placeholder={kind === "start" ? "Filter agents" : "Search sessions"}
      query={query}
      onQuery={setQuery}
      onClose={onClose}
    >
      {error ? <p className="field-error" role="alert">{error}</p> : null}
      {loading ? <p className="search-panel-empty">{kind === "start" ? "Loading agents…" : "Searching sessions…"}</p> : null}
      {!loading && kind !== "start" && !serverIds?.length ? <p className="search-panel-empty">No agent servers are configured.</p> : null}
      {!loading && kind !== "start" && !!serverIds?.length && sessions.length === 0 ? <p className="search-panel-empty">No sessions found. Unavailable servers are omitted.</p> : null}
      {!loading && kind === "start" && !serverIds?.length ? <p className="search-panel-empty">No agent servers are configured. Start agent is unavailable.</p> : null}
      {!loading && kind === "start" && !!serverIds?.length && shownAgents.length === 0 ? <p className="search-panel-empty">{agents.length ? "No matching agents." : "No configured server returned any agents."}</p> : null}
      {kind !== "start" ? sessions.map((session) => (
        <SessionResult
          key={session.uri}
          session={session}
          common={common}
          disabled={busy}
          onChoose={() => void (kind === "assign" ? assign(session.uri) : link(session))}
        />
      )) : shownAgents.map(({ serverId, agent }) => (
        <button key={`${serverId}:${agent}`} type="button" className="result" disabled={busy} onClick={() => void start(serverId, agent)}>
          <span className="result-title">{agent}</span>
          <span className="result-path">{serverId}</span>
        </button>
      ))}
      {busy ? <p className="search-panel-empty" role="status">{kind === "start" ? "Starting session…" : kind === "assign" ? "Assigning session…" : "Creating session link…"}</p> : null}
    </SearchPanel>
  );
}

/** The Assignee sheet's session commands (AGT-06). */
const SESSION_COMMANDS: ActionId[] = ["opencode.open-tui", "opencode.open-web", "opencode.copy-title", "opencode.copy-id", "opencode.copy-url", "todo.copy-agent-title"];

function AssigneeSheet({ item, onClose }: { item: OriItem; onClose(): void }) {
  useCapturedTodoField(item, "assignee");
  const [capturedAssignee] = useState(() => item.assignee ?? null);
  const assignee = item.assignee?.uri === capturedAssignee?.uri ? item.assignee : capturedAssignee;
  if (!assignee) return null;
  const session = assignee.session;
  const target = isSessionTarget(assignee.target) ? assignee.target : null;
  const displayTitle = assigneeDisplayLabel(assignee);
  const commands = sheetActions(SESSION_COMMANDS, [pageRow(item)]);

  return (
    <BottomSheet title="Assignee" onClose={onClose}>
      <p><strong>{displayTitle}</strong></p>
      <p>{session ? `${availabilityName(session.availability)} · ${sessionStateName(session.state)}` : target ? "Session details are unavailable." : "No live session details for this assignee."}</p>
      {session?.activity ? <p>{session.activity}</p> : null}
      {session?.directory ? <p>Working directory: {session.directory}</p> : null}
      {target ? null : <p>Session commands are unavailable for this assignee.</p>}
      <div className="sheet-actions">
        {commands.map((action) => <button key={action.id} type="button" className="sheet-action" onClick={() => void action.run({ surface: "web.field-menu", submenu: "Assignee" })}>{action.label}</button>)}
      </div>
    </BottomSheet>
  );
}

function availabilityName(value: string | null | undefined): string {
  if (value === "available") return "Available";
  if (value === "missing") return "Session missing";
  return "Unavailable";
}

function sessionStateName(value: string): string {
  if (value === "permission") return "Needs permission";
  if (value === "question") return "Has a question";
  if (value === "replied") return "Replied";
  if (value === "blocked") return "Blocked";
  return value.charAt(0).toUpperCase() + value.slice(1);
}
