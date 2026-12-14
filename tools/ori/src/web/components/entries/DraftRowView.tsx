import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import type { OriOpenCodeSessionSummary } from "../../../client/types";
import type { DraftRow } from "../../../client/rows";
import type { Node } from "../../../client/screen-types";
import type { TodoDisplayState } from "../../../client/todo-state";
import { awaitPendingCreates, useCompose } from "../../lib/compose";
import { slashOptions, slashQuery, type Draft, type DraftType, type SlashOption } from "../../../client/drafts";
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
import { KeptRowEnd, stamp } from "./ScreenRow";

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

/**
 * A creation draft's row, drawn from its node as the row it becomes (ORI-215): its glyph or leading disclosure,
 * its label and a heading's fold, with the editor in the label's place while it is open, and Retry when its
 * create failed. Its entry's row is drawn under the draft's id, so the two are one row on screen (ORI-217).
 */
export function DraftRowView({ row, node }: { row: DraftRow; node: Node }) {
  const recovery = useCompose((state) => state.recovery);
  const draft = useCompose((state) => (row.state === "editing" && state.draft?.id === row.key ? state.draft : null));
  const desktop = useDesktop();
  const parts = node.children ?? [];
  const labelAt = parts.findIndex((part) => part.component === "label");
  const before = parts.filter((part, index) => index < labelAt && (part.component === "glyph" || part.component === "disclosure")).map((part, index) => <DraftPart key={index} node={part} />);
  if (draft && recovery) return <div className="row draft recover" data-row-key={row.key} style={indentStyle(row.depth)} role="status">Unsaved draft: {draft.text}<button type="button" onClick={() => useCompose.getState().recoverDraft()}>Recover draft</button></div>;
  if (draft?.type === "symlink") return <SymlinkReplacementChooser draft={draft} />;
  if (draft?.type === "session-link") return <SessionLinkReplacementChooser draft={draft} />;
  const label = parts[labelAt];
  const failure = parts.find((part) => part.part === "failure");
  const text = node.variants?.type === "text" || node.variants?.type === "heading";
  const level = draft ? undefined : label?.level;
  const todo = node.variants?.type === "todo";
  const className = `row draft ${text ? `text-item${level === undefined ? "" : ` heading h${Math.min(level, 3)}`}` : `item type-${node.variants?.type}`}`;
  const folds = parts.filter((part) => part.component === "fold").map((part, index) => <span key={index} className="glyph disclosure trailing-disclosure open" {...stamp(part)}><Icon name="chevron" size={16} /></span>);
  if (draft) return <DraftEditor draft={draft} className={className} node={node} label={label} before={before} after={folds} line={desktop && !text} />;
  return (
    <div className={className} data-row-key={row.key} {...stamp(node)} style={indentStyle(row.depth)}>
      {before}
      {text ? (
        <>
          {level === undefined ? null : <span className="glyph heading-marker" aria-hidden="true">{"#".repeat(level)}</span>}
          <div className="text-item-text" {...(label ? stamp(label) : {})}>
            {label?.text ? <InlineText text={label.text} rawStart={level === undefined ? 0 : row.text.indexOf(label.text)} /> : <span role="img" aria-label="Blank text item">{" "}</span>}
          </div>
        </>
      ) : (
        <div className={desktop ? "item-main item-line desktop-main" : todo ? "item-main item-line todo-main" : "item-main item-line"}>
          <span className={`item-title${todo ? " todo-title" : desktop ? " row-title" : ""}`} {...(label ? stamp(label) : {})}>{label?.text}</span>
          {desktop ? <KeptRowEnd /> : null}
        </div>
      )}
      {folds}
      {failure ? (
        <>
          {failure.label ? <span role="status">{failure.label}</span> : null}
          <button type="button" data-no-gesture data-no-select onClick={() => useCompose.getState().retryPending(row.key)}>Retry</button>
        </>
      ) : null}
    </div>
  );
}

/** A draft's glyph or leading disclosure, as the row it becomes draws it, with no press until it exists. */
function DraftPart({ node }: { node: Node }) {
  const type = node.variants?.type;
  if (node.component === "disclosure") return <span className="glyph disclosure" {...stamp(node)}><Icon name="chevron" size={16} /></span>;
  if (type === "todo") return <span className={`glyph todo-box state-${node.variants?.state ?? "ready"}`} {...stamp(node)}><TodoStateShape state={(node.variants?.state ?? "ready") as TodoDisplayState} /></span>;
  return <span className="glyph type-icon" {...stamp(node)} aria-hidden="true"><Icon name={type === "folder" || type === "query" ? "folder" : type === "link" || type === "symlink" ? "link" : "file"} size={17} /></span>;
}

/** The open draft's field in its label's place; `line` puts it in a desktop item's line, beside the row end it will have. */
function DraftEditor({ draft, className, node, label, before, after, line }: { draft: Draft; className: string; node: Node; label?: Node; before: ReactNode; after: ReactNode; line: boolean }) {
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
    if (compose.draft?.id === draft.id) compose.exitDraft();
    return awaitPendingCreates();
  }), [draft.id]);

  const input = (
    <>
      <textarea
        ref={field}
        className="text-item-field"
        {...(label ? stamp(label) : {})}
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
            compose.exitDraft();
          }
        }}
        onBlur={() => {
          if (useCompose.getState().draft?.id === draft.id) {
            useCompose.getState().exitDraft();
          }
        }}
      />
      {draft.type === "text" || draft.type === "todo" ? links.element : null}
    </>
  );

  return (
    <>
      <div className={className} data-row-key={draft.id} {...stamp(node)} style={indentStyle(draft.depth)}>
        {before}
        {line ? <div className="item-main item-line desktop-main">{input}<KeptRowEnd /></div> : input}
        {after}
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
