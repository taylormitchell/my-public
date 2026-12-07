import { useEffect, useLayoutEffect, useRef, useState, type MouseEvent } from "react";
import { useOriStore } from "../../../client/store";
import { displayTitle, parentItemPath } from "../../../client/types";
import { store } from "../../lib/api";
import { useCompose } from "../../lib/compose";
import { useDesktop } from "../../lib/desktop";
import { clearRecovery, readRecovery, registerEditorLeaveGuard, writeRecovery } from "../../lib/editor-recovery";
import { canOpenRow } from "../../lib/item";
import { runRowAction } from "../../lib/actions";
import { keepKeyboardOpen } from "../../lib/keyboard";
import type { Node } from "../../../client/screen-types";
import { contentEditKey, type ItemRow } from "../../../client/rows";
import { variantPath, variantType } from "../../lib/components";
import { renderMarkdown } from "../../lib/markdown";
import { remoteFilePath } from "../../../shared/remote-file";
import { followMarkdownLink, restoreLineEndings } from "../page/FileContents";
import { autosize, indentStyle } from "./list";
import { ScreenRow } from "./ScreenRow";
import { RowGutter } from "./RowGutter";
import { Icon } from "../ui/Icon";
import { ItemImage } from "../ui/ItemImage";

/** Where a click on rendered text falls in its source, or the end when the words cannot be found there. */
function sourceOffset(text: string, event: MouseEvent): number {
  const range = document.caretRangeFromPoint?.(event.clientX, event.clientY);
  const node = range?.startContainer;
  if (!range || node?.nodeType !== Node.TEXT_NODE || !node.textContent) return text.length;
  const at = text.indexOf(node.textContent);
  return at < 0 ? text.length : at + range.startOffset;
}

function OpenControl({ row }: { row: ItemRow }) {
  const desktop = useDesktop();
  if (!desktop || !canOpenRow(row)) return null;
  return (
    <button
      type="button"
      className="open-pill"
      tabIndex={-1}
      aria-label={`Open ${displayTitle(row.item)}`}
      data-component="open-control"
      data-action="item.open"
      data-no-gesture
      data-no-select
      onClick={(event) => {
        event.stopPropagation();
        void runRowAction("item.open", [row]);
      }}
    ><Icon name="open" size={14} />Open</button>
  );
}

/** An entry shown as its content in Document: rendered Markdown or plain text that edits in place, or a picture. */
export function ContentRowView({ row, node }: { row: ItemRow; node: Node | undefined }) {
  const item = row.item;
  const renaming = useCompose((state) => state.editing?.key === row.key);
  const editing = useCompose((state) => state.editing?.key === contentEditKey(row.key) ? state.editing : null);
  const content = useOriStore((state) => state.contentByPath[item.path]);
  const listing = useOriStore((state) => state.directoriesByPath[parentItemPath(row.entryPath)]);
  const isImage = row.content === "image";

  useEffect(() => {
    if (!isImage && !editing) void store.getState().retryExpansion(item.path);
  }, [isImage, item.path, listing]);

  const asRow = node ? <ScreenRow row={row} node={node} /> : null;
  if (renaming) return asRow;
  if (isImage) {
    return (
      <div className="row content-row image-row" data-row-key={row.key} style={indentStyle(row.depth)}>
        <RowGutter row={row} />
        <ItemImage className="content-image" path={row.entryPath} remote={remoteFilePath(item.link?.uri ?? "")} sizes="(max-width: 760px) 100vw, 760px" alt={displayTitle(item)} draggable={false} />
        <OpenControl row={row} />
      </div>
    );
  }
  if (!content) return <div className="row loading-row content-row" data-row-key={row.key} style={indentStyle(row.depth)} role="status">Loading…</div>;
  if (content.body === null || content.truncated || content.contentHash === null) return asRow;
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
      data-component="item"
      data-variant={`type:${variantType(item.type)} placement:${row.resultParent === undefined ? "placed" : "result"} path:${variantPath(row.entryPath)}`}
      data-action="edit"
      style={indentStyle(row.depth)}
      onClick={(event) => {
        if (followMarkdownLink(event, item.path)) return;
        if (event.target instanceof Element && event.target.closest("button, a, input")) return;
        edit(sourceOffset(text, event));
      }}
    >
      <RowGutter row={row} />
      {row.content === "markdown" && text.trim()
        ? <div className="md-view" dangerouslySetInnerHTML={{ __html: renderMarkdown(text, item.path) }} />
        : <div className="text-view">{text.trim() ? text : <span className="empty-label">Empty file</span>}</div>}
      <OpenControl row={row} />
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
