import { createContext, useContext, useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent as ReactKeyboardEvent, type ReactNode } from "react";
import { useSheetDrag } from "./sheet-drag";
import { useVisualViewportFrame } from "./viewport";
import { isMac, useDesktop } from "../../lib/desktop";
import { saveDialogOnKeyDown } from "../../lib/dialog";
import { navigateMenu } from "../../lib/menu-keys";
import { returnFocus } from "../../lib/row-cursor";
import { lastInputWasKeyboard, type Point } from "../../lib/sheet";

/** The control that opened the sheets below it, for desktop popovers. */
export const SheetAnchor = createContext<HTMLElement | undefined>(undefined);

/** The position the sheets below it open at on desktop, when it is known. */
export const SheetPlacement = createContext<Point | undefined>(undefined);

/**
 * PA-23: web phone opens full-screen choosers and bottom sheets with native date inputs; web desktop popovers and centered palettes. Why: ORI-47, ORI-67. Reason: the keyboard covers half a phone.
 *
 * A bottom sheet on touch and narrow screens. On desktop it is a popover at
 * its position or beside its anchor when it has one, and a centered dialog
 * otherwise. A menu is a compact list of items, moved through with the arrow
 * keys, and focuses its first item only when the keyboard opened it.
 */
export function BottomSheet({
  title,
  onClose,
  fullscreen = false,
  menu = false,
  autoFocus = true,
  anchor: anchorProp,
  at: atProp,
  tray = false,
  large = false,
  head,
  foot,
  onDragUp,
  children,
}: {
  title: string;
  onClose(): void;
  fullscreen?: boolean;
  menu?: boolean;
  autoFocus?: boolean;
  anchor?: HTMLElement;
  at?: Point;
  /** A short action sheet: capped at half the screen. */
  tray?: boolean;
  /** Nearly the full height, with room to search. */
  large?: boolean;
  /** Replaces the title line. */
  head?: ReactNode;
  /** Pinned below the scrolling body. */
  foot?: ReactNode;
  onDragUp?(): void;
  children: ReactNode;
}) {
  const layer = useRef<HTMLDivElement>(null);
  const dialog = useRef<HTMLElement>(null);
  const [previousFocus] = useState(() => document.activeElement instanceof HTMLElement ? document.activeElement : null);
  const contextAnchor = useContext(SheetAnchor);
  const contextAt = useContext(SheetPlacement);
  const at = atProp ?? contextAt;
  const anchor = anchorProp ?? (contextAnchor?.isConnected ? contextAnchor : undefined);
  const desktop = useDesktop();
  const popover = (!!anchor || !!at) && desktop && !fullscreen;
  const centered = desktop && !popover;
  useVisualViewportFrame(layer);
  const drag = useSheetDrag(dialog, onClose, onDragUp);
  useLayoutEffect(() => {
    if (!popover || !dialog.current) return;
    const panel = dialog.current;
    const position = () => {
      const rect = anchor?.getBoundingClientRect();
      const body = panel.querySelector<HTMLElement>(".sheet-body");
      const natural = body ? panel.offsetHeight - body.clientHeight + body.scrollHeight : panel.scrollHeight;
      const width = panel.offsetWidth;
      if (at) {
        const height = Math.min(natural, window.innerHeight - 16);
        panel.style.maxHeight = `${window.innerHeight - 16}px`;
        const left = at.x + width > window.innerWidth - 8 ? at.x - width : at.x;
        panel.style.left = `${Math.max(8, Math.min(left, window.innerWidth - width - 8))}px`;
        panel.style.top = `${Math.max(8, Math.min(at.y, window.innerHeight - height - 8))}px`;
        return;
      }
      if (!rect) return;
      const below = window.innerHeight - rect.bottom - 14;
      const above = rect.top - 14;
      const flip = natural > below && above > below;
      panel.style.maxHeight = `${Math.max(80, Math.min(window.innerHeight - 16, flip ? above : below))}px`;
      const height = panel.offsetHeight;
      const alignEnd = menu && !!anchor?.closest(".topbar");
      const left = alignEnd || rect.left + width > window.innerWidth - 8 ? rect.right - width : rect.left;
      const top = flip ? rect.top - height - 6 : rect.bottom + 6;
      panel.style.left = `${Math.max(8, Math.min(left, window.innerWidth - width - 8))}px`;
      panel.style.top = `${Math.max(8, Math.min(top, window.innerHeight - height - 8))}px`;
    };
    const onScroll = (event: Event) => {
      if (event.target instanceof Node && panel.contains(event.target)) return;
      position();
    };
    position();
    const observer = new ResizeObserver(position);
    observer.observe(panel);
    window.addEventListener("resize", position);
    window.addEventListener("scroll", onScroll, true);
    return () => {
      observer.disconnect();
      window.removeEventListener("resize", position);
      window.removeEventListener("scroll", onScroll, true);
      panel.style.left = "";
      panel.style.top = "";
      panel.style.maxHeight = "";
    };
  }, [popover, anchor, at]);
  useLayoutEffect(() => {
    if (!desktop) return;
    const hint = isMac() ? "⌘↵" : "Ctrl+Enter";
    dialog.current?.querySelectorAll<HTMLElement>("[data-dialog-save]").forEach((button) => { button.title = `${button.textContent} (${hint})`; });
  });
  useLayoutEffect(() => {
    const opener = anchor ?? previousFocus;
    if (autoFocus) {
      const first = dialog.current?.querySelector<HTMLElement>("[data-autofocus]") ?? dialog.current?.querySelector<HTMLElement>("button:not(:disabled), input:not(:disabled), textarea:not(:disabled), select:not(:disabled), [tabindex='0']");
      // On a phone a focused field raises the keyboard over the form, so it waits for a tap.
      const typing = !desktop && !!first?.matches("input, textarea, select");
      const target = (menu && !lastInputWasKeyboard()) || typing ? null : first;
      if (!typing || !dialog.current?.contains(document.activeElement)) (target ?? dialog.current)?.focus({ preventScroll: true });
    }
    return () => {
      queueMicrotask(() => returnFocus(opener));
    };
  }, []);
  const onKeyDown = (event: ReactKeyboardEvent<HTMLElement>) => {
    if (saveDialogOnKeyDown(event)) return;
    if (menu && !event.defaultPrevented && dialog.current) {
      const items = Array.from(dialog.current.querySelectorAll<HTMLElement>("button.sheet-action:not(:disabled)"));
      if (navigateMenu(event, items)) return;
    }
    if (event.key !== "Tab" || event.defaultPrevented) return;
    const focusable = Array.from(dialog.current?.querySelectorAll<HTMLElement>("button:not(:disabled), input:not(:disabled), textarea:not(:disabled), select:not(:disabled), [tabindex='0']") ?? [])
      .filter((element) => element.getAttribute("aria-hidden") !== "true");
    const first = focusable[0];
    const last = focusable.at(-1);
    if (!first || !last) {
      event.preventDefault();
      dialog.current?.focus();
    } else if (event.shiftKey && (document.activeElement === first || !dialog.current?.contains(document.activeElement))) {
      event.preventDefault();
      last.focus();
    } else if (!event.shiftKey && (document.activeElement === last || !dialog.current?.contains(document.activeElement))) {
      event.preventDefault();
      first.focus();
    }
  };
  useEffect(() => {
    const root = document.documentElement;
    const previous = root.style.overflow;
    root.style.overflow = "hidden";
    return () => {
      root.style.overflow = previous;
    };
  }, []);
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [onClose]);

  return (
    <div className={`sheet-layer${popover ? " popover-layer" : centered ? " dialog-layer" : ""}${menu && desktop ? " menu-layer" : ""}`} ref={layer}>
      <div className="sheet-backdrop" onClick={onClose} />
        <section className={`sheet${fullscreen ? " fullscreen" : ""}${tray ? " tray" : ""}${large ? " large" : ""}`} ref={dialog} role="dialog" aria-modal="true" aria-label={title} tabIndex={-1} onKeyDown={onKeyDown}>
        <div className="sheet-handle" {...(desktop || fullscreen ? {} : drag)}>
          <div className="sheet-grabber" />
          {head ?? <header className="sheet-title">{title}</header>}
        </div>
        <div className="sheet-body">{children}</div>
        {foot}
      </section>
    </div>
  );
}
