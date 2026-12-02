import { useEffect, useId, useLayoutEffect, useRef, useState, type KeyboardEvent as ReactKeyboardEvent, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { useDesktop } from "../../lib/desktop";
import { returnFocus } from "../../lib/row-cursor";
import { Icon } from "./Icon";
import { useVisualViewportFrame } from "./viewport";

/**
 * A search with a highlighted result: arrow keys move it, Enter activates it.
 * Results are the `.result` buttons among the children. On phones it is
 * full-screen with the field pinned at the top while results scroll beneath
 * it, down to wherever the keyboard begins, or with `bottom` the field just
 * above the keyboard and results growing up from it; on desktop it is a centered
 * palette over a dimmed page. It renders into the body, since a row's paint
 * containment would otherwise clip and offset it.
 */
export function SearchPanel({
  label,
  caption,
  placeholder,
  query,
  onQuery,
  onClose,
  children,
  component,
  bottom,
}: {
  /** The design component the panel is, for the workbench's inspector. */
  component?: string;
  /** On a phone, the field sits at the bottom above the keyboard and results grow up from it (ORI-177). */
  bottom?: boolean;
  label: string;
  /** What the search is for, when the field alone does not say. */
  caption?: string;
  placeholder: string;
  query: string;
  onQuery(query: string): void;
  onClose(): void;
  children: ReactNode;
}) {
  const panel = useRef<HTMLDivElement>(null);
  const field = useRef<HTMLInputElement>(null);
  const results = useRef<HTMLDivElement>(null);
  const opener = useRef<HTMLElement | null>(null);
  const reveal = useRef(false);
  const id = useId();
  const desktop = useDesktop();
  const [active, setActive] = useState(0);
  useVisualViewportFrame(panel, !desktop);
  useLayoutEffect(() => {
    opener.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    field.current?.focus({ preventScroll: true });
    return () => queueMicrotask(() => returnFocus(opener.current));
  }, []);
  const options = () => Array.from(results.current?.querySelectorAll<HTMLElement>(".result") ?? []);
  useLayoutEffect(() => {
    const all = options();
    const current = Math.min(active, all.length - 1);
    all.forEach((option, index) => {
      option.id = `${id}-${index}`;
      if (index === current) option.setAttribute("aria-current", "true");
      else option.removeAttribute("aria-current");
    });
    if (current >= 0) field.current?.setAttribute("aria-activedescendant", `${id}-${current}`);
    else field.current?.removeAttribute("aria-activedescendant");
    if (reveal.current && current >= 0) {
      reveal.current = false;
      if (current === 0 && results.current) results.current.scrollTop = 0;
      else all[current]?.scrollIntoView({ block: "nearest" });
    }
  });
  const move = (step: number) => {
    const count = options().length;
    if (count === 0) return;
    reveal.current = true;
    setActive((Math.min(active, count - 1) + step + count) % count);
  };
  const trapTab = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    if (event.key !== "Tab") return;
    const focusable = Array.from(panel.current?.querySelectorAll<HTMLElement>("input:not(:disabled), button:not(:disabled), [tabindex='0']") ?? []);
    const first = focusable[0];
    const last = focusable.at(-1);
    if (!first || !last) {
      event.preventDefault();
      field.current?.focus();
    } else if (event.shiftKey && (document.activeElement === first || !panel.current?.contains(document.activeElement))) {
      event.preventDefault();
      last.focus();
    } else if (!event.shiftKey && (document.activeElement === last || !panel.current?.contains(document.activeElement))) {
      event.preventDefault();
      first.focus();
    }
  };
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [onClose]);
  const onFieldKeyDown = (event: ReactKeyboardEvent<HTMLInputElement>) => {
    if (event.nativeEvent.isComposing) return;
    const control = event.ctrlKey && !event.metaKey && !event.altKey && !event.shiftKey;
    if (event.key === "ArrowDown" || (control && event.key === "n")) {
      event.preventDefault();
      move(1);
    } else if (event.key === "ArrowUp" || (control && event.key === "p")) {
      event.preventDefault();
      move(-1);
    } else if (event.key === "Enter") {
      event.preventDefault();
      options()[Math.min(active, options().length - 1)]?.click();
    }
  };

  const atBottom = bottom && !desktop;
  const bar = (
    <header className="search-panel-bar">
      <input
        ref={field}
        className="search-panel-field"
        type="search"
        placeholder={placeholder}
        value={query}
        enterKeyHint="go"
        onChange={(event) => {
          setActive(0);
          onQuery(event.target.value);
        }}
        onKeyDown={onFieldKeyDown}
      />
      {desktop ? null : atBottom ? (
        <button type="button" className="search-panel-close" aria-label="Close search" onClick={onClose}>
          <Icon name="close" size={18} />
        </button>
      ) : (
        <button type="button" className="search-panel-cancel" onClick={onClose}>
          Cancel
        </button>
      )}
    </header>
  );

  return createPortal(
    <div className={desktop ? "search-layer palette" : atBottom ? "search-layer bottom" : "search-layer"} onMouseDown={(event) => { if (desktop && event.target === event.currentTarget) onClose(); }}>
      <div className="search-panel" ref={panel} data-component={component ? `palette ${component}` : "palette"} role="dialog" aria-modal="true" aria-label={label} onKeyDown={trapTab}>
        {atBottom ? null : bar}
        {caption ? <p className="search-panel-caption">{caption}</p> : null}
        <div
          className="search-panel-results"
          ref={results}
          onClick={(event) => { if (atBottom && event.target === event.currentTarget) onClose(); }}
          onMouseMove={(event) => {
            const option = event.target instanceof Element ? event.target.closest<HTMLElement>(".result") : null;
            const index = option ? options().indexOf(option) : -1;
            if (index >= 0 && index !== active) setActive(index);
          }}
        >
          {atBottom ? <div className="search-panel-stack">{children}</div> : children}
        </div>
        {atBottom ? bar : null}
      </div>
    </div>,
    document.body,
  );
}
