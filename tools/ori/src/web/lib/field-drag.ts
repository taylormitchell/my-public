import { dropField, dropLink } from "../../client/actions";
import { fieldBase, type FieldBlockRow, type FieldName } from "../../client/fields";
import { store } from "./api";
import { swallowNextClick } from "./gestures";
import { focusRowCursor } from "./row-cursor";

const DRAG_START_PX = 6;

/** The attributes a field row carries so a drag can find the rows it may be dropped among: the fields of its block, or the links of its list. A field's unit is the row or rows it shows, such as Calendar's events. */
export function dragAttributes(row: FieldBlockRow | null): Record<string, string> {
  if (!row) return {};
  const unit = { "data-field-base": fieldBase(row), "data-field-unit": row.name };
  return row.kind === "field-value" && row.name === "links" ? { ...unit, "data-link-field": row.field } : unit;
}

type Unit = { name: string; elements: HTMLElement[] };

/** The units a row may be dropped among: the links of its list, else the fields of its block (ORI-163). */
function unitsOf(row: FieldBlockRow): Unit[] {
  const all = Array.from(document.querySelectorAll<HTMLElement>("[data-field-base]"));
  if (row.kind === "field-value") return all.filter((element) => element.dataset.linkField === row.field).map((element) => ({ name: element.dataset.rowKey!, elements: [element] }));
  const units: Unit[] = [];
  for (const element of all.filter((candidate) => candidate.dataset.fieldBase === fieldBase(row))) {
    const name = element.dataset.fieldUnit!;
    const last = units.at(-1);
    if (last?.name === name) last.elements.push(element);
    else units.push({ name, elements: [element] });
  }
  return units;
}

function boxOf(unit: Unit): DOMRect {
  const rects = unit.elements.map((element) => element.getBoundingClientRect());
  return new DOMRect(rects[0]!.left, rects[0]!.top, rects[0]!.width, rects.at(-1)!.bottom - rects[0]!.top);
}

/**
 * Drag of a field or link row by its handle: the row moves among the fields
 * of its own block, or the links of its own list, and a drop anywhere else
 * does nothing. A field's drop writes the item's field order, a link's the
 * list, each one undo step.
 */
export function beginFieldDrag(down: PointerEvent, row: FieldBlockRow, element: HTMLElement): void {
  if (down.button !== 0) return;
  let dragging = false;
  let ghost: HTMLElement | null = null;
  let units: Unit[] = [];
  let from = -1;
  let gap: number | null = null;
  const grab = { x: down.clientX - element.getBoundingClientRect().left, y: down.clientY - element.getBoundingClientRect().top };
  const indicator = document.createElement("div");
  indicator.className = "drop-indicator";
  indicator.hidden = true;

  const own = () => units[from]!.elements;

  const begin = () => {
    units = unitsOf(row);
    from = units.findIndex((unit) => unit.elements.includes(element));
    if (from < 0) return;
    const rect = element.getBoundingClientRect();
    const clone = element.cloneNode(true);
    if (!(clone instanceof HTMLElement)) return;
    clone.removeAttribute("data-row-key");
    clone.classList.add("drag-ghost");
    clone.style.width = `${rect.width}px`;
    clone.style.left = `${rect.left}px`;
    ghost = clone;
    document.body.append(clone, indicator);
    document.body.classList.add("dragging");
    for (const item of own()) item.classList.add("drag-source");
    dragging = true;
  };

  const update = (x: number, y: number) => {
    if (!ghost) return;
    ghost.style.top = `${y - grab.y}px`;
    const boxes = units.map(boxOf);
    const inside = y >= Math.min(...boxes.map((box) => box.top)) && y <= Math.max(...boxes.map((box) => box.bottom));
    const at = boxes.filter((box) => box.top + box.height / 2 < y).length;
    gap = inside && at !== from && at !== from + 1 ? at : null;
    const target = inside ? boxes[at] ?? boxes.at(-1)! : null;
    if (!target) {
      indicator.hidden = true;
      return;
    }
    const line = boxes[at] ? target.top : target.bottom;
    indicator.hidden = false;
    indicator.style.top = `${line - 1}px`;
    indicator.style.left = `${target.left}px`;
    indicator.style.width = `${target.width}px`;
  };

  const drop = () => {
    if (gap === null) return;
    if (row.kind === "field-value") {
      void dropLink(store, row, gap > from ? gap - 1 : gap).then(() => focusRowCursor(row.key));
      return;
    }
    const names = units.map((unit) => unit.name as FieldName);
    const anchor = gap < units.length ? { name: names[gap]!, position: "above" as const } : { name: names.at(-1)!, position: "below" as const };
    void dropField(store, row, names, anchor).then(() => focusRowCursor(row.key));
  };

  const move = (event: PointerEvent) => {
    if (event.pointerId !== down.pointerId) return;
    if (!dragging && Math.hypot(event.clientX - down.clientX, event.clientY - down.clientY) > DRAG_START_PX) begin();
    if (dragging) update(event.clientX, event.clientY);
  };

  const end = (event: PointerEvent) => {
    if (event.pointerId !== down.pointerId) return;
    window.removeEventListener("pointermove", move);
    window.removeEventListener("pointerup", end);
    window.removeEventListener("pointercancel", end);
    if (!dragging) return;
    swallowNextClick();
    ghost?.remove();
    indicator.remove();
    document.body.classList.remove("dragging");
    for (const item of own()) item.classList.remove("drag-source");
    if (event.type === "pointerup") drop();
  };

  window.addEventListener("pointermove", move);
  window.addEventListener("pointerup", end);
  window.addEventListener("pointercancel", end);
}
