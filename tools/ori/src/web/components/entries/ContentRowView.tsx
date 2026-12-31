import { useEffect, useLayoutEffect, useRef, type MouseEvent } from "react";
import { useOriStore } from "../../../client/store";
import { displayTitle, parentItemPath } from "../../../client/types";
import { store } from "../../lib/api";
import { useCompose } from "../../lib/compose";
import { registerEditorLeaveGuard } from "../../lib/editor-recovery";
import { editFile, editorText, followFile, leaveFile, saveFile, useFileDrafts } from "../../lib/file-drafts";
import { keepKeyboardOpen } from "../../lib/keyboard";
import type { Node } from "../../../client/screen-types";
import { contentEditKey, type ItemRow } from "../../../client/rows";
import { renderMarkdown } from "../../lib/markdown";
import { remoteFilePath } from "../../../shared/remote-file";
import { DraftNotice } from "../page/DraftNotice";
import { followMarkdownLink } from "../page/FileContents";
import { DraftText } from "../ui/DraftText";
import { indentStyle } from "./list";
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
  const draft = useFileDrafts((drafts) => drafts[item.path]);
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
  if (editing) return <ContentEditor row={row} stored={{ body: content.body, hash: content.contentHash }} caret={editing.caret} />;
  // What was typed shows while it is being saved.
  const text = draft?.text ?? editorText(content.body);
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

/** Raw source in place, saved as the file page's editor saves it (EDT-10). */
function ContentEditor({ row, stored, caret }: { row: ItemRow; stored: { body: string; hash: string }; caret: number }) {
  const path = row.item.path;
  const editKey = contentEditKey(row.key);
  const draft = useFileDrafts((drafts) => drafts[path]);
  const opened = useRef(stored);

  useLayoutEffect(() => editFile(path, opened.current), [path]);
  useEffect(() => followFile(path, stored), [path, stored.hash]);
  useEffect(() => {
    const owner = `content-editor:${row.key}`;
    store.getState().protectInteraction(owner, [row.key]);
    return () => store.getState().releaseInteraction(owner);
  }, [row.key]);

  const finish = () => {
    if (useCompose.getState().editing?.key === editKey) useCompose.getState().stopEditing(editKey);
  };
  useEffect(() => registerEditorLeaveGuard(editKey, async () => { finish(); return leaveFile(path); }), [editKey, path]);

  return (
    <div className="row content-row editing" data-row-key={row.key} style={indentStyle(row.depth)}>
      {draft ? <DraftText
        path={path}
        draft={draft}
        caret={caret}
        className="content-field"
        aria-label={`Edit ${displayTitle(row.item)}`}
        rows={1}
        onKeyDown={(event) => {
          if (event.key === "Escape") {
            event.preventDefault();
            event.stopPropagation();
            finish();
          }
          if ((event.metaKey || event.ctrlKey) && event.key === "s") {
            event.preventDefault();
            void saveFile(path);
          }
        }}
        onBlur={finish}
      /> : null}
      <DraftNotice path={path} draft={draft} />
    </div>
  );
}
