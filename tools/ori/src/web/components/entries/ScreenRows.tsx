import { useEffect, useRef, type ReactNode } from "react";
import type { Node, Part } from "../../../client/screen-types";
import { aboutLabel, aboutTarget, commentAuthorLabel, commentDirectoryPath, commentFields, commentTimeLabel, isAgentAuthor, isCommentPath } from "../../../client/comments";
import { isFieldRow } from "../../../client/fields";
import type { ItemRow, Row } from "../../../client/rows";
import { useOriStore } from "../../../client/store";
import { displayTitle, isDirectoryItem } from "../../../client/types";
import { hasQuerySource } from "../../../shared/directory";
import { displayKind } from "../../../shared/item-display";
import { isTileLayout } from "../../../shared/layout";
import { remoteFilePath } from "../../../shared/remote-file";
import { store } from "../../lib/api";
import { useCompose } from "../../lib/compose";
import { openPath } from "../../lib/location";
import { pendingFileLine } from "../../lib/file-line";
import { tilePreview } from "../../lib/tile-preview";
import { DecisionBody } from "../decision/DecisionPage";
import { FieldRowView } from "../todos/FieldRows";
import { DrawerSeam } from "../ui/DrawerSeam";
import { Icon } from "../ui/Icon";
import { ItemImage } from "../ui/ItemImage";
import { RenameField } from "./RenameField";
import { Parts, ScreenRow, stamp } from "./ScreenRow";
import { draftInsertion } from "../../lib/row-actions";
import { ContentRowView } from "./ContentRowView";
import { DraftRowView } from "./DraftRowView";
import { canOpenRow } from "../../lib/item";
import { indentStyle } from "./list";
import { useAction } from "./useAction";

const NON_SURFACE = "button, a, input, [role=link], [data-no-select]";

const partOf = (node: Node, part: Part) => node.children?.find((child) => child.part === part);

/** What `node` and its row draw: a contents row or a Comments section row, from the screen tree alone. */
export function ScreenRowView({ row, node }: { row: Row; node: Node }) {
  const tile = useOriStore((state) => isTileLayout(state.layout));
  switch (node.component ?? node.part) {
    case "item":
      if (row.kind === "draft") return <DraftRowView row={row} node={node} />;
      if (row.kind === "text-item") return <ScreenRow row={row} node={node} />;
      if (row.kind !== "item") return null;
      if (partOf(node, "content")) return <ContentRowView row={row} node={node} />;
      return tile ? <TileRow row={row} node={node} /> : <ScreenRow row={row} node={node} />;
    case "group-heading":
      return <GroupHeading row={row} node={node} />;
    case "filtered-row":
      return <FilteredRow row={row} node={node} />;
    case "ghost-row":
      return <GhostRow row={row} node={node} />;
    case "preview":
      return row.kind === "preview" ? <PreviewRow row={row} node={node} /> : row.kind === "decision-preview" ? <DecisionPreviewRow row={row} node={node} /> : null;
    case "contents":
      return <ContentsState row={row} node={node} />;
    case "comments":
      return <CommentsRow row={row} node={node} />;
    case "comment-add":
      return <CommentAddRow row={row} node={node} />;
    case "comment":
      return row.kind === "item" ? <CommentRow row={row} node={node} /> : null;
    case "detail":
      return row.kind === "detail" ? <div className="row detail-row" style={indentStyle(row.depth)}>{row.label ? <><strong>{row.label}</strong>: </> : null}{row.value}</div> : null;
    case "show-more":
      return row.kind === "show-more" ? <ShowMoreRow row={row} node={node} /> : null;
    case "field":
    case "field-value":
      return isFieldRow(row) ? <div className="todo-properties todo-field-row" style={indentStyle(row.depth)}><dl className="properties compact"><FieldRowView row={row} cursor node={node} /></dl></div> : null;
    case "metadata-drawer":
      return row.kind === "properties" ? <InlineProperties row={row} node={node} /> : null;
    default:
      return null;
  }
}

function InlineProperties({ row, node }: { row: Extract<Row, { kind: "properties" }>; node: Node }) {
  const press = useAction(row);
  return (
    <div className="todo-properties" style={indentStyle(row.depth)}>
      <DrawerSeam open={node.variants?.state === "open"} node={node} onToggle={() => press(node.action!)} />
    </div>
  );
}

function GroupHeading({ row, node }: { row: Row; node: Node }) {
  const press = useAction(row);
  return (
    <button type="button" className="group-label" {...stamp(node)} data-row-key={row.key} data-group-key={row.key} style={indentStyle(row.depth)} aria-expanded={!node.collapsed} onClick={() => press(node.action!)}>
      <span className="fold"><Icon name="expand" size={14} /></span>
      {node.label || "(none)"}
      <span className="count">{node.count}</span>
    </button>
  );
}

function FilteredRow({ row, node }: { row: Row; node: Node }) {
  const press = useAction(row);
  return (
    <button type="button" className="row filtered-row" {...stamp(node)} data-row-key={row.key} style={indentStyle(row.depth)} onClick={() => press(node.action!)}>
      <span className="glyph" />
      {node.revealed ? "Hide" : "Show"} {node.count} filtered
    </button>
  );
}

function GhostRow({ row, node }: { row: Row; node: Node }) {
  const press = useAction(row);
  return (
    <button type="button" className="row ghost-row" {...stamp(node)} data-row-key={row.key} style={indentStyle(row.depth)} onClick={() => press(node.action!)}>
      <span className="glyph"><Icon name="plus" size={16} /></span>
      {node.label}
    </button>
  );
}

function PreviewRow({ row, node }: { row: Extract<Row, { kind: "preview" }>; node: Node }) {
  return (
    <div className="row preview-row" {...stamp(node)} style={indentStyle(row.depth)} onClick={() => { pendingFileLine.path = row.path; pendingFileLine.line = row.number; void openPath(row.path, { physical: true }); }}>
      <span className="preview-line-number">{row.number}</span>
      <code>{node.line || " "}</code>
    </div>
  );
}

function DecisionPreviewRow({ row, node }: { row: Extract<Row, { kind: "decision-preview" }>; node: Node }) {
  const press = useAction(row);
  return (
    <div className="row decision-preview-row" {...stamp(node)} style={indentStyle(row.depth)} onClick={() => press(node.action!)}>
      <div className="decision-page decision-preview"><DecisionBody item={row.item} path={row.path} interactive={false} /></div>
    </div>
  );
}

function ShowMoreRow({ row, node }: { row: Extract<Row, { kind: "show-more" }>; node: Node }) {
  const press = useAction(row);
  return <button type="button" className="row show-more-row" {...stamp(node)} style={indentStyle(row.depth)} onClick={() => press(node.action!)}>Show {row.count} more lines</button>;
}

function ContentsState({ row, node }: { row: Row; node: Node }) {
  if (row.kind === "expansion-error") {
    return (
      <div className="row loading-row expansion-error-row" {...stamp(node)} style={indentStyle(row.depth)} role="alert">
        <span className="glyph" />
        Could not load: {row.message}
        <button type="button" onClick={() => void store.getState().retryExpansion(row.path)}>Retry</button>
      </div>
    );
  }
  return (
    <div className="row loading-row" {...stamp(node)} style={indentStyle(row.depth)}>
      <span className="glyph" />
      Loading…
    </div>
  );
}

function CommentsRow({ row, node }: { row: Row; node: Node }) {
  const press = useAction(row);
  if (row.kind === "comments-older") {
    return (
      <button type="button" className="row filtered-row comments-older-row" {...stamp(node)} data-row-key={row.key} style={indentStyle(row.depth)} onClick={() => void store.getState().loadComments(row.directoryPath, Number.MAX_SAFE_INTEGER)}>
        <span className="glyph" />
        Show {node.count} older
      </button>
    );
  }
  return (
    <button type="button" className="row comments-heading" data-row-key={row.key} style={indentStyle(row.depth)} aria-expanded={!node.collapsed} onClick={() => press(node.action!)}>
      <span className="glyph comments-heading-glyph" aria-hidden="true"><Icon name="comment" size={15} /></span>
      <span className="comments-heading-label" {...stamp(node)} role="heading" aria-level={2}>Comments</span>
      {node.collapsed ? <span className="comments-count">{node.count}</span> : null}
      <span className={`comments-fold${node.collapsed ? "" : " open"}`} aria-hidden="true"><Icon name="chevron" size={13} /></span>
    </button>
  );
}

function CommentAddRow({ row, node }: { row: Row; node: Node }) {
  const press = useAction(row);
  return (
    <button type="button" className="row comment-add-row" data-row-key={row.key} style={indentStyle(row.depth)} onClick={(event) => press(node.action!, event)}>
      <span className="glyph" aria-hidden="true"><Icon name="plus" size={17} /></span>
      Add a comment
    </button>
  );
}

/** A comment of the Comments section (COM-05): its title, its tag and about chips, a dim line with its author and time, and `›`. A link or symlink to a comment shows the same row with a link marker (COM-13). */
function CommentRow({ row, node }: { row: ItemRow; node: Node }) {
  const press = useAction(row);
  const item = row.item;
  const link = item.type !== "comment";
  const commentPath = link ? item.link?.target?.kind === "ori-heading" ? item.link.target.entryPath : item.path : item.path;
  const fields = commentFields(item);
  const directoryPath = isCommentPath(commentPath) ? commentDirectoryPath(commentPath) : "";
  const child = useOriStore((state) => fields.about ? aboutTarget(directoryPath, fields.about, state.itemsByPath) : null);
  const has = (part: Part) => partOf(node, part) !== undefined;
  const glyph = partOf(node, "comment-glyph");
  return (
    <div className="row item type-comment comment-row" data-row-key={row.key} style={indentStyle(row.depth)} onClick={(event) => {
      if (event.target instanceof Element && event.target.closest(NON_SURFACE)) return;
      press(node.action!);
    }}>
      <Parts nodes={(node.children ?? []).filter((part) => part.component === "gutter")} row={row} owner={node} />
      <span className="glyph type-icon comment-glyph" aria-hidden="true"><Icon name={glyph?.variants?.type === "link" ? "link" : "comment"} size={17} /></span>
      <button type="button" className="item-main comment-main" onClick={() => press(node.action!)}>
        <span className="item-title">{displayTitle(item)}</span>
        {has("comment-tag") || has("comment-about") ? (
          <span className="item-meta comment-chips">
            {has("comment-tag") ? <span className="chip">{fields.tag}</span> : null}
            {has("comment-about") ? <span className="chip">↳ {aboutLabel(fields.about!, child)}</span> : null}
          </span>
        ) : null}
        {has("comment-byline") ? (
          <span className="comment-byline">
            {[
              fields.author ? <span key="author" className={isAgentAuthor(fields.author) ? "agent-author" : undefined} title={fields.author}>{commentAuthorLabel(fields.author, fields.authorTitle)}</span> : null,
              fields.createdAt ? commentTimeLabel(fields.createdAt) : null,
              row.resultParent !== undefined ? `in ${row.resultParent}` : null,
            ].filter((part) => part !== null).flatMap((part, index): ReactNode[] => index === 0 ? [part] : [" · ", part])}
          </span>
        ) : null}
      </button>
      {has("comment-open") ? <span className="comment-open" aria-hidden="true">›</span> : null}
    </div>
  );
}

/** What a card's preview needs is read only once the card is near the screen. */
function useLoadWhenVisible(path: string, needed: boolean) {
  const element = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const tile = element.current;
    if (!tile || !needed) return;
    const observer = new IntersectionObserver((entries) => {
      if (!entries.some((entry) => entry.isIntersecting)) return;
      observer.disconnect();
      void store.getState().loadExpansion(path);
    }, { rootMargin: "200px" });
    observer.observe(tile);
    return () => observer.disconnect();
  }, [path, needed]);
  return element;
}

/** An entry as a cell of Cards or Icons, or a card of Kanban, from its node: the parts the tree gives it, arranged as a tile. The tree decides which exist (an Icons tile has no chips or Open). */
function TileRow({ row, node }: { row: ItemRow; node: Node }) {
  const press = useAction(row);
  const caret = useCompose((state) => (state.editing?.key === row.key ? state.editing.caret : null));
  const layout = useOriStore((state) => state.layout);
  // A Kanban card keeps to its own words: a todo's description or next action, a file's first lines (LAY-25).
  const preview = useOriStore((state) => layout === "cards" || layout === "kanban" ? tilePreview(state, row.item, layout === "cards") : null);
  const item = row.item;
  const image = displayKind(item) === "image";
  const element = useLoadWhenVisible(item.path, partOf(node, "tile-body") !== undefined && !image && preview === null && (item.entryKind === "file" || (isDirectoryItem(item) && !hasQuerySource(item))));
  const parts = node.children ?? [];
  const of = (...components: string[]) => parts.filter((part) => components.includes(part.component ?? ""));
  const chips = of("chip");
  const standing = chips.filter((part) => !part.reveal);
  const quiet = chips.filter((part) => part.reveal);
  const [label] = of("label");
  return (
    <div
      ref={element}
      className={`tile item type-${item.type}${row.todo?.deferred ? " deferred" : ""}`}
      data-row-key={row.key}
      {...stamp(node)}
      onClick={caret === null ? (event) => {
        if (event.target instanceof Element && event.target.closest(NON_SURFACE)) return;
        press(node.action!);
      } : undefined}
    >
      <Parts nodes={of("gutter")} row={row} owner={node} />
      <div className="tile-head">
        <Parts nodes={of("glyph")} row={row} owner={node} />
        {caret !== null ? (
          <RenameField item={item} path={row.symlink && item.type !== "todo" ? row.entryPath : item.path} editKey={row.key} caret={caret} className="rename-field" point={draftInsertion(row, "below")} />
        ) : (
          <div className="item-main tile-title-row"><Parts nodes={label ? [label] : []} row={row} owner={node} /></div>
        )}
      </div>
      {partOf(node, "tile-body") ? image ? <ItemImage className="tile-image" path={row.entryPath} remote={remoteFilePath(item.link?.uri ?? "")} sizes="(max-width: 600px) 50vw, 320px" alt="" loading="lazy" draggable={false} /> : preview ? <p className="tile-preview">{preview}</p> : null : null}
      {standing.length || quiet.length ? (
        <span className="item-meta">
          <Parts nodes={standing} row={row} owner={node} />
          {quiet.length ? <span className="quiet-chips"><Parts nodes={quiet} row={row} owner={node} /></span> : null}
        </span>
      ) : null}
      {canOpenRow(row) ? <Parts nodes={of("open-control")} row={row} owner={node} /> : null}
    </div>
  );
}
