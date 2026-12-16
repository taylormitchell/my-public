import { resolveDrop, type DropRow, type DropTarget } from "../../client/view";
import { isFieldRow } from "../../client/fields";
import { isContainer, isEntryRow, type EntryRow, type ItemRow, type Row } from "../../client/rows";

/** Sideways travel that changes a dragged row's depth by one level. */
const DEPTH_STEP_PX = 32;
const LONG_PRESS_MS = 380;
const TOUCH_SLOP_PX = 8;
const DRAG_START_PX = 6;
const AUTOSCROLL_EDGE_PX = 72;

/**
 * A drag along one flat order, such as a query's manual order: no nesting,
 * and the drop is a gap between two of `keys`, which include the dragged row.
 */
export type FlatDrag = {
  keys: string[];
  /** Drops outside the span of `keys` are not allowed, as across query groups. */
  confined: boolean;
  drop(gap: { above: string | null; below: string | null }): void;
  /**
   * Dropping into a container row instead of a gap: what it would do, or null
   * where it would change nothing. `changed` asks for another look once
   * something the answer needs has loaded.
   */
  into?(target: ItemRow, changed: () => void): FlatInto | null;
};

/** A drop into a container row. A `label` means it links, and names what it does. */
export type FlatInto = { label: string | null; drop(): void };

type Options = {
  rows(): Row[];
  /** The rows a dragged row may land between. */
  candidates(row: Row): DropRow[];
  pagePath(): string;
  /** A held row that was released without moving. */
  onHold(row: Row): void;
  onDrop(row: EntryRow, target: DropTarget): void;
  /** The keys of the rows a drag of `row` carries: the selection it belongs to, or itself. */
  carried(row: Row): string[];
  /** Whether Alt-dragging the row may place a link to what it shows. */
  canLink(row: Row): boolean;
  onLink(row: Row, target: DropTarget): void;
  /** The flat order a row drags along instead of its listing, if any. */
  flatDrag(row: Row): FlatDrag | null;
  /** The rows are cells of a grid, so a drop is between cells or onto a container, never at a depth. */
  grid(): boolean;
  /** The rows are cards in the columns of a Kanban board (`[data-kanban-column]`), each led by its heading (`[data-kanban-head]`). */
  board(): boolean;
};

type Placement =
  | { kind: "listing"; row: Row; candidates: DropRow[]; target: DropTarget | null }
  | {
    kind: "flat";
    order: FlatDrag;
    candidates: string[];
    gap: { above: string | null; below: string | null } | null;
    into: { row: ItemRow; drop: FlatInto } | null;
  };

type Drag = {
  row: Row;
  ghost: HTMLElement;
  grabOffsetX: number;
  grabOffsetY: number;
  elements: Map<string, HTMLElement>;
  placement: Placement;
  /** The drop places a link instead of moving; Alt toggles it unless the row cannot move. */
  linking: boolean;
  canMove: boolean;
  canLink: boolean;
  source: HTMLElement[];
  /** The dragged row and its visible contents, which it cannot be dropped into. */
  sourceKeys: Set<string>;
  /** On a board, the row heads a column, so it moves between columns with everything in it. */
  column: boolean;
};

/**
 * Row gestures for a list: press and hold to open a row's actions, or hold
 * and move to drag it. On touch, a press that moves before the hold fires is
 * a scroll and is left alone; once held, scrolling is suppressed so the
 * finger drags. A mouse drags as soon as it moves, and right-click holds.
 * Moving sideways while dragging changes the depth, so a row can be dropped
 * into the folder above it. A row with a flat order, such as a query result,
 * moves along that order, and moving sideways drops it into the container
 * above when its order says what that does. Holding Alt while dragging places a link to
 * the row's item instead of moving it, so any row showing an item can be
 * linked anywhere else in the list.
 */
export class RowGestures {
  private press: {
    pointerId: number;
    pointerType: string;
    row: Row;
    element: HTMLElement;
    startX: number;
    startY: number;
    held: boolean;
    timer: number | null;
  } | null = null;
  private drag: Drag | null = null;
  private pointer = { x: 0, y: 0 };
  private alt = false;
  private frame: number | null = null;
  private readonly indicator: HTMLElement;

  constructor(
    private readonly container: HTMLElement,
    private readonly options: Options,
  ) {
    this.indicator = document.createElement("div");
    this.indicator.className = "drop-indicator";
    this.indicator.dataset.component = "placement-intent";
    this.indicator.hidden = true;
    document.body.append(this.indicator);
    container.addEventListener("pointerdown", this.onPointerDown);
    container.addEventListener("contextmenu", this.onContextMenu);
  }

  destroy(): void {
    this.end();
    this.indicator.remove();
    this.container.removeEventListener("pointerdown", this.onPointerDown);
    this.container.removeEventListener("contextmenu", this.onContextMenu);
  }

  private rowFor(element: Element | null, fields = false): { row: Row; element: HTMLElement } | null {
    const rowElement = element?.closest<HTMLElement>("[data-row-key]");
    const key = rowElement?.dataset.rowKey;
    if (!rowElement || !key || !this.container.contains(rowElement)) return null;
    const row = this.options.rows().find((candidate) => candidate.key === key);
    return row && row.kind !== "filtered" && (fields || !isFieldRow(row)) ? { row, element: rowElement } : null;
  }

  private onPointerDown = (event: PointerEvent) => {
    if (event.button !== 0 || this.press) return;
    if (!(event.target instanceof Element)) return;
    if (event.target.closest("textarea, input, select, [data-no-gesture]")) return;
    if (event.pointerType !== "mouse" && event.target.closest("[data-no-touch-gesture]")) return;
    const hit = this.rowFor(event.target);
    if (!hit) return;
    this.press = {
      pointerId: event.pointerId,
      pointerType: event.pointerType,
      row: hit.row,
      element: hit.element,
      startX: event.clientX,
      startY: event.clientY,
      held: false,
      timer:
        event.pointerType === "mouse"
          ? null
          : window.setTimeout(() => this.hold(), LONG_PRESS_MS),
    };
    this.pointer = { x: event.clientX, y: event.clientY };
    this.alt = event.altKey;
    window.addEventListener("pointermove", this.onPointerMove);
    window.addEventListener("keydown", this.onModifier);
    window.addEventListener("keyup", this.onModifier);
    window.addEventListener("pointerup", this.onPointerUp);
    window.addEventListener("pointercancel", this.onPointerCancel);
    document.addEventListener("touchmove", this.onTouchMove, { passive: false });
  };

  private hold(): void {
    const press = this.press;
    if (!press) return;
    press.timer = null;
    press.held = true;
    press.startX = this.pointer.x;
    press.startY = this.pointer.y;
    press.element.classList.add("row-held");
    navigator.vibrate?.(8);
  }

  private onPointerMove = (event: PointerEvent) => {
    const press = this.press;
    if (!press || event.pointerId !== press.pointerId) return;
    this.pointer = { x: event.clientX, y: event.clientY };
    this.setAlt(event.altKey);
    const distance = Math.hypot(event.clientX - press.startX, event.clientY - press.startY);
    if (this.drag) {
      this.schedule();
      return;
    }
    const canDrag = press.held || press.pointerType === "mouse";
    if (!canDrag) {
      if (distance > TOUCH_SLOP_PX) this.end();
      return;
    }
    if (distance > DRAG_START_PX) this.beginDrag();
  };

  private onPointerUp = (event: PointerEvent) => {
    const press = this.press;
    if (!press || event.pointerId !== press.pointerId) return;
    const drag = this.drag;
    if (drag || press.held) swallowNextClick();
    this.end();
    if (drag?.placement.kind === "listing" && drag.placement.target) {
      if (drag.linking) this.options.onLink(drag.placement.row, drag.placement.target);
      else if (isEntryRow(drag.placement.row)) this.options.onDrop(drag.placement.row, drag.placement.target);
    }
    else if (drag?.placement.kind === "flat" && drag.placement.into) drag.placement.into.drop.drop();
    else if (drag?.placement.kind === "flat" && drag.placement.gap) drag.placement.order.drop(drag.placement.gap);
    else if (!drag && press.held) this.options.onHold(press.row);
  };

  private onPointerCancel = () => this.end();

  private onModifier = (event: KeyboardEvent) => {
    if (event.key !== "Alt") return;
    if (this.drag) event.preventDefault();
    this.setAlt(event.type === "keydown");
  };

  private setAlt(alt: boolean): void {
    if (alt === this.alt) return;
    this.alt = alt;
    const drag = this.drag;
    if (!drag || drag.placement.kind !== "listing") return;
    const linking = drag.canLink && (alt || !drag.canMove);
    if (linking === drag.linking) return;
    drag.linking = linking;
    this.showMode(drag);
    this.schedule();
  }

  private showMode(drag: Drag): void {
    drag.ghost.classList.toggle("drag-linking", drag.linking);
    document.body.classList.toggle("linking", drag.linking);
    for (const element of drag.source) element.classList.toggle("drag-source", !drag.linking);
  }

  private onTouchMove = (event: TouchEvent) => {
    if (this.press?.held || this.drag) event.preventDefault();
  };

  private onContextMenu = (event: MouseEvent) => {
    if (!(event.target instanceof Element)) return;
    // A control with a menu of its own opens it instead of the row's.
    if (event.target.closest("textarea, input, [data-own-menu]")) return;
    event.preventDefault();
    // Touch long-presses also raise contextmenu; the hold timer handles those.
    if (this.press && this.press.pointerType !== "mouse") return;
    const hit = this.rowFor(event.target, true);
    if (hit) this.options.onHold(hit.row);
  };

  private beginDrag(): void {
    const press = this.press;
    if (!press) return;
    const row = press.row;
    const canLink = this.options.canLink(row);
    const linking = this.alt && canLink;
    const flat = this.options.flatDrag(row);
    const order = linking ? null : flat;
    const canMove = !flat && isEntryRow(row);
    if (!order && !canMove && !linking) return;
    const rows = this.options.rows();
    const elements = new Map<string, HTMLElement>();
    this.collectElements(elements);
    const placement: Placement | null = order
      ? { kind: "flat", order, candidates: order.keys.filter((key) => key !== row.key && elements.has(key)), gap: null, into: null }
      : { kind: "listing", row, candidates: this.options.candidates(row), target: null };
    if (!placement) return;
    const rect = press.element.getBoundingClientRect();
    const ghost = press.element.cloneNode(true);
    if (!(ghost instanceof HTMLElement)) return;
    ghost.classList.remove("row-held");
    ghost.classList.add("drag-ghost");
    ghost.dataset.linkLabel = "Link";
    const carried = new Set(this.options.carried(row));
    if (carried.size > 1) ghost.dataset.count = `${carried.size} items`;
    ghost.style.width = `${rect.width}px`;
    ghost.style.left = `${rect.left}px`;
    document.body.append(ghost);
    press.element.classList.remove("row-held");
    // The carried rows and their visible contents dim in place while they move.
    const source: HTMLElement[] = [];
    const sourceKeys = new Set<string>();
    let carriedDepth: number | null = null;
    for (const candidate of rows) {
      if (carriedDepth !== null && candidate.depth <= carriedDepth) carriedDepth = null;
      if (carriedDepth === null && carried.has(candidate.key)) carriedDepth = candidate.depth;
      if (carriedDepth === null) continue;
      sourceKeys.add(candidate.key);
      const element = elements.get(candidate.key);
      if (element) source.push(element);
    }
    document.body.classList.add("dragging");
    this.drag = {
      row,
      ghost,
      grabOffsetX: this.pointer.x - rect.left,
      grabOffsetY: this.pointer.y - rect.top,
      elements,
      placement,
      linking,
      canMove,
      canLink: canLink && placement.kind === "listing",
      source,
      sourceKeys,
      column: press.element.closest("[data-kanban-head]") !== null,
    };
    this.showMode(this.drag);
    this.update();
  }

  /** The row and group heading elements by key; a row still waiting to mount is stood in for by its placeholder. */
  private collectElements(elements: Map<string, HTMLElement>): void {
    for (const element of this.container.querySelectorAll<HTMLElement>("[data-row-key], [data-placeholder-key], [data-group-key]")) {
      const key = element.dataset.rowKey ?? element.dataset.placeholderKey ?? element.dataset.groupKey;
      if (key) elements.set(key, element);
    }
  }

  private schedule(): void {
    if (this.frame !== null) return;
    this.frame = requestAnimationFrame(() => {
      this.frame = null;
      this.update();
    });
  }

  private update(): void {
    const drag = this.drag;
    const press = this.press;
    if (!drag || !press) return;
    const { x, y } = this.pointer;
    if (this.container.querySelector(".row-unmounted")) this.collectElements(drag.elements);
    drag.ghost.style.top = `${y - drag.grabOffsetY}px`;
    const grid = this.options.grid();
    const board = this.options.board();
    if (grid || board) drag.ghost.style.left = `${x - drag.grabOffsetX}px`;
    const placement = drag.placement;
    if (board) {
      this.updateBoard(drag, placement, x, y);
      this.autoScroll(y);
      this.autoScrollBoard(x);
      return;
    }
    if (placement.kind === "flat") {
      this.updateFlat(drag, placement, x, y);
      this.autoScroll(y);
      return;
    }
    if (grid) {
      this.updateGrid(drag, placement, x, y);
      this.autoScroll(y);
      return;
    }

    const rects = placement.candidates.map((row) => drag.elements.get(row.key)?.getBoundingClientRect());
    const gap = gapAt(rects, y);
    let requestedDepth = drag.row.depth + Math.trunc((x - press.startX) / DEPTH_STEP_PX);
    const above = placement.candidates[gap - 1];
    const below = placement.candidates[gap];
    const aboveRect = rects[gap - 1];
    const belowRect = rects[gap];
    const nearAbove = aboveRect && Math.abs(y - aboveRect.bottom) <= Math.min(8, aboveRect.height / 4);
    const nearBelow = belowRect && Math.abs(y - belowRect.top) <= Math.min(8, belowRect.height / 4);
    if (nearAbove || nearBelow) {
      requestedDepth = Math.min(above?.depth ?? below?.depth ?? 0, below?.depth ?? above?.depth ?? 0);
    }
    const target = resolveDrop(placement.candidates, gap, requestedDepth, this.options.pagePath());
    placement.target = target;

    for (const element of drag.elements.values()) element.classList.remove("drop-into");
    const into = target.into ? drag.elements.get(target.into.key) : null;
    if (into && target.into && !target.into.expanded) {
      into.classList.add("drop-into");
      this.indicator.hidden = true;
    } else {
      this.showIndicator(rects[gap - 1], rects[gap], target.depth);
    }
    this.autoScroll(y);
  }

  /** Over the middle of a container's cell the drop goes inside it; anywhere else, between two cells. */
  private updateGrid(drag: Drag, placement: Extract<Placement, { kind: "listing" }>, x: number, y: number): void {
    for (const element of drag.elements.values()) element.classList.remove("drop-into");
    const rects = placement.candidates.map((row) => drag.elements.get(row.key)?.getBoundingClientRect());
    const over = rects.findIndex((rect) => rect && x >= rect.left && x <= rect.right && y >= rect.top && y <= rect.bottom);
    const cell = placement.candidates[over];
    const rect = rects[over];
    if (cell?.container && rect && Math.abs(x - (rect.left + rect.width / 2)) < rect.width / 4) {
      placement.target = { parentPath: cell.path, position: "end", depth: 0, into: { key: cell.key, path: cell.path, expanded: cell.expanded } };
      drag.elements.get(cell.key)?.classList.add("drop-into");
      this.indicator.hidden = true;
      return;
    }
    const gap = gridGapAt(rects, x, y);
    placement.target = resolveDrop(placement.candidates, gap, 0, this.options.pagePath());
    this.showGridIndicator(rects[gap - 1], rects[gap]);
  }

  /**
   * On a board a card drops into the column under the pointer, below its heading, and a column's heading drops
   * between columns, before the heading of the column it is left of, or after the last column's section.
   */
  private updateBoard(drag: Drag, placement: Placement, x: number, y: number): void {
    for (const element of drag.elements.values()) element.classList.remove("drop-into");
    const keys = placement.kind === "flat" ? placement.candidates : placement.candidates.map((row) => row.key);
    const elements = keys.map((key) => drag.elements.get(key));
    const columnOf = (element: HTMLElement | undefined) => element?.closest<HTMLElement>("[data-kanban-column]") ?? null;
    const isHead = (element: HTMLElement | undefined) => element?.closest("[data-kanban-head]") != null;
    if (drag.column) {
      const heads = keys.flatMap((_, index) => isHead(elements[index]) ? [index] : []);
      const next = heads.find((index) => {
        const rect = columnOf(elements[index])?.getBoundingClientRect();
        return rect !== undefined && rect.left + rect.width / 2 > x;
      });
      const last = heads.at(-1);
      const anchor = next ?? last;
      if (anchor === undefined) return this.hideDrop(placement);
      const position = next === undefined ? "below" : "above";
      if (placement.kind === "flat") placement.gap = position === "above" ? { above: null, below: keys[anchor]! } : { above: keys[anchor]!, below: null };
      else {
        const row = placement.candidates[anchor]!;
        placement.target = { parentPath: row.directoryPath, relativeTo: row.entryPath, position, depth: 0, into: null };
      }
      const rect = columnOf(elements[anchor])!.getBoundingClientRect();
      this.showBar(position === "above" ? rect.left - 7 : rect.right + 5, rect.top, rect.height);
      return;
    }
    const columns = [...new Set(elements.map(columnOf).filter((column) => column !== null))];
    const distance = (column: HTMLElement) => {
      const rect = column.getBoundingClientRect();
      return x < rect.left ? rect.left - x : x > rect.right ? x - rect.right : 0;
    };
    const column = columns.sort((a, b) => distance(a) - distance(b))[0];
    if (!column) return this.hideDrop(placement);
    const members = keys.flatMap((_, index) => columnOf(elements[index]) === column ? [index] : []);
    const cards = members.filter((index) => !isHead(elements[index]));
    const first = cards[0] ?? members.at(-1)! + 1;
    const gap = first + cards.filter((index) => {
      const rect = elements[index]!.getBoundingClientRect();
      return rect.top + rect.height / 2 < y;
    }).length;
    if (placement.kind === "flat") placement.gap = { above: keys[gap - 1] ?? null, below: keys[gap] ?? null };
    else placement.target = resolveDrop(placement.candidates, gap, 0, this.options.pagePath());
    const above = members.includes(gap - 1) ? elements[gap - 1]?.getBoundingClientRect() : undefined;
    const below = cards.includes(gap) ? elements[gap]?.getBoundingClientRect() : undefined;
    const rect = column.getBoundingClientRect();
    const lineY = below ? below.top - 3 : above ? above.bottom + 3 : rect.top;
    this.indicator.hidden = false;
    this.indicator.style.top = `${lineY - 1}px`;
    this.indicator.style.left = `${rect.left + 8}px`;
    this.indicator.style.width = `${rect.width - 16}px`;
    this.indicator.style.height = "";
  }

  private hideDrop(placement: Placement): void {
    if (placement.kind === "flat") placement.gap = null;
    else placement.target = null;
    this.indicator.hidden = true;
  }

  private showBar(left: number, top: number, height: number): void {
    this.indicator.hidden = false;
    this.indicator.style.top = `${top}px`;
    this.indicator.style.left = `${left - 1}px`;
    this.indicator.style.width = "3px";
    this.indicator.style.height = `${height}px`;
  }

  /** A board scrolls sideways while a drag nears its left or right edge. */
  private autoScrollBoard(x: number): void {
    const board = this.container.querySelector<HTMLElement>(".kanban-board");
    if (!board) return;
    const rect = board.getBoundingClientRect();
    const speed = x < rect.left + AUTOSCROLL_EDGE_PX ? -Math.ceil((rect.left + AUTOSCROLL_EDGE_PX - x) / 4) : x > rect.right - AUTOSCROLL_EDGE_PX ? Math.ceil((x - (rect.right - AUTOSCROLL_EDGE_PX)) / 4) : 0;
    if (speed === 0) return;
    const before = board.scrollLeft;
    board.scrollLeft += speed;
    if (board.scrollLeft !== before) this.schedule();
  }

  private updateFlat(drag: Drag, placement: Extract<Placement, { kind: "flat" }>, x: number, y: number): void {
    for (const element of drag.elements.values()) element.classList.remove("drop-into");
    placement.into = this.flatInto(drag, placement, x, y);
    const linking = placement.into?.drop.label != null;
    drag.ghost.dataset.linkLabel = placement.into?.drop.label ?? "Link";
    if (linking !== drag.linking) {
      drag.linking = linking;
      this.showMode(drag);
    }
    if (placement.into) {
      drag.elements.get(placement.into.row.key)?.classList.add("drop-into");
      placement.gap = null;
      this.indicator.hidden = true;
      return;
    }
    const span = placement.order.keys.flatMap((key) => {
      const rect = drag.elements.get(key)?.getBoundingClientRect();
      return rect ? [rect] : [];
    });
    const inside = span.length > 0 && y >= Math.min(...span.map((rect) => rect.top)) && y <= Math.max(...span.map((rect) => rect.bottom));
    if (placement.order.confined && !inside) {
      placement.gap = null;
      this.indicator.hidden = true;
      return;
    }
    const rects = placement.candidates.map((key) => drag.elements.get(key)?.getBoundingClientRect());
    const grid = this.options.grid();
    const gap = grid ? gridGapAt(rects, x, y) : gapAt(rects, y);
    placement.gap = { above: placement.candidates[gap - 1] ?? null, below: placement.candidates[gap] ?? null };
    if (grid) this.showGridIndicator(rects[gap - 1], rects[gap]);
    else this.showIndicator(rects[gap - 1], rects[gap], drag.row.depth);
  }

  /**
   * The container a flat drag drops into, as a listing drag nests: in a list,
   * the container row above the pointer once it has moved a level sideways,
   * away from that row's edges; in a grid, over the middle of a container's cell.
   */
  private flatInto(drag: Drag, placement: Extract<Placement, { kind: "flat" }>, x: number, y: number): { row: ItemRow; drop: FlatInto } | null {
    const press = this.press;
    if (!placement.order.into || !press) return null;
    const rows = this.options.rows().filter((row) => (row.kind === "item" || row.kind === "text-item") && !drag.sourceKeys.has(row.key) && drag.elements.has(row.key));
    const rects = rows.map((row) => drag.elements.get(row.key)!.getBoundingClientRect());
    let target: Row | undefined;
    if (this.options.grid()) {
      const over = rects.findIndex((rect) => x >= rect.left && x <= rect.right && y >= rect.top && y <= rect.bottom);
      const rect = rects[over];
      if (rect && Math.abs(x - (rect.left + rect.width / 2)) < rect.width / 4) target = rows[over];
    } else {
      const gap = gapAt(rects, y);
      const aboveRect = rects[gap - 1];
      const belowRect = rects[gap];
      const nearAbove = aboveRect && Math.abs(y - aboveRect.bottom) <= Math.min(8, aboveRect.height / 4);
      const nearBelow = belowRect && Math.abs(y - belowRect.top) <= Math.min(8, belowRect.height / 4);
      const depth = drag.row.depth + Math.trunc((x - press.startX) / DEPTH_STEP_PX);
      const above = rows[gap - 1];
      if (above && !nearAbove && !nearBelow && depth > above.depth) target = above;
    }
    if (target?.kind !== "item" || !isContainer(target.item)) return null;
    const drop = placement.order.into(target, () => this.schedule());
    return drop ? { row: target, drop } : null;
  }

  private showIndicator(above: DOMRect | undefined, below: DOMRect | undefined, depth: number): void {
    const listRect = this.container.getBoundingClientRect();
    const lineY = below ? below.top : above ? above.bottom : listRect.top;
    const style = getComputedStyle(this.container);
    const left = listRect.left + parseFloat(style.getPropertyValue("--row-pad")) + depth * parseFloat(style.getPropertyValue("--indent"));
    this.indicator.hidden = false;
    this.indicator.style.top = `${lineY - 1}px`;
    this.indicator.style.left = `${left}px`;
    this.indicator.style.width = `${Math.max(40, listRect.right - left - 12)}px`;
    this.indicator.style.height = "";
  }

  /** A vertical bar between two cells of a line, or at the edge of the line's end. */
  private showGridIndicator(above: DOMRect | undefined, below: DOMRect | undefined): void {
    const cell = below ?? above;
    if (!cell) {
      this.indicator.hidden = true;
      return;
    }
    const sameLine = above && below && above.top < below.bottom && below.top < above.bottom;
    const edge = sameLine ? (above.right + below.left) / 2 : below ? below.left - 3 : cell.right + 3;
    this.indicator.hidden = false;
    this.indicator.style.top = `${cell.top}px`;
    this.indicator.style.left = `${edge - 1}px`;
    this.indicator.style.width = "3px";
    this.indicator.style.height = `${cell.height}px`;
  }

  private autoScroll(y: number): void {
    const speed =
      y < AUTOSCROLL_EDGE_PX
        ? -Math.ceil((AUTOSCROLL_EDGE_PX - y) / 4)
        : y > window.innerHeight - AUTOSCROLL_EDGE_PX
          ? Math.ceil((y - (window.innerHeight - AUTOSCROLL_EDGE_PX)) / 4)
          : 0;
    if (speed === 0) return;
    const before = window.scrollY;
    window.scrollBy(0, speed);
    if (window.scrollY !== before) this.schedule();
  }

  private end(): void {
    const press = this.press;
    if (press?.timer) window.clearTimeout(press.timer);
    press?.element.classList.remove("row-held");
    if (this.drag) {
      this.drag.ghost.remove();
      for (const element of this.drag.elements.values()) {
        element.classList.remove("drag-source", "drop-into");
      }
      document.body.classList.remove("dragging", "linking");
      this.drag = null;
    }
    if (this.frame !== null) cancelAnimationFrame(this.frame);
    this.frame = null;
    this.indicator.hidden = true;
    this.press = null;
    window.removeEventListener("pointermove", this.onPointerMove);
    window.removeEventListener("pointerup", this.onPointerUp);
    window.removeEventListener("pointercancel", this.onPointerCancel);
    window.removeEventListener("keydown", this.onModifier);
    window.removeEventListener("keyup", this.onModifier);
    document.removeEventListener("touchmove", this.onTouchMove);
  }
}

const BAND_START_PX = 4;
const BAND_IGNORED =
  "button, a, input, textarea, select, label, summary, h1, h2, h3, p, span, svg, img, code, pre, [contenteditable], [data-no-gesture], [role=dialog], [role=toolbar], [role=menu], .row, .row-with-actions, .topbar, .add-button, nav, aside";

/**
 * Rubber-band selection for a mouse: press on empty space and drag to draw a
 * rectangle; `select` receives the row elements of `container` it touches,
 * live. A press on empty space without a drag only calls `clear`.
 */
export class RubberBand {
  private press: { pointerId: number; pageX: number; pageY: number; active: boolean; keys: string } | null = null;
  private pointer = { x: 0, y: 0 };
  private frame: number | null = null;
  private box: HTMLElement | null = null;

  constructor(
    private readonly container: HTMLElement,
    private readonly options: {
      enabled(): boolean;
      clear(): void;
      select(rows: HTMLElement[]): void;
    },
  ) {
    document.addEventListener("pointerdown", this.onPointerDown);
  }

  destroy(): void {
    this.end();
    document.removeEventListener("pointerdown", this.onPointerDown);
  }

  private onPointerDown = (event: PointerEvent) => {
    if (event.button !== 0 || event.pointerType !== "mouse" || this.press || !this.options.enabled()) return;
    if (!(event.target instanceof Element) || event.target.closest(BAND_IGNORED)) return;
    if (document.querySelector("[role=dialog]")) return;
    const root = document.documentElement;
    if (event.clientX >= root.clientWidth || event.clientY >= root.clientHeight) return;
    if (!event.shiftKey && !event.metaKey && !event.ctrlKey) this.options.clear();
    this.press = { pointerId: event.pointerId, pageX: event.pageX, pageY: event.pageY, active: false, keys: "" };
    this.pointer = { x: event.clientX, y: event.clientY };
    window.addEventListener("pointermove", this.onPointerMove);
    window.addEventListener("pointerup", this.onPointerEnd);
    window.addEventListener("pointercancel", this.onPointerEnd);
    window.addEventListener("scroll", this.schedule);
  };

  private onPointerMove = (event: PointerEvent) => {
    const press = this.press;
    if (!press || event.pointerId !== press.pointerId) return;
    this.pointer = { x: event.clientX, y: event.clientY };
    if (!press.active) {
      if (Math.hypot(event.pageX - press.pageX, event.pageY - press.pageY) < BAND_START_PX) return;
      press.active = true;
      this.box = document.createElement("div");
      this.box.className = "rubber-band";
      document.body.append(this.box);
      document.body.classList.add("rubber-banding");
    }
    this.schedule();
  };

  private onPointerEnd = (event: PointerEvent) => {
    if (this.press && event.pointerId === this.press.pointerId) this.end();
  };

  private schedule = () => {
    if (this.frame !== null) return;
    this.frame = requestAnimationFrame(() => {
      this.frame = null;
      this.update();
    });
  };

  private update(): void {
    const press = this.press;
    const box = this.box;
    if (!press || !box) return;
    const left = Math.min(press.pageX - window.scrollX, this.pointer.x);
    const top = Math.min(press.pageY - window.scrollY, this.pointer.y);
    const right = Math.max(press.pageX - window.scrollX, this.pointer.x);
    const bottom = Math.max(press.pageY - window.scrollY, this.pointer.y);
    Object.assign(box.style, { left: `${left}px`, top: `${top}px`, width: `${right - left}px`, height: `${bottom - top}px` });
    const hit = Array.from(this.container.querySelectorAll<HTMLElement>("[data-row-key]")).filter((element) => {
      const rect = element.getBoundingClientRect();
      return rect.height > 0 && rect.left < right && rect.right > left && rect.top < bottom && rect.bottom > top;
    });
    const keys = hit.map((element) => element.dataset.rowKey).join("\n");
    if (keys !== press.keys) {
      press.keys = keys;
      this.options.select(hit);
    }
    const y = this.pointer.y;
    const speed =
      y < AUTOSCROLL_EDGE_PX
        ? -Math.ceil((AUTOSCROLL_EDGE_PX - y) / 4)
        : y > window.innerHeight - AUTOSCROLL_EDGE_PX
          ? Math.ceil((y - (window.innerHeight - AUTOSCROLL_EDGE_PX)) / 4)
          : 0;
    if (speed !== 0) window.scrollBy(0, speed);
  }

  private end(): void {
    if (this.frame !== null) cancelAnimationFrame(this.frame);
    this.frame = null;
    this.box?.remove();
    this.box = null;
    document.body.classList.remove("rubber-banding");
    if (this.press?.active) swallowNextClick();
    this.press = null;
    window.removeEventListener("pointermove", this.onPointerMove);
    window.removeEventListener("pointerup", this.onPointerEnd);
    window.removeEventListener("pointercancel", this.onPointerEnd);
    window.removeEventListener("scroll", this.schedule);
  }
}

/** The gap a pointer at `y` points to: how many rows' midpoints lie above it. */
export function gapAt(rects: Array<DOMRect | undefined>, y: number): number {
  let gap = 0;
  for (const rect of rects) {
    if (rect && rect.top + rect.height / 2 < y) gap++;
  }
  return gap;
}

/** The same for a grid read line by line: how many cells come before the pointer. */
function gridGapAt(rects: Array<DOMRect | undefined>, x: number, y: number): number {
  let gap = 0;
  for (const rect of rects) {
    if (rect && (rect.bottom < y || (rect.top <= y && rect.left + rect.width / 2 < x))) gap++;
  }
  return gap;
}

/**
 * The click a browser sends after a held or dragged press belongs to the
 * gesture. It lands wherever the finger lifted, which may already be the
 * sheet the gesture opened, so it is swallowed before reaching anything.
 */
export function swallowNextClick(): void {
  const swallow = (event: MouseEvent) => {
    event.preventDefault();
    event.stopPropagation();
  };
  window.addEventListener("click", swallow, { capture: true, once: true });
  window.setTimeout(() => window.removeEventListener("click", swallow, { capture: true }), 400);
}

let heldPress: { x: number; y: number; timer: number; held: boolean } | null = null;

function cancelHeldPress(): void {
  if (heldPress) window.clearTimeout(heldPress.timer);
  heldPress = null;
}

/**
 * Press-and-hold and right-click handlers for a single element that is not
 * part of a draggable list. Only one press is tracked at a time, so the
 * handlers can be recreated on every render.
 */
export function longPress(onHold: () => void) {
  return {
    onPointerDown: (event: { pointerType: string; button: number; clientX: number; clientY: number }) => {
      if (event.pointerType === "mouse" || event.button !== 0) return;
      cancelHeldPress();
      const press = { x: event.clientX, y: event.clientY, held: false, timer: 0 };
      press.timer = window.setTimeout(() => {
        press.held = true;
        navigator.vibrate?.(8);
        onHold();
      }, LONG_PRESS_MS);
      heldPress = press;
    },
    onPointerMove: (event: { clientX: number; clientY: number }) => {
      if (heldPress && Math.hypot(event.clientX - heldPress.x, event.clientY - heldPress.y) > TOUCH_SLOP_PX) cancelHeldPress();
    },
    onPointerUp: () => {
      if (heldPress?.held) swallowNextClick();
      cancelHeldPress();
    },
    onPointerCancel: cancelHeldPress,
    onContextMenu: (event: { preventDefault(): void }) => {
      event.preventDefault();
      if (!heldPress) onHold();
    },
  };
}
