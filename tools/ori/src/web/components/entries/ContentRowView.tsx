import { useEffect, useLayoutEffect, useRef, useState, type MouseEvent } from "react";
import { useOriStore } from "../../../client/store";
import { displayTitle, parentItemPath } from "../../../client/types";
import { store } from "../../lib/api";
import { useCompose } from "../../lib/compose";
import { clearRecovery, readRecovery, registerEditorLeaveGuard, writeRecovery } from "../../lib/editor-recovery";
import { keepKeyboardOpen } from "../../lib/keyboard";
import type { Node } from "../../../client/screen-types";
import { contentEditKey, type ItemRow } from "../../../client/rows";
import { renderMarkdown } from "../../lib/markdown";
import { remoteFilePath } from "../../../shared/remote-file";
import { followMarkdownLink, restoreLineEndings } from "../page/FileContents";
import { autosize, indentStyle } from "./list";
import { Parts, ScreenRow, stamp } from "./ScreenRow";
import { ItemImage } from "../ui/ItemImage";

/** Where a click on rendered text falls in its source, or the end when the words cannot be found there. */
function sourceOffset(text: string, event: MouseEvent): number {
  const range = document.caretRangeFromPoint?.(event.clientX, event.clientY);
  const node = range?.startContainer;
  if (!range || node?.nodeType !== Node.TEXT_NODE || !node.textContent) return text.length;
  const at = text.indexOf(node.textContent);
  return at < 0 ? text.length : at + range.startOffset;
}

/** An entry shown as its content in Document, from its node's content part: rendered Markdown or plain text that edits in place, or a picture. */
export function ContentRowView({ row, node }: { row: ItemRow; node: Node }) {
  const item = row.item;
  const state = node.children?.find((part) => part.part === "content")?.variants?.state;
  const renaming = useCompose((state) => state.editing?.key === row.key);
  const editing = useCompose((state) => state.editing?.key === contentEditKey(row.key) ? state.editing : null);
  const content = useOriStore((state) => state.contentByPath[item.path]);
  const listing = useOriStore((state) => state.directoriesByPath[parentItemPath(row.entryPath)]);
  const parts = (node.children ?? []).filter((part) => part.component === "gutter" || part.component === "open-control");

  useEffect(() => {
    if (state !== "image" && !editing) void store.getState().retryExpansion(item.path);
  }, [state, item.path, listing]);

  if (renaming) return <ScreenRow row={row} node={node} />;
  if (state === "image") {
    return (
      <div className="row content-row image-row" data-row-key={row.key} style={indentStyle(row.depth)}>
        <Parts nodes={parts.filter((part) => part.component === "gutter")} row={row} owner={node} />
        <ItemImage className="content-image" path={row.entryPath} remote={remoteFilePath(item.link?.uri ?? "")} sizes="(max-width: 760px) 100vw, 760px" alt={displayTitle(item)} draggable={false} />
        <Parts nodes={parts.filter((part) => part.component === "open-control")} row={row} owner={node} />
      </div>
    );
  }
  if (state === "loading" || !content || content.body === null || content.contentHash === null) return <div className="row loading-row content-row" data-row-key={row.key} style={indentStyle(row.depth)} role="status">Loading…</div>;
  const text = content.body.replace(/\r\n/g, "\n");
  if (editing) return <ContentEditor row={row} text={text} source={content.body} hash={content.contentHash} caret={editing.caret} />;
  const edit = (caret: number) => {
    keepKeyboardOpen();
    useCompose.getState().edit(contentEditKey(row.key), caret);
  };
  return (
    <div
      className="row content-row"
      data-row-key={row.key}
      {...stamp(node)}
      style={indentStyle(row.depth)}
      onClick={(event) => {
        if (followMarkdownLink(event, item.path)) return;
        if (event.target instanceof Element && event.target.closest("button, a, input")) return;
        edit(sourceOffset(text, event));
      }}
    >
      <Parts nodes={parts.filter((part) => part.component === "gutter")} row={row} owner={node} />
      {row.content === "markdown" && text.trim()
        ? <div className="md-view" dangerouslySetInnerHTML={{ __html: renderMarkdown(text, item.path) }} />
        : <div className="text-view">{text.trim() ? text : <span className="empty-label">Empty file</span>}</div>}
      <Parts nodes={parts.filter((part) => part.component === "open-control")} row={row} owner={node} />
    </div>
  );
}

/** Raw source in place. Like a text item's editor it commits on leaving, and a conflict keeps the text. */
function ContentEditor({ row, text, source, hash, caret }: { row: ItemRow; text: string; source: string; hash: string; caret: number }) {
  const path = row.item.path;
  const recovery = `file:${path}`;
  const editKey = contentEditKey(row.key);
  const [value, setValue] = useState(() => readRecovery(recovery)?.text ?? text);
  const [error, setError] = useState<string | null>(null);
  // PA-32: Exception: the web has no discard control for inline editors, creation drafts, or recovered text and shows saving only as dimmed text and disabled controls; document editors keep Discard. Why: DEC-51b. Reason: fewer controls in the web editor.
  const [saving, setSaving] = useState(false);
  const field = useRef<HTMLTextAreaElement>(null);
  const committed = useRef<Promise<boolean> | null>(null);

  useLayoutEffect(() => {
    const element = field.current;
    if (!element) return;
    autosize(element);
    element.focus({ preventScroll: true });
    element.setSelectionRange(caret, caret);
  }, [caret]);

  useLayoutEffect(() => {
    if (field.current) autosize(field.current);
  }, [value]);

  useEffect(() => {
    const owner = `content-editor:${row.key}`;
    store.getState().protectInteraction(owner, [row.key]);
    return () => store.getState().releaseInteraction(owner);
  }, [row.key]);

  const finish = (): Promise<boolean> => {
    if (committed.current) return committed.current;
    const pending = (async () => {
      if (value !== text) {
        setSaving(true);
        const outcome = await store.getState().saveText({ path, body: restoreLineEndings(source, value), expectedHash: hash, kind: row.content === "markdown" ? "content" : "file" });
        setSaving(false);
        if (!outcome.ok) {
          setError(outcome.message);
          field.current?.focus();
          return false;
        }
      }
      clearRecovery(recovery);
      useCompose.getState().stopEditing(editKey);
      return true;
    })();
    committed.current = pending;
    void pending.finally(() => { committed.current = null; });
    return pending;
  };

  useEffect(() => registerEditorLeaveGuard(editKey, () => useCompose.getState().editing?.key === editKey ? finish() : Promise.resolve(true)), [value, hash]);

  const reload = async () => {
    const latest = await store.getState().readTextVersion(path);
    if (!latest?.contentHash) return;
    setValue(latest.body?.replace(/\r\n/g, "\n") ?? "");
    clearRecovery(recovery);
    setError(null);
  };

  return (
    <div className="row content-row editing" data-row-key={row.key} style={indentStyle(row.depth)}>
      <textarea
        ref={field}
        className="content-field"
        value={value}
        aria-label={`Edit ${displayTitle(row.item)}`}
        disabled={saving}
        rows={1}
        onChange={(event) => {
          setValue(event.target.value);
          if (event.target.value === text) clearRecovery(recovery);
          else writeRecovery(recovery, { text: event.target.value, baseText: source, baseVersion: hash, context: path });
        }}
        onKeyDown={(event) => {
          if (event.key === "Escape") {
            event.preventDefault();
            event.stopPropagation();
            void finish();
          }
          if ((event.metaKey || event.ctrlKey) && event.key === "s") {
            event.preventDefault();
            void finish();
          }
        }}
        onBlur={(event) => {
          if (event.relatedTarget instanceof Node && event.currentTarget.parentElement?.contains(event.relatedTarget)) return;
          void finish();
        }}
      />
      {error ? <span role="alert">{error}<button type="button" onPointerDown={(event) => event.preventDefault()} onClick={() => void reload()}>Reload</button><button type="button" onPointerDown={(event) => event.preventDefault()} onClick={() => void navigator.clipboard.writeText(value)}>Copy my text</button></span> : null}
    </div>
  );
}
