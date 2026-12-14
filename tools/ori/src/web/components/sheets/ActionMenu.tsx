import { createContext, useContext, useLayoutEffect, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import { BottomSheet } from "../ui/BottomSheet";
import { Icon } from "../ui/Icon";
import { lastInputWasKeyboard, rememberMenuPlacement, type SheetAction } from "../../lib/sheet";
import { navigateMenu } from "../../lib/menu-keys";
import { actionKeys } from "../../lib/commands";

const ITEMS = "[role=menuitem]:not(:disabled), [role=menuitemradio]:not(:disabled)";
const HOVER_OPEN_MS = 120;
const HOVER_SWITCH_MS = 260;

/** The desktop presentation of an action sheet: a menu at the pointer with flyout submenus. */
/** Whether label-based row key hints apply: true for row and selection menus, whose keys act on the row cursor. */
const RowKeys = createContext(false);

export function ActionMenu({ title, actions, rowKeys = false, anchor, onClose }: { title: string; actions: SheetAction[]; rowKeys?: boolean; anchor?: HTMLElement; onClose(): void }) {
  const root = useRef<HTMLDivElement>(null);
  const run = (action: SheetAction, submenu?: string) => {
    const panel = root.current?.closest<HTMLElement>(".sheet");
    if (panel) {
      const rect = panel.getBoundingClientRect();
      rememberMenuPlacement({ x: rect.left, y: rect.top });
    }
    onClose();
    void action.run({ surface: "web.menu", submenu });
  };
  return (
    <BottomSheet title={title} head={false} onClose={onClose} anchor={anchor} menu autoFocus={false}>
      <div ref={root}>
        <RowKeys.Provider value={rowKeys}>
          <MenuLevel label={title} actions={actions} depth={0} focusFirst={false} run={run} onBack={onClose} />
        </RowKeys.Provider>
      </div>
    </BottomSheet>
  );
}

function MenuLevel({ label, actions, depth, focusFirst, run, onBack }: { label: string; actions: SheetAction[]; depth: number; focusFirst: boolean; run(action: SheetAction, submenu?: string): void; onBack(): void }) {
  const list = useRef<HTMLDivElement>(null);
  const items = useRef(new Map<string, HTMLElement>());
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const [open, setOpen] = useState<{ label: string; byKeyboard: boolean } | null>(null);
  const opened = open ? actions.find((action) => action.label === open.label) : undefined;

  useLayoutEffect(() => {
    if (focusFirst || (depth === 0 && lastInputWasKeyboard())) list.current?.querySelector<HTMLElement>(ITEMS)?.focus({ preventScroll: true });
    else if (depth === 0) list.current?.focus({ preventScroll: true });
    return () => clearTimeout(timer.current);
  }, []);

  const focused = () => actions.find((action) => items.current.get(action.label) === document.activeElement);
  const openSubmenu = (action: SheetAction, byKeyboard: boolean) => {
    clearTimeout(timer.current);
    setOpen({ label: action.label, byKeyboard });
  };
  const closeSubmenu = () => {
    clearTimeout(timer.current);
    setOpen(null);
  };
  const hover = (action: SheetAction) => {
    const element = items.current.get(action.label);
    if (element && document.activeElement !== element) element.focus({ preventScroll: true });
    if (action.children ? open?.label === action.label : open === null) return;
    clearTimeout(timer.current);
    timer.current = setTimeout(() => setOpen(action.children ? { label: action.label, byKeyboard: false } : null), action.children && open === null ? HOVER_OPEN_MS : HOVER_SWITCH_MS);
  };
  const onKeyDown = (event: KeyboardEvent<HTMLElement>) => {
    const action = focused();
    switch (event.key) {
      case "ArrowRight":
        if (action?.children) {
          event.preventDefault();
          event.stopPropagation();
          openSubmenu(action, true);
        }
        return;
      case "ArrowLeft":
      case "Escape":
        if (depth === 0) return;
        event.preventDefault();
        event.stopPropagation();
        onBack();
        return;
      case "Tab":
        event.preventDefault();
        return;
    }
    const entries = Array.from(list.current?.querySelectorAll<HTMLElement>(ITEMS) ?? []);
    if (navigateMenu(event, entries)) {
      event.stopPropagation();
      closeSubmenu();
    }
  };

  const back = () => {
    const parent = opened && items.current.get(opened.label);
    closeSubmenu();
    parent?.focus({ preventScroll: true });
  };
  const rows: ReactNode[] = actions.map((action, index) => (
    <div key={action.label} className="menu-entry">
      {index > 0 && action.divider ? <div className="menu-separator" role="separator" /> : null}
      <button
        type="button"
        role={action.checked === undefined ? "menuitem" : "menuitemradio"}
        aria-checked={action.checked}
        tabIndex={-1}
        ref={(element) => {
          if (element) items.current.set(action.label, element);
          else items.current.delete(action.label);
        }}
        data-label={action.label}
        data-component={action.component}
        className={`sheet-action menu-item${action.destructive ? " destructive" : ""}`}
        aria-haspopup={action.children ? "menu" : undefined}
        aria-expanded={action.children ? open?.label === action.label : undefined}
        onMouseMove={() => hover(action)}
        onClick={(event) => {
          if (action.children) openSubmenu(action, event.detail === 0);
          else run(action);
        }}
      >
        {action.icon ? <Icon name={action.icon} size={16} /> : <span className="menu-item-icon" />}
        <span className="sheet-action-label">{action.label}</span>
        {action.checked ? <Icon name="check" size={16} /> : action.hint && action.id !== "item.message-assignee" ? <span className="sheet-action-hint">{action.hint}</span> : <MenuKeys action={action} />}
        {action.children ? <Icon name="chevron" size={14} /> : null}
      </button>
    </div>
  ));
  return (
    <>
      <div ref={list} className="menu-list" data-component="contextual-menu" role="menu" aria-label={label} tabIndex={-1} onKeyDown={onKeyDown}>
        {rows}
      </div>
      {opened?.children ? (
        <Flyout parent={items.current.get(opened.label)} onEnter={() => clearTimeout(timer.current)}>
          <MenuLevel label={opened.label} actions={opened.children} depth={depth + 1} focusFirst={open!.byKeyboard} run={(action, submenu) => run(action, submenu ? `${opened.label} › ${submenu}` : opened.label)} onBack={back} />
        </Flyout>
      ) : null}
    </>
  );
}

function MenuKeys({ action }: { action: SheetAction }) {
  const rowKeys = useContext(RowKeys);
  const keys = action.keys ?? (rowKeys ? actionKeys(action.id) : undefined);
  return keys ? <kbd className="menu-keys" aria-hidden="true">{keys}</kbd> : null;
}

function Flyout({ parent, onEnter, children }: { parent: HTMLElement | undefined; onEnter(): void; children: ReactNode }) {
  const panel = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const element = panel.current;
    if (!element || !parent) return;
    const place = () => {
      const rect = parent.getBoundingClientRect();
      const width = element.offsetWidth;
      const height = element.offsetHeight;
      const left = rect.right + width + 4 > window.innerWidth - 8 ? rect.left - width + 2 : rect.right - 2;
      element.style.left = `${Math.max(8, left)}px`;
      element.style.top = `${Math.max(8, Math.min(rect.top - 7, window.innerHeight - height - 8))}px`;
    };
    place();
    window.addEventListener("resize", place);
    return () => window.removeEventListener("resize", place);
  }, [parent]);
  return (
    <div ref={panel} className="menu-flyout" onMouseEnter={onEnter}>
      {children}
    </div>
  );
}
