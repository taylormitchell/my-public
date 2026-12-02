import { useOriStore } from "../../../client/store";
import { displayTitle } from "../../../client/types";
import { aboutLabel, aboutTarget, commentAuthorLabel, commentDirectoryPath, commentFields, commentTimeLabel, isAgentAuthor, isCommentPath } from "../../../client/comments";
import { store } from "../../lib/api";
import { runRowAction } from "../../lib/actions";
import type { CommentSectionRow, ItemRow } from "../../../client/rows";
import { useSheet } from "../../lib/sheet";
import { Icon } from "../ui/Icon";
import { RowGutter } from "../entries/RowGutter";
import { indentStyle } from "../entries/list";

/**
 * A comment as a row (COM-05): its title, its tag and about chips, a dim line
 * with its author and time, and `›`. A link or symlink to a comment shows the
 * same row with a link marker (COM-13).
 */
export function CommentRowView({ row }: { row: ItemRow }) {
  const item = row.item;
  const link = item.type !== "comment";
  const commentPath = link ? item.link?.target?.kind === "ori-heading" ? item.link.target.entryPath : item.path : item.path;
  const fields = commentFields(item);
  const directoryPath = isCommentPath(commentPath) ? commentDirectoryPath(commentPath) : "";
  const child = useOriStore((state) => fields.about ? aboutTarget(directoryPath, fields.about, state.itemsByPath) : null);
  const title = displayTitle(item);
  const marked = link || row.symlink;
  return (
    <div className="row item type-comment comment-row" data-row-key={row.key} style={indentStyle(row.depth)} onClick={(event) => {
      if (event.target instanceof Element && event.target.closest("button, a, input, [role=link], [data-no-select]")) return;
      void runRowAction("item.open", [row]);
    }}>
      <RowGutter row={row} />
      <span className="glyph type-icon comment-glyph" aria-hidden="true"><Icon name={marked ? "link" : "comment"} size={17} /></span>
      <button type="button" className="item-main comment-main" onClick={() => void runRowAction("item.open", [row])}>
        <span className="item-title">{title}</span>
        {fields.tag || fields.about ? (
          <span className="item-meta comment-chips">
            {fields.tag ? <span className="chip">{fields.tag}</span> : null}
            {fields.about ? <span className="chip">↳ {aboutLabel(fields.about, child)}</span> : null}
          </span>
        ) : null}
        {link ? null : (
          <span className="comment-byline">
            {[
              fields.author ? <span key="author" className={isAgentAuthor(fields.author) ? "agent-author" : undefined} title={fields.author}>{commentAuthorLabel(fields.author, fields.authorTitle)}</span> : null,
              fields.createdAt ? commentTimeLabel(fields.createdAt) : null,
              row.resultParent !== undefined ? `in ${row.resultParent}` : null,
            ].filter((part) => part !== null).flatMap((part, index) => index === 0 ? [part] : [" · ", part])}
          </span>
        )}
      </button>
      <span className="comment-open" aria-hidden="true">›</span>
    </div>
  );
}

/** The Comments section's heading, its Add a comment row, and Show N older (COM-04). */
export function CommentSectionRowView({ row }: { row: CommentSectionRow }) {
  switch (row.kind) {
    case "comments-heading":
      return (
        <button
          type="button"
          className="row comments-heading"
          data-row-key={row.key}
          style={indentStyle(row.depth)}
          aria-expanded={!row.collapsed}
          onClick={() => store.getState().toggleComments(row.directoryPath)}
        >
          <span className="glyph comments-heading-glyph" aria-hidden="true"><Icon name="comment" size={15} /></span>
          <span className="comments-heading-label" data-component="comments" data-action="toggle" role="heading" aria-level={2}>Comments</span>
          {row.collapsed ? <span className="comments-count">{row.count}</span> : null}
          <span className={`comments-fold${row.collapsed ? "" : " open"}`} aria-hidden="true"><Icon name="chevron" size={13} /></span>
        </button>
      );
    case "comment-add":
      return (
        <button
          type="button"
          className="row comment-add-row"
          data-row-key={row.key}
          style={indentStyle(row.depth)}
          onClick={(event) => useSheet.getState().open({ kind: "comment", path: row.directoryPath, anchor: event.currentTarget })}
        >
          <span className="glyph" aria-hidden="true"><Icon name="plus" size={17} /></span>
          Add a comment
        </button>
      );
    case "comments-older":
      return (
        <button
          type="button"
          className="row filtered-row comments-older-row"
          data-row-key={row.key}
          style={indentStyle(row.depth)}
          onClick={() => void store.getState().loadComments(row.directoryPath, Number.MAX_SAFE_INTEGER)}
        >
          <span className="glyph" />
          Show {row.count} older
        </button>
      );
  }
}
