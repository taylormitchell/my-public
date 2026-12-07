import { flushSync } from "react-dom";
import { memo, useCallback, useContext, useEffect, useMemo, useRef, useState, type CSSProperties, type MouseEvent } from "react";
import { useShallow } from "zustand/react/shallow";
import { commandName } from "../../../client/commands";
import { sameSelectionHost, type SelectionRow } from "../../../client/interaction";
import { useOriStore } from "../../../client/store";
import { isGridLayout } from "../../../shared/layout";
import { store } from "../../lib/api";
import { variantPath } from "../../lib/components";
import { useCompose } from "../../lib/compose";
import { withDrafts, type DraftRow } from "../../../client/drafts";
import { isDesktop, useDesktop } from "../../lib/desktop";
import { dragCandidates, pageGroup, screenOf } from "../../../client/view";
import type { Node as ScreenNode } from "../../../client/screen-types";
import { RowGestures, RubberBand } from "../../lib/gestures";
import { PaneMirror } from "../../lib/pane-mirror";
import { useSheet } from "../../lib/sheet";
import { runRowAction, sheetActions } from "../../lib/actions";
import { addInsideDraft, canLinkRow, draggedRowKeys, linkRowsAt, moveEntry, openRowActions, queryOrderDrag } from "../../lib/row-actions";
import { SelectionToolbar, type ToolbarAction } from "../ui/SelectionToolbar";
import { isCommentSectionRow, reuseRows, selectionRowFor, type Row, type RowState } from "../../../client/rows";
import { CommentRowView, CommentSectionRowView } from "../comments/CommentRows";
import { TextItemRowView } from "./TextItemRowView";
import { ContentRowView } from "./ContentRowView";
import { ItemTile } from "./EntryTile";
import { DraftRowView } from "./DraftRowView";
import { drawnFromScreen, nodesByKey, ScreenRow } from "./ScreenRow";
import { FieldRowView } from "../todos/FieldRows";
import { isFieldRow } from "../../../client/fields";
import { Icon } from "../ui/Icon";
import { DrawerSeam } from "../ui/DrawerSeam";
import { indentStyle, ListRowsContext } from "./list";
import { arriveAtRowCursor, MOUNT_ROW_EVENT, rowAtViewportY } from "../../lib/row-cursor";
import { canOpenRow, isCommentLink, linksAway } from "../../lib/item";
import { intendOpen, panesEnabled } from "../../lib/panes";
import { addressUrl } from "../../../shared/address";
import { pendingFileLine } from "../../lib/file-line";
import { openPath } from "../../lib/location";
import { attachRowKeys } from "./row-keys";
import { chunkRows } from "./chunks";

const ROWS_PER_CHUNK = 60;
const NO_CHUNKS: ReadonlySet<number> = new Set();

/** The unmounted chunk nearest `center`, or null once every chunk is mounted. */
function nextChunk(mounted: ReadonlySet<number>, ids: number[], center: number): number | null {
  const start = Math.max(0, ids.indexOf(center));
  for (let distance = 0; distance < ids.length; distance++) {
    for (const index of [start - distance, start + distance]) {
      const id = ids[index];
      if (id !== undefined && !mounted.has(id)) return id;
    }
  }
  return null;
}

export type RowSource = (state: Omit<RowState, "todoProperties">) => Row[];

/**
 * A page's rows with their drafts. `rowsOf` derives the rows from store state,
 * so the gesture runtime reads the same rows at event time that were rendered.
 */
export function EntryList({ pagePath, rowsOf }: { pagePath: string; rowsOf: RowSource }) {
  const list = useRef<HTMLDivElement>(null);
  // Another pane's copy of a page draws its rows and leaves the selection, the row cursor and input to the focused page.
  const mirror = useContext(PaneMirror);
  const rowState = useOriStore(
    useShallow((state) => ({
      addingField: state.addingField,
      editingLink: state.editingLink,
      collapsedHeadings: state.collapsedHeadings,
      collapsedMetadata: state.collapsedMetadata,
      commentsByPath: state.commentsByPath,
      contentByPath: state.contentByPath,
      directoriesByPath: state.directoriesByPath,
      expandedMetadataFields: state.expandedMetadataFields,
      expandedRows: state.expandedRows,
      expansionErrors: state.expansionErrors,
      groupings: state.groupings,
      itemsByPath: state.itemsByPath,
      layout: state.layout,
      queriesByPath: state.queriesByPath,
      queryErrorsByPath: state.queryErrorsByPath,
      pendingRemovals: state.pendingRemovals,
      revealedCollections: state.revealedCollections,
      revealedFileRows: state.revealedFileRows,
      showHidden: state.showHidden,
      zoomStack: state.zoomStack,
    })),
  );
  const zoomStack = useOriStore((state) => state.zoomStack);
  const layout = rowState.layout;
  const grid = isGridLayout(layout);
  const editingKey = useCompose((state) => state.editing?.key);
  const selectionHost = useOriStore((state) => state.selectionHost);
  const selectionRowKeys = useOriStore((state) => state.selectionRowKeys);
  const pointerAnchor = useRef<SelectionRow | null>(null);
  const scopedRows = useMemo(() => rowsOf(rowState), [rowsOf, rowState, zoomStack]);

  const draft = useCompose((state) => state.draft);
  const pending = useCompose((state) => state.pending);
  const rowsByKey = useRef(new Map<string, Row | DraftRow>());
  const grouped = pageGroup(rowState, pagePath) !== null;
  const rows = useMemo(() => {
    // Drafts go among the entries, never into the Comments section after them.
    const entryRows = scopedRows.filter((row) => !isCommentSectionRow(row));
    const commentRows = scopedRows.filter(isCommentSectionRow);
    const next = reuseRows(rowsByKey.current, [...withDrafts(entryRows, pending, draft, pagePath, grouped, (row) => row), ...commentRows]);
    rowsByKey.current = new Map(next.map((row) => [row.key, row]));
    return next;
  }, [scopedRows, pending, draft, pagePath, grouped]);
  const nodes = useMemo(() => nodesByKey(screenOf(scopedRows)), [scopedRows]);
  const latestRows = useRef(rows);
  latestRows.current = rows;
  const listRows = useCallback(() => latestRows.current, []);
  const desktop = useDesktop();
  const selectionRows = useMemo(() => rows.flatMap((row) => {
    if (row.kind === "draft") return [];
    const selection = selectionRowFor(row, zoomStack.at(-1));
    return selection ? [selection] : [];
  }), [rows, zoomStack]);
  const latestSelectionRows = useRef(selectionRows);
  latestSelectionRows.current = selectionRows;
  const pickedRows = useMemo(() => rows.filter((row): row is Row => row.kind !== "draft" && selectionRowKeys.includes(row.key) && selectionHost !== null && (() => {
    const selection = selectionRowFor(row, zoomStack.at(-1));
    return selection !== null && sameSelectionHost(selection.host, selectionHost);
  })()), [rows, selectionRowKeys, selectionHost, zoomStack]);

  useEffect(() => {
    if (mirror) return;
    store.getState().reconcileRowSelection(selectionRows);
    const anchor = pointerAnchor.current;
    if (anchor && !selectionRows.some((row) => row.key === anchor.key && sameSelectionHost(row.host, anchor.host))) pointerAnchor.current = null;
  }, [selectionRows, mirror]);

  useEffect(() => {
    pointerAnchor.current = null;
  }, [pagePath, zoomStack.at(-1)?.entryPath]);

  useEffect(() => store.subscribe((state, previous) => {
    if (previous.selectionHost && !state.selectionHost) pointerAnchor.current = null;
  }), []);

  useEffect(() => {
    if (mirror || !selectionRowKeys.length) return;
    const owner = "web-selection";
    store.getState().protectInteraction(owner, selectionRowKeys);
    return () => store.getState().releaseInteraction(owner);
  }, [selectionRowKeys, mirror]);

  useEffect(() => {
    if (mirror || !selectionHost) return;
    return useCompose.subscribe((state, previous) => {
      if (state.editing && !previous.editing) store.getState().clearRowSelection();
    });
  }, [selectionHost, mirror]);

  useEffect(() => {
    if (mirror || !selectionHost) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || event.defaultPrevented || useSheet.getState().sheet) return;
      if (event.target instanceof HTMLElement && event.target.matches("input, textarea, select, [contenteditable=true]")) return;
      void runRowAction("selection.clear", []);
      event.preventDefault();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [selectionHost, mirror]);

  useEffect(() => {
    const element = list.current;
    if (!element || mirror) return;
    const gestures = new RowGestures(element, {
          rows: () => rowsOf(store.getState()),
          candidates: (row) => dragCandidates(store.getState(), row.key),
          pagePath: () => pagePath,
          onHold: (row) => openRowActions(row, rowsOf(store.getState())),
          onDrop: (row, target) => void moveEntry(row, target, target.into),
          carried: draggedRowKeys,
          canLink: canLinkRow,
          onLink: (row, target) => void linkRowsAt(row, target, target.into, rowsOf(store.getState())),
          flatDrag: queryOrderDrag,
          grid: () => isGridLayout(store.getState().layout),
    });
    return () => gestures.destroy();
  }, [pagePath, rowsOf, mirror]);

  useEffect(() => {
    const element = list.current;
    if (!element || mirror) return;
    const band = new RubberBand(element, {
      enabled: isDesktop,
      clear: () => store.getState().clearRowSelection(),
      select: (elements) => {
        const picked = elements.flatMap((element) => latestSelectionRows.current.filter((row) => row.key === element.dataset.rowKey));
        const first = picked[0];
        if (!first) {
          store.getState().clearRowSelection();
          return;
        }
        const hostKeys = picked.filter((row) => sameSelectionHost(row.host, first.host)).map((row) => row.key);
        store.getState().setRowSelection(first.host, hostKeys, first.key);
      },
    });
    return () => band.destroy();
  }, [mirror]);

  const section = zoomStack.at(-1)?.entryPath;
  const arrived = useRef(false);
  useEffect(() => {
    if (mirror) return;
    if (!arrived.current) arrived.current = true;
    else arriveAtRowCursor();
  }, [pagePath, section, mirror]);

  const commentRows = useMemo(() => rows.filter(isCommentSectionRow), [rows]);
  const entryRows = useMemo(() => rows.filter((row) => !isCommentSectionRow(row)), [rows]);
  const latestEntryRows = useRef(entryRows);
  latestEntryRows.current = entryRows;
  const assigned = useRef({ ids: new Map<string, number>(), next: 0 });
  const chunks = useMemo(() => chunkRows(entryRows, assigned.current.ids, ROWS_PER_CHUNK, () => assigned.current.next++), [entryRows]);
  const chunkIds = useMemo(() => chunks.map((chunk) => chunk.id), [chunks]);
  const [filled, setFilled] = useState(NO_CHUNKS);
  const mountedChunks = useMemo(() => new Set([...chunkIds.slice(0, mirror ? undefined : 1), ...filled]), [chunkIds, filled, mirror]);
  const filling = chunkIds.some((id) => !mountedChunks.has(id));
  const center = useRef(0);
  const mountChunk = useCallback((chunk: number) => {
    center.current = chunk;
    setFilled((state) => new Set([...state, chunk]));
  }, []);
  const mountRowAt = useCallback((match: (row: Row | DraftRow) => boolean) => {
    const row = latestEntryRows.current.find(match);
    const chunk = row && assigned.current.ids.get(row.key);
    if (chunk !== undefined) mountChunk(chunk);
  }, [mountChunk]);
  useEffect(() => {
    if (!filling) return;
    const timer = setTimeout(() => {
      const path = rowAtViewportY(window.innerHeight / 2)?.dataset.entryPath;
      const row = path === undefined ? undefined : latestEntryRows.current.find((candidate) => "entryPath" in candidate && candidate.entryPath === path);
      center.current = (row && assigned.current.ids.get(row.key)) ?? center.current;
      const chunk = nextChunk(mountedChunks, chunkIds, center.current);
      if (chunk !== null) mountChunk(chunk);
    }, 0);
    return () => clearTimeout(timer);
  }, [mountedChunks, chunkIds, filling, mountChunk]);
  useEffect(() => {
    const element = list.current;
    if (!element) return;
    const onMount = (event: Event) => {
      const path = event.target instanceof HTMLElement ? event.target.dataset.entryPath : undefined;
      if (path !== undefined) flushSync(() => mountRowAt((row) => "entryPath" in row && row.entryPath === path));
    };
    element.addEventListener(MOUNT_ROW_EVENT, onMount);
    return () => element.removeEventListener(MOUNT_ROW_EVENT, onMount);
  }, [mountRowAt]);

  useEffect(() => {
    const element = list.current;
    if (!element || mirror) return;
    return attachRowKeys(element.closest<HTMLElement>(".item-page") ?? element, {
      rows: () => latestRows.current,
      scoped: () => rowsOf(store.getState()),
      mount: (key) => mountRowAt((row) => row.key === key),
    });
  }, [rowsOf, mountRowAt, mirror]);

  const zoom = zoomStack.at(-1);
  const activate = useCallback((event: MouseEvent<HTMLDivElement>, selection: SelectionRow | null) => {
    if (!selection) return;
    const target = event.target;
    const element = target instanceof Element ? target : null;
    if (element?.closest(".todo-box, .disclosure, .heading-marker, input, textarea, select, [contenteditable=true], [data-no-select]")) return;
    const state = store.getState();
    if (isDesktop() && (event.metaKey || event.ctrlKey) && !event.shiftKey && !event.altKey) {
      const row = latestEntryRows.current.find((candidate) => candidate.key === selection.key);
      if (!row || (row.kind !== "item" && row.kind !== "text-item") || !canOpenRow(row)) return;
      event.preventDefault();
      event.stopPropagation();
      if (state.selectionHost) state.clearRowSelection();
      openInNewTab(row);
      return;
    }
    if (state.selectionHost || event.shiftKey) {
      if (element?.closest("button") && !element.closest(".item-main")) return;
      if (state.selectionHost && !event.shiftKey && isDesktop()) {
        state.clearRowSelection();
        pointerAnchor.current = selection;
        return;
      }
      event.preventDefault();
      event.stopPropagation();
      if (event.shiftKey) {
        const selectionRows = latestSelectionRows.current;
        const anchor = selectionRows.find((row) => row.key === pointerAnchor.current?.key && sameSelectionHost(row.host, selection.host));
        if (!state.selectionHost) {
          const start = anchor && sameSelectionHost(anchor.host, selection.host) ? anchor : selection;
          state.setRowSelection(start.host, [start.key], start.key);
        } else if (sameSelectionHost(state.selectionHost, selection.host) && !selectionRows.some((row) => row.key === state.selectionPickAnchor && state.selectionRowKeys.includes(row.key) && sameSelectionHost(row.host, selection.host))) {
          state.setRowSelection(selection.host, [selection.key], selection.key);
        }
        store.getState().extendRowSelection(selection, selectionRows);
      }
      else state.toggleSelectionRow(selection);
    } else {
      pointerAnchor.current = selection;
    }
  }, []);
  useEffect(() => {
    if (mirror) return;
    const drawn = rows.filter((row) => drawnFromScreen(row, nodes.get(row.key), layout)).map((row) => row.key);
    (window as { __oriScreen?: unknown }).__oriScreen = { screen: screenOf(scopedRows), drawn };
  }, [rows, nodes, scopedRows, layout, mirror]);
  const renderRow = (row: Row | DraftRow, mounted: boolean) => {
    if (row.kind !== "text-item" && row.kind !== "item") return <RowView key={row.key} row={row} />;
    const selection = selectionHost ? selectionRowFor(row, zoom) : null;
    const hosted = selection !== null && selectionHost !== null && sameSelectionHost(selection.host, selectionHost);
    return (
      <EntryRow
        key={row.key}
        row={row}
        mounted={mounted}
        selected={hosted && selectionRowKeys.includes(selection.key)}
        checkbox={!desktop && hosted}
        cell={grid && isCell(row, editingKey)}
        zoom={zoom}
        activate={activate}
        node={nodes.get(row.key)}
      />
    );
  };

  return (
    <ListRowsContext.Provider value={listRows}>
      <div className="entry-list-host" ref={list}>
        <div className={`entry-list layout-${layout}`} data-component="contents" data-variant={`kind:entries state:${chunks.some((chunk) => chunk.rows.length) ? "ideal" : "empty"}`}>
          {selectionHost ? <SelectionBar rows={selectionRows} pickedRows={pickedRows} visibleRows={scopedRows} /> : null}
          {chunks.map((chunk) => (
            <div key={chunk.id} className="entry-chunk" style={{ "--chunk-rows": chunk.rows.length } as CSSProperties}>
              {chunk.rows.map((row) => renderRow(row, mountedChunks.has(chunk.id)))}
            </div>
          ))}
        </div>
        {commentRows.length ? <section className="comments-section" aria-label="Comments">{commentRows.map((row) => renderRow(row, true))}</section> : null}
      </div>
    </ListRowsContext.Provider>
  );
}

/** One entry row in its wrapper. Memoized, so mounting a chunk of rows costs only the new rows. */
const EntryRow = memo(function EntryRow({ row, mounted, selected, checkbox, cell, zoom, activate, node }: {
  row: Extract<Row, { kind: "text-item" | "item" }>;
  mounted: boolean;
  selected: boolean;
  checkbox: boolean;
  cell: boolean;
  zoom: { directoryPath: string; entryPath: string } | undefined;
  activate: (event: MouseEvent<HTMLDivElement>, selection: SelectionRow | null) => void;
  node: ScreenNode | undefined;
}) {
  if (!mounted) return <div className={`row-with-actions row-unmounted${cell ? " grid-cell" : ""}`} data-entry-path={row.entryPath} data-placeholder-key={row.key} />;
  const selection = selectionRowFor(row, zoom);
  return (
    <div className={`row-with-actions${selected ? " selected" : ""}${cell ? " grid-cell" : ""}`} data-entry-path={row.entryPath} onClickCapture={(event) => activate(event, selection)}>
      <div className="row-with-actions-main"><RowView row={row} node={node} /></div>
      {checkbox && selection ? (
        <label className="selection-checkbox" data-no-gesture data-no-select>
          <input
            type="checkbox"
            checked={selected}
            aria-label={`Select ${rowLabel(row)}`}
            onChange={() => store.getState().toggleSelectionRow(selection)}
          />
        </label>
      ) : null}
    </div>
  );
});

/** A grid's cells; headings and anything with a text editor open take a whole line of it. */
function InlineProperties({ row }: { row: Extract<Row, { kind: "properties" }> }) {
  const path = row.item.path;
  const open = useOriStore((state) => !state.collapsedMetadata[path]);
  const toggleMetadata = useOriStore((state) => state.toggleMetadata);
  return (
    <div className="todo-properties" style={indentStyle(row.depth)}>
      <DrawerSeam open={open} place="inline" onToggle={() => toggleMetadata(path)} />
    </div>
  );
}

/** Cmd or Ctrl-click on a row: a tab in the app with tabs on, otherwise a new browser tab, as a link would. */
function openInNewTab(row: Extract<Row, { kind: "text-item" | "item" }>): void {
  if (panesEnabled || (row.kind === "item" && linksAway(row.item))) {
    intendOpen("tab");
    void runRowAction("item.open", [row]);
    return;
  }
  const heading = row.kind === "item" ? row.item.link?.target : null;
  const url = row.kind === "text-item"
    ? row.headingLevel === null ? addressUrl(row.entryPath) : addressUrl(row.directoryPath, new URLSearchParams({ section: row.entryPath }))
    : heading?.kind === "ori-heading" ? addressUrl(heading.directoryPath, new URLSearchParams({ section: heading.entryPath }))
    : addressUrl(row.item.path);
  window.open(url, "_blank", "noopener");
}

function isCell(row: Extract<Row, { kind: "text-item" | "item" }>, editingKey: string | undefined): boolean {
  return row.kind === "item" || (row.headingLevel === null && row.key !== editingKey);
}

function rowLabel(row: Extract<Row, { kind: "text-item" | "item" }>): string {
  if (row.kind === "item") return row.item.title ?? row.item.name;
  if (row.headingLevel !== null) return parseTextItemHeadingLabel(row.rawText);
  return row.rawText.trim() || "Blank text item";
}

function parseTextItemHeadingLabel(rawText: string): string {
  return rawText.replace(/^\s*#{1,6}\s+/, "").trim() || "Empty heading";
}

function SelectionBar({ rows, pickedRows, visibleRows }: { rows: SelectionRow[]; pickedRows: Row[]; visibleRows: Row[] }) {
  const keys = useOriStore((state) => state.selectionRowKeys);
  const host = useOriStore((state) => state.selectionHost);
  const selected = useOriStore(useShallow((state) => state.selectedRows(rows)));
  const active = selected.filter((row) => host !== null && sameSelectionHost(row.host, host));
  const none = pickedRows.length === 0;
  const origin = { surface: "web.selection-toolbar", target: "selection" } as const;
  const todoActions = sheetActions(["item.complete", "todo.schedule.set"], pickedRows);
  const leading = todoActions.length ? todoActions : sheetActions(["item.copy"], pickedRows);
  const actions: ToolbarAction[] = leading.length
    ? leading.map((action) => ({ label: action.label, icon: action.icon!, run: () => void action.run(origin) }))
    : [{ label: commandName("item.copy"), icon: "copy", disabled: true, run: () => {} }];
  for (const [id, icon] of [["item.move-to", "move"], ["item.remove", "trash"]] as const) {
    const [action] = sheetActions([id], pickedRows);
    actions.push({ label: action ? action.label.replace(/ \d+ selected$/, "") : commandName(id), icon, destructive: id === "item.remove", disabled: !action, run: () => void action?.run(origin) });
  }
  actions.push({ label: "More", icon: "more", compact: true, disabled: none, run: () => openRowActions(pickedRows[0]!, visibleRows) });
  return <SelectionToolbar count={active.length || keys.length} label="Selection actions" onDone={() => void runRowAction("selection.clear", [], {}, origin)} actions={actions} />;
}

const RowView = memo(function RowView({ row, node }: { row: Row | DraftRow; node?: ScreenNode }) {
  const layout = useOriStore((state) => state.layout);
  if ((row.kind === "item" || row.kind === "text-item") && drawnFromScreen(row, node, layout)) return <ScreenRow row={row} node={node!} />;
  switch (row.kind) {
    case "text-item":
      return <TextItemRowView row={row} />;
    case "item":
      if (row.item.type === "comment" || isCommentLink(row.item)) return <CommentRowView row={row} />;
      if (row.content) return <ContentRowView row={row} node={node} />;
      return <ItemTile row={row} />;
    case "draft":
      return <DraftRowView row={row} />;
    case "filtered":
      return (
        <button
          type="button"
          className="row filtered-row"
          data-component="filtered-row"
          data-action="toggle"
          data-row-key={row.key}
          style={indentStyle(row.depth)}
          onClick={() => store.getState().toggleDisclosure(row.collectionPath)}
        >
          <span className="glyph" />
          {row.revealed ? "Hide" : "Show"} {row.count} filtered
        </button>
      );
    case "detail":
      return <div className="row detail-row" style={indentStyle(row.depth)}>{row.label ? <><strong>{row.label}</strong>: </> : null}{row.value}</div>;
    case "field":
    case "field-value":
      return <div className="todo-properties todo-field-row" style={indentStyle(row.depth)}><dl className="properties compact"><FieldRowView row={row} cursor={isFieldRow(row)} /></dl></div>;
    case "properties":
      return <InlineProperties row={row} />;
    case "ghost":
      return (
        <button type="button" className="row ghost-row" data-row-key={row.key} data-component="ghost-row" data-variant={`path:${variantPath(row.directoryPath)}`} data-action="create" style={indentStyle(row.depth)} onClick={() => addInsideDraft(row.directoryPath, row.depth)}>
          <span className="glyph"><Icon name="plus" size={16} /></span>
          {row.label}
        </button>
      );
    case "preview":
      return <div className="row preview-row" data-component="preview" style={indentStyle(row.depth)} onClick={() => { pendingFileLine.path = row.path; pendingFileLine.line = row.number; void openPath(row.path, { physical: true }); }}><span className="preview-line-number">{row.number}</span><code>{row.line || " "}</code></div>;
    case "show-more":
      return <button type="button" className="row show-more-row" style={indentStyle(row.depth)} onClick={() => store.getState().revealFileRows(row.key.replace(/^show-more:/, ""))}>Show {row.count} more lines</button>;
    case "group":
      return (
        <button type="button" className="group-label" data-component="group-heading" data-group-key={row.key} data-action="toggle" style={indentStyle(row.depth)} aria-expanded={!row.collapsed} onClick={() => store.getState().toggleGroup(row.pagePath, row.key)}>
          <span className="fold"><Icon name="expand" size={14} /></span>
          {row.label || "(none)"}
          <span className="count">{row.count}</span>
        </button>
      );
    case "loading":
      return (
        <div className="row loading-row" style={indentStyle(row.depth)}>
          <span className="glyph" />
          Loading…
        </div>
      );
    case "comments-heading":
    case "comment-add":
    case "comments-older":
      return <CommentSectionRowView row={row} />;
    case "expansion-error":
      return (
        <div className="row loading-row expansion-error-row" style={indentStyle(row.depth)} role="alert">
          <span className="glyph" />
          Could not load: {row.message}
          <button type="button" onClick={() => void store.getState().retryExpansion(row.path)}>Retry</button>
        </div>
      );
  }
});
