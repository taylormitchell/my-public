import { useEffect, useLayoutEffect, useRef, useState } from "react";
import type { OriOpenCodeSessionSummary } from "../../../client/types";
import { awaitPendingCreates, protectDraftAnchor, useCompose } from "../../lib/compose";
import { slashOptions, slashQuery, type Draft, type DraftRow, type DraftType, type PendingDraft, type SlashOption } from "../../../client/drafts";
import { useOriStore } from "../../../client/store";
import { pageGroup } from "../../../client/view";
import { parseDirectoryText } from "../../../shared/directory";
import { isFlatLayout } from "../../../shared/layout";
import { useDesktop } from "../../lib/desktop";
import { registerEditorLeaveGuard } from "../../lib/editor-recovery";
import { store } from "../../lib/api";
import { itemLabel } from "../../lib/item";
import { draftShift } from "../../lib/row-actions";
import { keepKeyboardOpen } from "../../lib/keyboard";
import { targetPath, useLinkCandidates } from "../sheets/PlaceItemSheet";
import { Icon } from "../ui/Icon";
import { ItemShape } from "../ui/ItemShape";
import { TodoStateShape } from "../ui/TodoStateShape";
import { SearchPanel } from "../ui/SearchPanel";
import { commonDirectory, SessionResult } from "../ui/SessionResult";
import { autosize, editPreviousRow, indentStyle, useListRows } from "./list";
import { InlineText } from "./InlineText";
import { SlashMenu } from "./SlashMenu";
import { useInlineLinkPicker } from "./InlineLinkPicker";

const PLACEHOLDERS: Record<DraftType, string> = {
  text: "Type '/' for commands",
  todo: "Todo",
  folder: "Folder name",
  file: "File name",
  md: "Note name",
  query: "Query name",
  symlink: "Choose an existing item",
  "session-link": "Choose an agent session",
};

export function DraftRowView({ row }: { row: DraftRow }) {
  const recovery = useCompose((state) => state.recovery);
  useEffect(() => { protectDraftAnchor(row.draft); }, [row.draft.id]);
  if (row.pending) return <PendingRowView draft={row.draft} depth={row.depth} />;
  if (recovery) return <div className="row draft recover" data-row-key={row.draft.id} style={indentStyle(row.depth)} role="status">Unsaved draft: {row.draft.text}<button type="button" onClick={() => useCompose.getState().recoverDraft()}>Recover draft</button></div>;
  return <DraftEditor draft={row.draft} />;
}

/** A submitted creation looks like the row its entry will be, so the swap for that row changes nothing on screen (EDT-09). */
function PendingRowView({ draft, depth }: { draft: PendingDraft; depth: number }) {
  const desktop = useDesktop();
  const flat = useOriStore((state) => isFlatLayout(state.layout));
  const grouped = useOriStore((state) => pageGroup(state, draft.anchor.directoryPath) !== null);
  const failure = draft.status === "failed" ? (
    <>
      {draft.error ? <span role="status">{draft.error}</span> : null}
      <button type="button" onClick={() => useCompose.getState().retryPending(draft.id)}>Retry</button>
    </>
  ) : null;
  if (draft.type === "text") {
    const presentation = parseDirectoryText(draft.text);
    const heading = presentation.kind === "heading" ? ` heading h${Math.min(presentation.level, 3)}` : "";
    return (
      <div data-component="draft" className={`row draft pending text-item${heading}`} data-row-key={draft.id} style={indentStyle(depth)}>
        {presentation.kind === "heading" ? <span className="glyph heading-marker" aria-hidden="true">{"#".repeat(presentation.level)}</span> : null}
        <div className="text-item-text">
          {presentation.text ? <InlineText text={presentation.text} rawStart={presentation.kind === "heading" ? draft.text.indexOf(presentation.text) : 0} /> : <span role="img" aria-label="Blank text item">{" "}</span>}
        </div>
        {presentation.kind === "heading" && !flat && !grouped ? <span className="glyph disclosure trailing-disclosure open"><Icon name="chevron" size={16} /></span> : null}
        {failure}
      </div>
    );
  }
  const todo = draft.type === "todo";
  const name = draft.type === "md" && !/\.md$/i.test(draft.text) ? `${draft.text}.md` : draft.text;
  const title = <span className={`item-title${todo ? " todo-title" : desktop ? " row-title" : ""}`}>{name}</span>;
  return (
    <div data-component="draft" className={`row draft pending item type-${draft.type === "session-link" ? "link" : draft.type === "query" ? "folder" : draft.type}${desktop ? " editable" : ""}`} data-row-key={draft.id} style={indentStyle(depth)}>
      <DraftGlyph type={draft.type} />
      {desktop ? <div className="item-main desktop-main">{title}</div> : todo ? <div className="item-main todo-main">{title}</div> : <div className="item-main">{title}</div>}
      {failure}
    </div>
  );
}

function DraftGlyph({ type }: { type: DraftType }) {
  const desktop = useDesktop();
  const flat = useOriStore((state) => isFlatLayout(state.layout));
  if (type === "todo") return <span className="glyph todo-box state-ready"><TodoStateShape state="ready" /></span>;
  if (type === "text") return null;
  if (!desktop && !flat && type !== "symlink") return <span className="glyph disclosure"><Icon name="chevron" size={16} /></span>;
  const icon = type === "folder" || type === "query" ? "folder" : type === "file" || type === "md" ? "file" : "link";
  return <span className="glyph type-icon"><Icon name={icon} size={17} /></span>;
}

function DraftEditor({ draft }: { draft: Draft }) {
  const caret = useCompose((state) => (state.editing?.key === draft.id ? state.editing.caret : null));
  const field = useRef<HTMLTextAreaElement>(null);
  const listRows = useListRows();
  const [slashClosed, setSlashClosed] = useState(false);
  const [slashIndex, setSlashIndex] = useState(0);
  const [textCaret, setTextCaret] = useState(draft.text.length);
  const slash = !slashClosed && draft.type === "text" ? slashQuery(draft.text, textCaret) : null;
  const slashActive = slash !== null;
  const options = slashActive ? slashOptions(slash) : [];
  const activeOption = Math.min(slashIndex, options.length - 1);

  useLayoutEffect(() => {
    const element = field.current;
    if (!element || caret === null) return;
    element.focus();
    element.setSelectionRange(caret, caret);
  }, [caret, draft.type]);

  useLayoutEffect(() => {
    if (field.current) autosize(field.current);
  }, [draft.text]);

  const links = useInlineLinkPicker({
    field,
    text: draft.text,
    place: (next, position) => {
      useCompose.getState().setDraftText(next);
      requestAnimationFrame(() => field.current?.setSelectionRange(position, position));
    },
  });

  const choose = (option: SlashOption) =>
    useCompose.getState().setDraftType(option.type, option.text);

  useEffect(() => registerEditorLeaveGuard(draft.id, async () => {
    const compose = useCompose.getState();
    if (compose.recovery) return false;
    if (compose.draft?.id === draft.id) compose.exitDraft("leave");
    return awaitPendingCreates();
  }), [draft.id]);

  if (draft.type === "symlink") return <SymlinkReplacementChooser draft={draft} />;
  if (draft.type === "session-link") return <SessionLinkReplacementChooser draft={draft} />;

  return (
    <>
      <div className={`row draft type-${draft.type}`} data-row-key={draft.id} style={indentStyle(draft.depth)}>
        <DraftGlyph type={draft.type} />
        <textarea
          ref={field}
          className="text-item-field"
          value={draft.text}
          rows={1}
          placeholder={PLACEHOLDERS[draft.type]}
          enterKeyHint={draft.type === "text" ? "enter" : "next"}
          onSelect={(event) => { links.onSelect(event.currentTarget); setTextCaret(event.currentTarget.selectionStart); }}
          onChange={(event) => {
            links.onChange(event.target);
            setTextCaret(event.target.selectionStart);
            if (!event.target.value.trim()) setSlashClosed(false);
            setSlashIndex(0);
            useCompose.getState().setDraftText(event.target.value);
          }}
          onPaste={(event) => {
            const text = event.clipboardData.getData("text/plain");
            if ((draft.type === "text" || (draft.type === "todo" && !draft.prefix)) && draft.text === "" && /[\r\n]/.test(text)) {
              event.preventDefault();
              useCompose.getState().pasteDraft(text);
            }
          }}
          onKeyDown={(event) => {
            if (event.nativeEvent.isComposing) return;
            if ((draft.type === "text" || draft.type === "todo") && links.onKeyDown(event)) return;
            const compose = useCompose.getState();
            if (event.key === "Tab" && !event.metaKey && !event.ctrlKey && !event.altKey) {
              event.preventDefault();
              const shift = draftShift(listRows(), draft.id, event.shiftKey ? "outdent" : "indent");
              if (shift) compose.moveDraft(shift.placement, shift.depth);
              return;
            }
            if (options.length > 0 && (event.key === "ArrowDown" || event.key === "ArrowUp")) {
              event.preventDefault();
              setSlashIndex((activeOption + (event.key === "ArrowDown" ? 1 : -1) + options.length) % options.length);
            } else if (event.key === "Enter" && !event.shiftKey) {
              event.preventDefault();
              if (options[activeOption]) {
                choose(options[activeOption]);
                return;
              }
              // The editor stays when Enter keeps the draft open, so only a submit hands focus on.
              if (compose.enterDraft(event.currentTarget.selectionStart)) keepKeyboardOpen();
            } else if (event.key === "Backspace" && draft.text === "") {
              event.preventDefault();
              const rowsBefore = listRows();
              if (compose.backspaceDraft()) editPreviousRow(rowsBefore, draft.id);
             } else if (event.key === "Escape") {
               event.preventDefault();
               if (slashActive) { setSlashClosed(true); return; }
               compose.exitDraft("escape");
            }
          }}
          onBlur={() => {
            if (useCompose.getState().draft?.id === draft.id) {
              useCompose.getState().exitDraft("leave");
            }
          }}
        />
        {draft.type === "text" || draft.type === "todo" ? links.element : null}
      </div>
      <SlashMenu options={options} active={activeOption} depth={draft.depth} choose={choose} />
    </>
  );
}

function SymlinkReplacementChooser({ draft }: { draft: Draft }) {
  const close = () => useCompose.getState().cancelLinkChoice();
  const [query, setQuery] = useState("");
  const items = useLinkCandidates(query, { root: true });
  const choose = (item: (typeof items)[number]) => {
    const path = targetPath(item);
    if (path === null) return;
    useCompose.getState().chooseReplacementTarget({ type: "symlink", targetPath: path }, itemLabel(item, store.getState().config?.workspaceRoot));
  };

  return (
    <SearchPanel
      label="Link to item"
      caption={draft.replacesTextItem
        ? `Replace the blank text item with a link in /${draft.anchor.directoryPath}.`
        : `Place a link in /${draft.anchor.directoryPath}.`}
      placeholder="Search items"
      query={query}
      onQuery={setQuery}
      onClose={close}
    >
      {items.map((item) => (
        <button key={item.path} type="button" className="result" onClick={() => choose(item)}>
          <ItemShape item={item} />
          <span className="result-title">{itemLabel(item, store.getState().config?.workspaceRoot)}</span>
          <span className="result-path">/{item.path}</span>
        </button>
      ))}
      {query && items.length === 0 ? <p className="search-panel-empty">No matching items</p> : null}
    </SearchPanel>
  );
}

function SessionLinkReplacementChooser({ draft }: { draft: Draft }) {
  const [query, setQuery] = useState("");
  const [sessions, setSessions] = useState<OriOpenCodeSessionSummary[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let active = true;
    setLoading(true);
    const timer = window.setTimeout(() => {
      void store.getState().searchOpenCodeSessions(query).then((results) => {
        if (!active) return;
        setSessions(results);
        setLoading(false);
      });
    }, 120);
    return () => { active = false; window.clearTimeout(timer); };
  }, [query]);

  const common = commonDirectory(sessions);
  const close = () => useCompose.getState().cancelLinkChoice();
  const choose = (session: OriOpenCodeSessionSummary) =>
    useCompose.getState().chooseReplacementTarget({ type: "session-link", title: session.title, sessionUri: session.uri }, session.title);

  return (
    <SearchPanel
      label="Link to session"
      caption={draft.replacesTextItem
        ? `Replace the blank text item with a session link in /${draft.anchor.directoryPath}.`
        : `Place a session link in /${draft.anchor.directoryPath}.`}
      placeholder="Search sessions"
      query={query}
      onQuery={setQuery}
      onClose={close}
    >
      {loading ? <p>Searching sessions…</p> : null}
      {!loading && sessions.length === 0 ? <p className="search-panel-empty">No sessions found</p> : null}
      {sessions.map((session) => (
        <SessionResult key={session.uri} session={session} common={common} onChoose={() => choose(session)} />
      ))}
    </SearchPanel>
  );
}
