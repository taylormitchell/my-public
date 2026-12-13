import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { SheetAnchor, SheetPlacement } from "../ui/BottomSheet";
import { useDesktop } from "../../lib/desktop";
import { phoneMenu, type MoreSection, type PhoneMenu } from "../../lib/phone-menu";
import { captureMenuTrigger, useSheet, type Menu, type Sheet, type SheetAction } from "../../lib/sheet";
import { Icon } from "../ui/Icon";
import { BottomSheet } from "../ui/BottomSheet";
import { ActionMenu } from "./ActionMenu";
import { CommandSection, type Command } from "./CommandRows";
import { CommandSheet } from "./CommandSheet";
import { MoveSheet } from "./MoveSheet";
import { ReminderSheet, ScheduleSheet, StatusSheet } from "./TodoSheets";
import { BlockTimeSheet, LinkEventSheet } from "./CalendarSheets";
import { QuerySheet } from "./QuerySheet";
import { SaveQuerySheet } from "./SaveQuerySheet";
import { NewDatabaseSheet } from "./NewDatabaseSheet";
import { SettingsSheet } from "./SettingsSheet";
import { HelpSheet } from "./HelpSheet";
import { DetailsSheet, LocationSheet } from "./LocationSheet";
import { FacetSheet } from "./FacetSheet";
import { PlaceItemSheet } from "./PlaceItemSheet";
import { BlockedSheet, TodoFieldSheets } from "../todos/TodoFieldSheets";
import { AgentMessageSheet } from "../todos/AgentMessageSheet";
import { AddCommentSheet } from "../comments/AddCommentSheet";
import { store } from "../../lib/api";
import type { CommandSurface } from "../../../client/command-usage";
import { placedItem, useOriStore } from "../../../client/store";

export function SheetHost() {
  const sheet = useSheet((state) => state.sheet);
  const close = useSheet((state) => state.close);
  useEffect(() => {
    const events = ["pointerdown", "click", "contextmenu", "keydown"];
    events.forEach((type) => document.addEventListener(type, captureMenuTrigger, true));
    return () => events.forEach((type) => document.removeEventListener(type, captureMenuTrigger, true));
  }, []);
  if (!sheet) return null;
  return (
    <SheetAnchor.Provider value={sheet.anchor}>
      <SheetPlacement.Provider value={sheet.at}>{sheetContent(sheet, close)}</SheetPlacement.Provider>
    </SheetAnchor.Provider>
  );
}

function sheetContent(sheet: Sheet, close: () => void): ReactNode {
  switch (sheet.kind) {
    case "actions":
      return <ActionSheet key={sheet.title} title={sheet.title} actions={sheet.actions} rowKeys={sheet.rowKeys} phone={sheet.phone} anchor={sheet.anchor} onClose={close} />;
    case "move":
      return <MoveSheet key={`${sheet.operation ?? "move"}:${sheet.paths.join("\u0000")}:${sheet.targetPaths?.join("\u0000") ?? ""}`} paths={sheet.paths} title={sheet.title} operation={sheet.operation} targetPaths={sheet.targetPaths} rows={sheet.rows} />;
    case "place-item":
      return <PlaceItemSheet key={`${sheet.directoryPath}:${sheet.relativeTo ?? ""}:${sheet.position}`} directoryPath={sheet.directoryPath} relativeTo={sheet.relativeTo} position={sheet.position} title={sheet.title} />;
    case "schedule":
      return <ScheduleSheet key={sheet.paths.join("\u0000")} paths={sheet.paths} />;
    case "status":
      return <StatusSheet key={sheet.paths.join("\u0000")} paths={sheet.paths} />;
    case "reminder":
      return <ReminderSheet key={sheet.path} path={sheet.path} />;
    case "block-time":
      return <BlockTimeSheet key={sheet.path} path={sheet.path} />;
    case "link-event":
      return <LinkEventSheet key={sheet.path} path={sheet.path} />;
    case "blocked":
      return <BlockedHost key={sheet.path} path={sheet.path} onClose={close} />;
    case "comment":
      return <AddCommentSheet key={`${sheet.path}:${sheet.about ?? ""}`} path={sheet.path} about={sheet.about} onClose={close} />;
    case "todo-field":
      return <TodoFieldHost key={sheet.path} path={sheet.path} field={sheet.field} onClose={close} />;
    case "agent-message":
      return <AgentMessageHost key={sheet.path} path={sheet.path} onClose={close} />;
    case "query":
      return <QuerySheet key={`${sheet.path}:${sheet.field}`} path={sheet.path} field={sheet.field} />;
    case "save-query":
      return <SaveQuerySheet initialTitle={sheet.title} />;
    case "new-database":
      return <NewDatabaseSheet parentPath={sheet.parentPath} />;
    case "settings":
      return <SettingsSheet />;
    case "visibility":
      return <FacetSheet key={sheet.target} target={sheet.target} />;
    case "facets":
      return <FacetSheet key={`${sheet.target}:${sheet.path ?? ""}`} target={sheet.target} path={sheet.path} />;
    case "help":
      return <HelpSheet />;
    case "location":
      return <LocationSheet route={sheet.route} physical={sheet.physical} onClose={close} />;
    case "details":
      return <DetailsSheet key={sheet.path} path={sheet.path} onClose={close} />;
    case "command":
      return <CommandSheet targets={sheet.targets} />;
  }
}

function BlockedHost({ path, onClose }: { path: string; onClose(): void }) {
  const item = useOriStore((state) => state.itemsByPath[path]);
  const desktop = useDesktop();
  const row = useState(() => desktop ? visibleBlockedRow(path) : null)[0];
  useEffect(() => {
    if (!row) return;
    onClose();
    const editor = row.firstElementChild;
    if (editor instanceof HTMLButtonElement) editor.click();
    else if (editor instanceof HTMLElement) editor.focus();
  }, [row]);
  return item && !row ? <BlockedSheet item={item} onClose={onClose} /> : null;
}

/** The drawer's inline Blocked row for this todo, when one is on screen. */
function visibleBlockedRow(path: string): HTMLElement | null {
  const rows = document.querySelectorAll<HTMLElement>(`[data-blocked-path="${CSS.escape(path)}"]`);
  return Array.from(rows).find((row) => row.offsetParent !== null) ?? null;
}

function TodoFieldHost({ path, field, onClose }: { path: string; field: "assign" | "start" | "link" | "assignee"; onClose(): void }) {
  const item = useOriStore((state) => state.itemsByPath[path]);
  return item ? <TodoFieldSheets item={item} sheet={{ kind: field }} onClose={onClose} onFeedback={(message) => store.getState().setStatus(message)} /> : null;
}

function AgentMessageHost({ path, onClose }: { path: string; onClose(): void }) {
  const item = useOriStore((state) => placedItem(state, path));
  return item ? <AgentMessageSheet item={item} onClose={onClose} /> : null;
}

type ActionSheetProps = { title: string; actions: SheetAction[]; rowKeys?: boolean; phone?: PhoneMenu | string; anchor?: HTMLElement; onClose(): void };

function ActionSheet(props: ActionSheetProps) {
  return useDesktop() ? <ActionMenu {...props} /> : <ActionTray {...props} />;
}

function ActionTray({ title, actions, phone, anchor, onClose }: ActionSheetProps) {
  const [trail, setTrail] = useState<SheetAction[]>([]);
  const [more, setMore] = useState(false);
  const parent = trail.at(-1);
  // Runs inside the tap, so an action may open the keyboard.
  const runCommand = (command: Command, surface: CommandSurface) => {
    onClose();
    void command.run({ surface, submenu: trail.map((level) => level.label).join(" › ") || undefined });
  };
  const run = (action: SheetAction, surface: CommandSurface = "web.sheet.rows") => action.children ? setTrail([...trail, action]) : runCommand(action, surface);
  const row = (action: SheetAction, divider = action.divider) => (
    <button
      key={action.label}
      type="button"
      className={`sheet-action${action.destructive ? " destructive" : ""}${divider ? " divider" : ""}`}
      aria-haspopup={action.children ? "menu" : undefined}
      role={action.checked === undefined ? undefined : "menuitemradio"}
      aria-checked={action.checked}
      onClick={() => run(action)}
    >
      {action.icon ? <Icon name={action.icon} size={18} /> : null}
      <span className="sheet-action-label">{action.label}</span>
      {action.checked ? <Icon name="check" size={18} /> : action.hint ? <span className="sheet-action-hint">{action.hint}</span> : null}
      {action.children ? <Icon name="chevron" size={16} /> : null}
    </button>
  );
  if (!phone || parent) {
    return (
      <BottomSheet title={title} onClose={onClose} anchor={anchor}>
        {parent ? (
          <button type="button" className="sheet-back" autoFocus onClick={() => setTrail(trail.slice(0, -1))}>
            <Icon name="back" size={18} />
            {parent.label}
          </button>
        ) : null}
        <div className="sheet-actions">
          {sections(parent?.children ?? actions).map((section, index) => (
            <div key={index} className="sheet-section">
              {section.map((action, index) => row(action, index > 0 && action.divider))}
            </div>
          ))}
        </div>
      </BottomSheet>
    );
  }
  const sheet = phoneMenu({ actions, phone })!;
  const { strip, rows } = sheet;
  const hasMore = sheet.more.length > 0 || sheet.pinned.length > 0;
  if (more) return <MoreList title={title} sheet={sheet} anchor={anchor} onBack={() => setMore(false)} onRun={(command) => runCommand(command, "web.sheet.more")} onClose={onClose} />;
  const head = (
    <div className="tray-head">
      <div className="tray-title">
        <header className="sheet-title">{title}</header>
      </div>
      {hasMore ? <button type="button" className="tray-more" aria-haspopup="dialog" onClick={() => setMore(true)}>More</button> : null}
    </div>
  );
  return (
    <BottomSheet title={title} onClose={onClose} anchor={anchor} tray head={head} onDragUp={hasMore ? () => setMore(true) : undefined}>
      {rows.length > 0 ? <div className="sheet-section tray-rows">{rows.map((action) => row(action, false))}</div> : null}
      {strip.length > 0 ? (
        <div className="sheet-tiles tray-strip" style={{ gridTemplateColumns: `repeat(${strip.length}, 1fr)` }}>
          {strip.map((action) => (
            <button key={action.label} type="button" className="sheet-tile" aria-pressed={action.current || undefined} onClick={() => { if (!action.current) run(action, "web.sheet.strip"); }}>
              {action.icon ? <Icon name={action.icon} size={22} /> : null}
              <span>{action.label}</span>
            </button>
          ))}
        </div>
      ) : null}
    </BottomSheet>
  );
}

/**
 * Everything the short sheet leaves out, by section. The field stays unfocused
 * so the keyboard waits until it is wanted, and typing also finds what the
 * short sheet shows. Destructive commands stay pinned, whatever is typed.
 */
function MoreList({ title, sheet, anchor, onBack, onRun, onClose }: { title: string; sheet: PhoneMenu; anchor?: HTMLElement; onBack(): void; onRun(command: Command): void; onClose(): void }) {
  const [query, setQuery] = useState("");
  const back = useRef<HTMLButtonElement>(null);
  useLayoutEffect(() => back.current?.focus({ preventScroll: true }), []);
  const { more: listed, pinned } = sheet;
  const menu = [...sheet.strip, ...sheet.rows];
  const typed = query.trim().toLowerCase();
  const matches = (command: Command) => `${command.label} ${"family" in command ? command.family : ""} ${command.aliases ?? ""}`.toLowerCase().includes(typed);
  const found: Command[] = typed ? [...menu, ...listed.flatMap((section) => section.actions)].filter(matches) : [];
  const head = (
    <div className="tray-head">
      <button ref={back} type="button" className="icon-button" aria-label="Back" onClick={onBack}><Icon name="back" size={20} /></button>
      <div className="tray-title"><header className="sheet-title more-title">{title}</header></div>
    </div>
  );
  const foot = pinned.length > 0 ? (
    <div className="more-pinned"><CommandSection commands={pinned} showKeys={false} rowKey={(command) => command.label} onRun={onRun} /></div>
  ) : null;
  return (
    <BottomSheet title={title} onClose={onClose} anchor={anchor} large head={head} foot={foot}>
      <input className="facet-search" type="search" placeholder="Search actions" aria-label="Search actions" enterKeyHint="go" value={query} onChange={(event) => setQuery(event.target.value)} />
      {typed
        ? <CommandSection commands={found} showKeys={false} rowKey={(command) => command.label} onRun={onRun} />
        : listed.map((section: MoreSection, index) => <CommandSection key={index} title={section.title} commands={section.actions} showKeys={false} rowKey={(command) => command.label} onRun={onRun} />)}
      {typed && found.length === 0 ? <p className="search-panel-empty">No matches</p> : null}
    </BottomSheet>
  );
}

/** Splits a list at its dividers. */
function sections(actions: SheetAction[]): SheetAction[][] {
  return actions.reduce<SheetAction[][]>((result, action) => {
    if (action.divider || result.length === 0) result.push([action]);
    else result.at(-1)!.push(action);
    return result;
  }, []);
}
