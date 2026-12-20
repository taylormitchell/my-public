import { useState, type ComponentType, type MouseEvent } from "react";
import type { Component, Node } from "../../../client/screen-types";
import { renameTarget } from "../../../client/view";
import type { ItemRow, Row, TextItemRow } from "../../../client/rows";
import { isFieldRow } from "../../../client/fields";
import { useOriStore } from "../../../client/store";
import { isTileLayout } from "../../../shared/layout";
import { beginFieldDrag } from "../../lib/field-drag";
import { displayTitle } from "../../../client/types";
import { runRowAction } from "../../lib/actions";
import { store } from "../../lib/api";
import { useCompose } from "../../lib/compose";
import { useDesktop } from "../../lib/desktop";
import { readRecovery } from "../../lib/editor-recovery";
import { keepKeyboardOpen } from "../../lib/keyboard";
import { canOpenRow, canRenameRow } from "../../lib/item";
import { renameEditKey } from "../../../client/rows";
import { Icon } from "../ui/Icon";
import { InlineText, TitleText } from "./InlineText";
import { AliasMark, ChipView, ItemGlyph } from "./ItemParts";
import { RenameField } from "./RenameField";
import { TextItemRowView } from "./TextItemRowView";
import { indentStyle, rowName } from "./list";
import { useAction } from "./useAction";

export type Stamp = { "data-component"?: string; "data-variant"?: string; "data-action"?: string; "data-reveal"?: string };

/** The attributes the realisation check (`scripts/realisation.ts`) reads, from the node alone: every part of a screen row gets them here and nowhere else. */
export function stamp(node: Node): Stamp {
  const variants = Object.entries(node.variants ?? {}).filter(([, value]) => value).map(([name, value]) => `${name}:${value}`).join(" ");
  return { "data-component": node.component, "data-variant": variants || undefined, "data-action": node.action?.verb, "data-reveal": node.reveal };
}

type Part = "gutter" | "add-control" | "drag-handle" | "glyph" | "label" | "fold" | "chip" | "open-control" | "disclosure";
type Props = { node: Node; row: Row; owner: Node };

const PARTS: Record<Part, ComponentType<Props>> = {
  gutter: Gutter,
  "add-control": AddControl,
  "drag-handle": DragHandle,
  glyph: Glyph,
  label: Label,
  fold: Fold,
  chip: Chip,
  "open-control": OpenControl,
  disclosure: Disclosure,
};

const isPart = (component: Component | undefined): component is Part => component !== undefined && component in PARTS;

/** The nodes' parts, in the order the tree gives them. */
export function Parts({ nodes, row, owner }: { nodes: Node[]; row: Row; owner: Node }) {
  return nodes.map((node, index) => {
    if (!isPart(node.component)) return null;
    const Part = PARTS[node.component];
    return <Part key={`${node.component}:${index}`} node={node} row={row} owner={owner} />;
  });
}

/** The nodes of the page's contents rows and its Comments section by key; an item or text row's node is the object the last build gave for the same `fp`, so memoised rows do not draw again. */
export function nodesByKey(tree: Node | undefined): Map<string, Node> {
  const regions = (tree?.children ?? []).flatMap((child) => child.component === "contents" && child.key === undefined ? child.children ?? [] : child.component === "comments" || child.part?.startsWith("comment") ? [child] : []);
  return new Map(regions.flatMap((node) => node.key === undefined ? [] : [[node.key, node] as const]));
}

export function ScreenRow({ row, node }: { row: ItemRow | TextItemRow; node: Node }) {
  return row.kind === "item" ? <ItemScreenRow row={row} node={node} /> : <TextScreenRow row={row} node={node} />;
}

function ItemScreenRow({ row, node }: { row: ItemRow; node: Node }) {
  const press = useAction(row);
  const desktop = useDesktop();
  const caret = useCompose((state) => (state.editing?.key === row.key ? state.editing.caret : null));
  const item = row.item;
  const todo = item.type === "todo";
  const openable = canOpenRow(row);
  const continues = caret !== null ? renameTarget(store.getState(), row.key) : null;
  const parts = node.children ?? [];
  const of = (...components: Component[]) => parts.filter((part) => components.includes(part.component!));
  const quiet = of("chip").filter((part) => part.reveal);
  const standing = of("chip").filter((part) => !part.reveal);
  const [disclosure] = of("disclosure");
  const labelAt = parts.findIndex((part) => part.component === "label");
  const before = parts.filter((part, index) => index < labelAt && (part.component === "glyph" || part.component === "disclosure"));
  const trailing = !disclosure || before.includes(disclosure) || (todo && caret !== null) ? [] : [disclosure];
  const [label] = of("label");
  const open = () => press(label!.action!);
  return (
    <div
      className={`row item type-${item.type}${row.todo?.deferred ? " deferred" : ""}${desktop ? openable ? " openable" : " readonly" : ""}`}
      data-row-key={row.key}
      {...stamp(node)}
      style={indentStyle(row.depth)}
      onClick={caret === null && node.action ? (event) => {
        if (event.target instanceof Element && event.target.closest("button, a, input, [role=link], [data-no-select]")) return;
        press(node.action!, event);
      } : undefined}
    >
      <Parts nodes={of("gutter")} row={row} owner={node} />
      <Parts nodes={before} row={row} owner={node} />
      {caret !== null ? desktop ? (
        <div className="item-main item-line desktop-main">
          <RenameField item={item} path={row.symlink && !todo ? row.entryPath : item.path} editKey={row.key} caret={caret} className="rename-field" point={continues?.point} firstChild={continues?.firstChild} />
          <KeptRowEnd />
        </div>
      ) : (
        <RenameField item={item} path={row.symlink && !todo ? row.entryPath : item.path} editKey={row.key} caret={caret} className="rename-field" point={continues?.point} firstChild={continues?.firstChild} />
      ) : desktop ? (
        <div className="item-main item-line desktop-main">
          <Parts nodes={of("label")} row={row} owner={node} />
          {standing.length || quiet.length || of("open-control").length ? (
            <span className="row-end">
              {quiet.length ? <span className="row-hover"><span className="quiet-chips"><Parts nodes={quiet} row={row} owner={node} /></span></span> : null}
              {standing.length ? <span className="item-meta"><Parts nodes={standing} row={row} owner={node} /></span> : null}
              <Parts nodes={of("open-control")} row={row} owner={node} />
            </span>
          ) : null}
        </div>
      ) : todo ? (
        <div className="item-main item-line todo-main">
          <button type="button" className="todo-open" aria-label={`Open ${displayTitle(item)}`} onClick={open} />
          <Parts nodes={of("label")} row={row} owner={node} />
          {standing.length ? <span className="item-meta"><Parts nodes={standing} row={row} owner={node} /></span> : null}
        </div>
      ) : (
        <button type="button" className="item-main item-line" onClick={open}>
          <Parts nodes={of("label")} row={row} owner={node} />
          {standing.length ? <span className="item-meta"><Parts nodes={standing} row={row} owner={node} /></span> : null}
        </button>
      )}
      <Parts nodes={trailing} row={row} owner={node} />
    </div>
  );
}

/** A desktop item row's end while it is not drawn (a draft, a title's editor): its Open control keeps its place, hidden, so the row keeps its height (INT-15). */
export function KeptRowEnd() {
  return <span className="row-end" aria-hidden="true"><button type="button" className="open-pill" tabIndex={-1} disabled style={{ visibility: "hidden" }}><Icon name="open" size={14} />Open</button></span>;
}

function TextScreenRow({ row, node }: { row: TextItemRow; node: Node }) {
  const press = useAction(row);
  const editing = useCompose((state) => state.editing?.key === row.key);
  const renameCaret = useCompose((state) => (state.editing?.key === renameEditKey(row.key) ? state.editing.caret : null));
  const entry = useOriStore((state) => state.directoriesByPath[row.directoryPath]?.entries.find((candidate) => candidate.path === row.entryPath));
  const [recovery] = useState(() => readRecovery(`text-item:${row.entryPath}`));
  if (editing) return <TextItemRowView row={row} />;
  if (renameCaret !== null && entry) {
    return (
      <div className="row" data-row-key={row.key} style={indentStyle(row.depth)}>
        <Parts nodes={(node.children ?? []).filter((part) => part.component === "gutter")} row={row} owner={node} />
        <RenameField item={entry} path={row.entryPath} editKey={renameEditKey(row.key)} caret={renameCaret} className="rename-field" />
      </div>
    );
  }
  const level = node.children?.find((part) => part.component === "label")?.level;
  const heading = level === undefined || row.asFile ? "" : ` heading h${Math.min(level, 3)}`;
  return (
    <div
      className={`row text-item${heading}${row.asFile ? " listed" : ""}`}
      data-row-key={row.key}
      {...stamp(node)}
      style={indentStyle(row.depth)}
      tabIndex={0}
      onClick={node.action ? (event) => press(node.action!, event) : undefined}
      onKeyDown={(event) => {
        if (event.key === "Enter" && event.target === event.currentTarget && node.action) press(node.action);
      }}
    >
      <AliasMark alias={node.variants?.alias} />
      <Parts nodes={node.children ?? []} row={row} owner={node} />
      {recovery ? <span role="status">Unsaved text available <button type="button" onClick={(event) => { event.stopPropagation(); keepKeyboardOpen(); useCompose.getState().edit(row.key, recovery.text.length, true); }}>Recover draft</button></span> : null}
    </div>
  );
}

function Gutter({ node, row, owner }: Props) {
  return <span className="row-gutter" {...stamp(node)} data-no-select><Parts nodes={node.children ?? []} row={row} owner={owner} /></span>;
}

function AddControl({ node, row }: Props) {
  const press = useAction(row);
  return (
    <button type="button" className="row-add" {...stamp(node)} tabIndex={-1} data-no-gesture aria-label={`Add below ${rowName(row)}`} title="Add below (Alt-click: above)" onClick={(event) => { event.stopPropagation(); press(node.action!, event); }}>
      <Icon name="plus" size={16} />
    </button>
  );
}

function DragHandle({ node, row }: Props) {
  const press = useAction(row);
  return (
    <button type="button" className="row-handle" {...stamp(node)} tabIndex={-1} aria-label={`Actions for ${rowName(row)}`} title="Drag to move, click for actions" onPointerDown={isFieldRow(row) ? (event) => {
      const element = event.currentTarget.closest<HTMLElement>("[data-row-key]");
      if (element) beginFieldDrag(event.nativeEvent, row, element);
    } : undefined} onClick={(event) => { event.stopPropagation(); press(node.action!, event); }}>
      <Icon name="grip" size={16} />
    </button>
  );
}

function Glyph({ node, row, owner }: Props) {
  const press = useAction(row);
  const act = () => press(node.action!);
  if (row.kind === "item") return <ItemGlyph row={row} opens={node.action?.kind === "open-item"} stamp={stamp(node)} press={act} alias={owner.variants?.alias} />;
  return (
    <button type="button" className="glyph type-icon open-icon" {...stamp(node)} tabIndex={-1} aria-label={`Open ${rowName(row)}`} data-no-select onClick={(event) => { event.stopPropagation(); act(); }}>
      <Icon name="file" size={17} />
    </button>
  );
}

function Label({ node, row, owner }: Props) {
  return row.kind === "item" ? <ItemLabel node={node} row={row} /> : row.kind === "text-item" ? <TextLabel node={node} row={row} /> : null;
}

function ItemLabel({ node, row }: { node: Node; row: ItemRow }) {
  const press = useAction(row);
  const desktop = useDesktop();
  const tile = useOriStore((state) => isTileLayout(state.layout));
  const title = displayTitle(row.item);
  const text = row.item.type === "todo" && row.item.title ? <TitleText title={node.text ?? title} /> : node.text;
  if (node.action?.kind !== "rename" || !canRenameRow(row)) {
    return tile ? <span className="item-title tile-title" {...stamp(node)}>{text}</span> : !desktop && row.item.type === "todo"
      ? <button type="button" className="item-title todo-title" {...stamp(node)} tabIndex={-1} aria-hidden="true" onClick={() => press(node.action!)}><span data-raw-start={0}>{text}</span></button>
      : <span className="item-title" {...stamp(node)}>{text}</span>;
  }
  return (
    <button type="button" className={`item-title ${tile ? "tile-title" : row.item.type === "todo" ? "todo-title" : "row-title"}`} {...stamp(node)} aria-label={row.item.type === "todo" ? `Edit title ${title}` : `Rename ${title}`} onClick={(event) => { event.stopPropagation(); press(node.action!, event); }}>
      <span data-raw-start={0}>{text}</span>
    </button>
  );
}

function TextLabel({ node, row }: { node: Node; row: TextItemRow }) {
  const press = useAction(row);
  const text = node.text ?? "";
  const heading = node.level !== undefined;
  const rawStart = heading ? row.rawText.indexOf(text) : 0;
  const toggle = (event: MouseEvent) => {
    event.stopPropagation();
    store.getState().toggleHeading(row.key);
  };
  return (
    <>
      {heading ? (
        <button type="button" className={`glyph heading-marker${row.collapsed ? " collapsed" : ""}`} aria-label={`Zoom into ${text || "section"}`} onClick={(event) => { event.stopPropagation(); void runRowAction("view.zoom-in", [row]); }}>
          {"#".repeat(node.level!)}
        </button>
      ) : null}
      <div className="text-item-text" {...stamp(node)} onClick={node.action ? (event) => { event.stopPropagation(); press(node.action!, event); } : undefined}>
        {text ? <InlineText text={text} rawStart={rawStart} /> : row.asFile ? <span className="empty-label">Blank text item</span> : <span role="img" aria-label="Blank text item">{" "}</span>}
        {heading && row.collapsed ? <button type="button" className="fold-badge" aria-hidden="true" tabIndex={-1} onClick={toggle}>⋯</button> : null}
      </div>
    </>
  );
}

function Fold({ node, row }: Props) {
  const press = useAction(row);
  const collapsed = row.kind === "text-item" && row.collapsed;
  return (
    <button type="button" className={`glyph disclosure trailing-disclosure${collapsed ? "" : " open"}`} {...stamp(node)} aria-label={collapsed ? "Expand section" : "Collapse section"} aria-expanded={!collapsed} onClick={(event) => { event.stopPropagation(); press(node.action!, event); }}>
      <Icon name="chevron" size={16} />
    </button>
  );
}

function Disclosure({ node, row, owner }: Props) {
  const press = useAction(row);
  const leading = (owner.children ?? []).findIndex((part) => part.component === "label") > (owner.children ?? []).indexOf(node);
  const item = row.kind === "item" ? row.item : null;
  const expanded = row.kind === "item" && row.expanded;
  const title = item ? displayTitle(item) : rowName(row);
  return (
    <button
      type="button"
      className={`glyph disclosure${leading ? "" : " trailing-disclosure"}${expanded ? " open" : ""}${!leading && (!item || item.hasChildren || item.type !== "todo") ? " has-children" : ""}${leading && owner.variants?.alias ? " aliased" : ""}`}
      {...stamp(node)}
      aria-label={`${expanded ? "Collapse" : "Expand"} ${title}`}
      aria-expanded={expanded}
      onClick={(event) => { event.stopPropagation(); press(node.action!, event); }}
    >
      <Icon name="chevron" size={16} />
      {leading ? <AliasMark alias={owner.variants?.alias} /> : null}
    </button>
  );
}

function Chip({ node, row }: Props) {
  const press = useAction(row);
  if (row.kind !== "item" || !node.chip) return null;
  return <ChipView item={row.item} chip={node.chip} interactive={node.action !== undefined} stamp={stamp(node)} open={() => press(node.action!)} />;
}

function OpenControl({ node, row }: Props) {
  const press = useAction(row);
  const tile = useOriStore((state) => isTileLayout(state.layout));
  const label = row.kind === "item" ? displayTitle(row.item) : rowName(row);
  const hidden = row.kind === "text-item" ? row.headingLevel !== null : row.kind === "item" && row.item.type !== "todo" && !tile;
  return (
    <button type="button" className="open-pill" {...stamp(node)} tabIndex={-1} aria-hidden={hidden || undefined} aria-label={hidden ? undefined : `Open ${label}`} data-no-gesture data-no-select onClick={(event) => { event.stopPropagation(); press(node.action!, event); }}>
      <Icon name="open" size={14} />Open
    </button>
  );
}
