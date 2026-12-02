import { useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent, type ReactNode, type RefObject } from "react";
import type { OriItem } from "../../../client/types";
import { itemLabel } from "../../lib/item";
import { LinkGlyph } from "./InlineText";
import { targetPath, useLinkCandidates } from "../sheets/PlaceItemSheet";
import { caretPoint } from "./row-keys";
import { isDesktop } from "../../lib/desktop";

const MAX_QUERY = 60;
const POPOVER_WIDTH = 320;

type Trigger = { start: number; token: "@" | "[[" | "" };

/** Whether the shortcut that inserts an item link at the caret was pressed. */
export function isInsertLinkKey(event: { key: string; metaKey: boolean; ctrlKey: boolean; shiftKey: boolean; altKey: boolean }): boolean {
  return (event.metaKey || event.ctrlKey) && event.shiftKey && !event.altKey && event.key.toLowerCase() === "k";
}

/**
 * Item-link insertion for a text editor: typing `@` after whitespace or `[[`, or the insert-link
 * shortcut, opens a picker at the caret. Choosing splices `[[path]]` over the trigger and query.
 * `place` writes the new text into the editor and puts the caret at the given offset.
 */
export function useInlineLinkPicker({ field, text, place }: {
  field: RefObject<HTMLTextAreaElement | HTMLInputElement | null>;
  text: string;
  place: (text: string, caret: number) => void;
}) {
  const [trigger, setTrigger] = useState<Trigger | null>(null);
  const [caret, setCaret] = useState(0);
  const keys = useRef<(event: KeyboardEvent<HTMLTextAreaElement | HTMLInputElement>) => boolean>(() => false);

  const query = trigger ? text.slice(trigger.start + trigger.token.length, caret) : "";

  const validate = (element: HTMLTextAreaElement | HTMLInputElement, current: Trigger | null) => {
    const end = element.selectionStart ?? 0;
    if (!current || element.selectionEnd !== end) return null;
    const from = current.start + current.token.length;
    const typed = element.value.slice(from, end);
    const intact = element.value.startsWith(current.token, current.start);
    return end >= from && intact && typed.length <= MAX_QUERY && !/[\n\]]/.test(typed) ? end : null;
  };

  const sync = (element: HTMLTextAreaElement | HTMLInputElement, current: Trigger | null) => {
    const end = validate(element, current);
    if (end === null) setTrigger(null);
    else setCaret(end);
  };

  return {
    onChange(element: HTMLTextAreaElement | HTMLInputElement) {
      const end = element.selectionStart ?? 0;
      const value = element.value;
      const inserted = value.length === text.length + 1 && value.slice(0, end - 1) + value.slice(end) === text;
      if (inserted && value[end - 1] === "@" && (end === 1 || /\s/.test(value[end - 2]!))) {
        setTrigger({ start: end - 1, token: "@" });
        setCaret(end);
      } else if (inserted && value.slice(end - 2, end) === "[[") {
        setTrigger({ start: end - 2, token: "[[" });
        setCaret(end);
      } else sync(element, trigger);
    },
    onSelect: (element: HTMLTextAreaElement | HTMLInputElement) => { if (trigger) sync(element, trigger); },
    onKeyDown(event: KeyboardEvent<HTMLTextAreaElement | HTMLInputElement>): boolean {
      if (trigger && keys.current(event)) return true;
      if (!isInsertLinkKey(event)) return false;
      event.preventDefault();
      const end = event.currentTarget.selectionStart ?? 0;
      setTrigger({ start: end, token: "" });
      setCaret(end);
      return true;
    },
    element: trigger ? (
      <InlinePicker
        field={field}
        text={text}
        trigger={trigger}
        caret={caret}
        query={query}
        keys={keys}
        close={() => setTrigger(null)}
        place={place}
      />
    ) : null as ReactNode,
  };
}

function InlinePicker({ field, text, trigger, caret, query, keys, close, place }: {
  field: RefObject<HTMLTextAreaElement | HTMLInputElement | null>;
  text: string;
  trigger: Trigger;
  caret: number;
  query: string;
  keys: RefObject<(event: KeyboardEvent<HTMLTextAreaElement | HTMLInputElement>) => boolean>;
  close: () => void;
  place: (text: string, caret: number) => void;
}) {
  const desktop = isDesktop();
  const items = useLinkCandidates(query).slice(0, desktop ? 8 : 5);
  const [index, setIndex] = useState(0);
  const active = Math.min(index, items.length - 1);
  const list = useRef<HTMLDivElement>(null);
  const [position, setPosition] = useState<{ left: number; top: number } | null>(null);

  useEffect(() => setIndex(0), [query]);

  useLayoutEffect(() => {
    const element = field.current;
    const row = element?.closest<HTMLElement>(".row, .page-title-row");
    if (!element || !row || !desktop) return;
    const point = caretPoint(element, trigger.start);
    const box = row.getBoundingClientRect();
    const lineHeight = parseFloat(getComputedStyle(element).lineHeight) || 24;
    const left = Math.max(0, Math.min(element.getBoundingClientRect().left - box.left, box.width - POPOVER_WIDTH));
    setPosition({ left, top: point.y - box.top + lineHeight });
  }, [trigger.start, desktop]);

  useEffect(() => {
    list.current?.querySelector('[aria-selected="true"]')?.scrollIntoView({ block: "nearest" });
  }, [active, items.length]);

  const choose = (item: OriItem) => {
    const path = targetPath(item);
    if (!path) return;
    const link = `[[${path}]]`;
    const after = text.slice(caret);
    const rest = trigger.token === "[[" && after.startsWith("]]") ? after.slice(2) : after;
    place(text.slice(0, trigger.start) + link + rest, trigger.start + link.length);
    close();
  };

  keys.current = (event) => {
    if (event.nativeEvent.isComposing) return false;
    if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      close();
      return true;
    }
    const plain = !event.metaKey && !event.ctrlKey && !event.altKey && !event.shiftKey;
    if (!items.length || !plain) return false;
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      setIndex((active + (event.key === "ArrowDown" ? 1 : -1) + items.length) % items.length);
      return true;
    }
    if (event.key === "Enter" || event.key === "Tab") {
      event.preventDefault();
      choose(items[active]!);
      return true;
    }
    return false;
  };

  return (
    <div
      ref={list}
      className={`link-picker${position ? " anchored" : ""}`}
      role="listbox"
      aria-label="Link to an item"
      data-no-gesture
      style={position ? { left: position.left, top: position.top, width: POPOVER_WIDTH } : undefined}
      onPointerDown={(event) => event.preventDefault()}
    >
      {items.map((item, position) => (
        <button
          key={item.path}
          type="button"
          role="option"
          aria-selected={position === active}
          className="link-option"
          onPointerMove={() => setIndex(position)}
          onClick={() => choose(item)}
        >
          <LinkGlyph item={item} />
          <span className="link-option-title">{itemLabel(item, undefined)}</span>
          <span className="link-option-path">/{targetPath(item)}</span>
        </button>
      ))}
      {items.length === 0 ? <p className="link-picker-empty">{query ? "No matching items" : "Type to search items"}</p> : null}
    </div>
  );
}
