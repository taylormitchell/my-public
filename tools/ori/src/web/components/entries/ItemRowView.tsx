import { useRef, useState, type KeyboardEvent, type MouseEvent, type ReactNode } from "react";
import { runRowAction } from "../../lib/actions";
import { displayTitle, itemSession, type OriItem } from "../../../client/types";
import { useOriStore } from "../../../client/store";
import { store } from "../../lib/api";
import { useCompose } from "../../lib/compose";
import { isFlatLayout } from "../../../shared/layout";
import { canOpenRow, canRenameRow, linksAway, openExternalUri, openSession, renameValue } from "../../lib/item";
import { AgentActionsMenu } from "../todos/AgentMenu";
import { runMainAgentAction } from "../../lib/agent-actions";
import type { Chip, ChipAction, ChipKind, ItemRow } from "../../../client/rows";
import { useSheet } from "../../lib/sheet";
import { longPress } from "../../lib/gestures";
import { useDesktop } from "../../lib/desktop";
import { keepKeyboardOpen } from "../../lib/keyboard";
import { caretFromPoint, TitleText } from "./InlineText";
import { Icon } from "../ui/Icon";
import { TypeIcon } from "../ui/ItemShape";
import { SessionStateShape } from "../ui/SessionStateShape";
import { TodoStateShape } from "../ui/TodoStateShape";
import { itemState } from "../../../client/view";

function chipAction(open: () => void, title: string, label = title) {
  return {
    role: "link",
    tabIndex: 0,
    title,
    "aria-label": label,
    "data-no-select": true,
    "data-no-gesture": true,
    onClick: (event: MouseEvent) => {
      event.stopPropagation();
      open();
    },
    onKeyDown: (event: KeyboardEvent) => {
      if (event.key !== "Enter" && event.key !== " ") return;
      event.preventDefault();
      event.stopPropagation();
      open();
    },
  } as const;
}

import { firstChildPlacement } from "../../../client/drafts";
import { indentStyle, useListRows } from "./list";
import { RenameField } from "./RenameField";
import { draftInsertion } from "../../lib/row-actions";
import { remoteFilePath } from "../../../shared/remote-file";
import { RowGutter } from "./RowGutter";
import { variantFormat, variantPath, variantType } from "../../lib/components";

export function ItemRowView({ row }: { row: ItemRow }) {
  const caret = useCompose((state) => (state.editing?.key === row.key ? state.editing.caret : null));
  const item = row.item;
  const deferred = row.todo?.deferred ?? false;
  const listRows = useListRows();
  const desktop = useDesktop();
  const flat = useOriStore((state) => isFlatLayout(state.layout));
  const firstChild = caret !== null ? firstChildPlacement(row, listRows()[listRows().findIndex((candidate) => candidate.key === row.key) + 1]) : undefined;
  const editable = canRenameRow(row);
  const openable = canOpenRow(row);
  const title = displayTitle(item);
  const kind = row.symlink ? "symlink" : item.link ? "link" : variantType(item.type);
  const startEditing = (event: MouseEvent) => {
    keepKeyboardOpen();
    useCompose.getState().edit(row.key, event.detail === 0 ? renameValue(item).length : caretFromPoint(event.clientX, event.clientY, renameValue(item).length));
  };
  const iconOpens = desktop && openable && item.type !== "todo";
  return (
    <div
      className={`row item type-${item.type}${deferred ? " deferred" : ""}${desktop ? openable ? " openable" : " readonly" : ""}`}
      data-row-key={row.key}
      data-component="item"
      data-variant={`type:${kind} placement:${row.resultParent === undefined ? "placed" : "result"} path:${variantPath(row.entryPath)}`}
      data-action={caret === null && openable ? "item.open" : undefined}
      style={indentStyle(row.depth)}
      onClick={caret === null && openable ? (event) => {
        if (event.target instanceof Element && event.target.closest("button, a, input, [role=link], [data-no-select]")) return;
        void runRowAction("item.open", [row]);
      } : undefined}
    >
      <RowGutter row={row} />
      <ItemGlyph row={row} desktop={desktop} opens={iconOpens} flat={flat} />
      {caret !== null ? (
        <RenameField
          item={item}
          // A symlinked todo shows its target's title, so that is what gets renamed.
          path={row.symlink && item.type !== "todo" ? row.entryPath : item.path}
          editKey={row.key}
          caret={caret}
          className="rename-field"
          point={draftInsertion(row, "below")}
          firstChild={firstChild}
        />
      ) : desktop ? (
        <div className="item-main desktop-main">
          {editable ? (
            <button type="button" className={`item-title ${item.type === "todo" ? "todo-title" : "row-title"}`} data-component="label" data-variant={`type:${kind}`} data-action="rename" aria-label={item.type === "todo" ? `Edit title ${title}` : `Rename ${title}`} onClick={(event) => {
              event.stopPropagation();
              if (clickedTitleText(event)) startEditing(event);
              else if (openable) void runRowAction("item.open", [row]);
            }}>
              <span data-raw-start={0}>{item.type === "todo" && item.title ? <TitleText title={item.title} /> : title}</span>
            </button>
          ) : (
            <span className="item-title" data-component="label" data-variant={`type:${kind}`}>{title}</span>
          )}
          <DesktopRowSummary row={row} title={title} iconOpens={iconOpens} openable={openable && !linksAway(item)} />
        </div>
      ) : item.type === "todo" ? (
        <div className="item-main todo-main">
          <button type="button" className="todo-open" aria-label={`Open ${title}`} onClick={() => void runRowAction("item.open", [row])} />
          <button type="button" className="item-title todo-title" data-component="label" data-variant={`type:${kind}`} tabIndex={-1} aria-hidden="true" onClick={() => void runRowAction("item.open", [row])}>
            <span data-raw-start={0}>{item.type === "todo" && item.title ? <TitleText title={item.title} /> : title}</span>
          </button>
          <PhoneChips row={row} meta />
        </div>
      ) : (
        <button type="button" className="item-main" onClick={() => void runRowAction("item.open", [row])}>
          <span className="item-title" data-component="label" data-variant={`type:${kind}`}>{title}</span>
          <PhoneChips row={row} meta interactive={false} />
        </button>
      )}
      {!flat && (item.type === "todo" ? caret === null && (desktop || item.hasChildren || row.expanded) : desktop) && row.expandable ? (
        <button
          type="button"
          data-component="disclosure"
          data-action="toggle"
          className={`glyph disclosure trailing-disclosure${row.expanded ? " open" : ""}${item.hasChildren || item.type !== "todo" ? " has-children" : ""}`}
          aria-label={`${row.expanded ? "Collapse" : "Expand"} ${displayTitle(item)}`}
          aria-expanded={row.expanded}
          onClick={() => void store.getState().toggleExpand(row.key, item.path)}
        ><Icon name="chevron" size={16} /></button>
      ) : null}
    </div>
  );
}

/** Whether a click on a title's button landed on the title's words, or came from the keyboard, rather than the space the button fills around them. */
export function clickedTitleText(event: MouseEvent): boolean {
  return event.detail === 0 || (event.target instanceof Element && event.target.closest("[data-raw-start]") !== null);
}

export function TodoBox({ item }: { item: OriItem }) {
  const { display: state, agent, title } = itemState(item).todo!;
  const done = state === "done" || state === "closed";
  const button = useRef<HTMLButtonElement>(null);
  const hold = longPress(() => useSheet.getState().open({ kind: "status", paths: [item.path], anchor: button.current ?? undefined }));
  return (
    <button
      ref={button}
      type="button"
      className={`glyph todo-box state-${state}${agent ? ` agent-${agent}` : ""}`}
      data-component="glyph"
      data-variant={`type:todo state:${agent ? `agent-${agent}` : state}`}
      data-action="todo.toggle"
      aria-label={`${done ? "Reopen" : "Complete"} ${displayTitle(item)}`}
      aria-pressed={done}
      title={title}
      data-no-touch-gesture
      onClick={() => void store.getState().toggleTodo(item.path)}
      onPointerDown={hold.onPointerDown}
      onPointerMove={hold.onPointerMove}
      onPointerUp={hold.onPointerUp}
      onPointerCancel={hold.onPointerCancel}
      onContextMenuCapture={(event) => {
        event.stopPropagation();
        hold.onContextMenu(event);
      }}
    >
      <TodoStateShape state={state} agent={agent} />
    </button>
  );
}

/** The row's one glyph: a todo's checkbox, a folder's disclosure, or a type icon. On desktop every disclosure sits in the gutter instead and the glyph is always the type icon. */
export function ItemGlyph({ row, desktop, opens, flat }: { row: ItemRow; desktop: boolean; opens: boolean; flat: boolean }) {
  const item = row.item;
  if (item.type === "todo") return <TodoBox item={item} />;
  if (row.expandable && !desktop && !flat) {
    return (
      <button
        type="button"
        data-component="disclosure"
        data-action="toggle"
        className={`glyph disclosure${row.expanded ? " open" : ""}`}
        aria-label={`${row.expanded ? "Collapse" : "Expand"} ${displayTitle(item)}`}
        aria-expanded={row.expanded}
        onClick={() => void store.getState().toggleExpand(row.key, item.path)}
      >
        <Icon name="chevron" size={16} />
      </button>
    );
  }
  const icon =
    item.type === "folder"
      ? desktop || flat ? "folder" : "chevron"
      : remoteFilePath(item.link?.uri ?? "")
        ? "cloud"
        : item.type === "link" || item.type === "symlink"
        ? "link"
        : "file";
  const { signal, activity } = itemState(item);
  const shape = signal ? <SessionStateShape signal={signal} /> : <TypeIcon item={item} name={icon} size={17} />;
  if (opens) {
    return (
      <button
        type="button"
        className="glyph type-icon open-icon"
        data-component="glyph"
        data-variant={`type:${variantType(item.type)}`}
        data-action="item.open"
        title={activity}
        tabIndex={-1}
        aria-label={`Open ${displayTitle(item)}`}
        data-no-select
        onClick={(event) => {
          event.stopPropagation();
          void runRowAction("item.open", [row]);
        }}
      >
        {shape}
      </button>
    );
  }
  return (
    <span className="glyph type-icon" data-component="glyph" data-variant={`type:${variantType(item.type)}`} aria-hidden="true" title={activity}>
      {shape}
    </span>
  );
}

type ItemChips = { standing: ReactNode[]; quiet: ReactNode[] };

/** What clicking a chip does, as `ori-view` decided it. */
function runChip(item: OriItem, action: ChipAction): void {
  switch (action.kind) {
    case "url": return openExternalUri(action.url);
    case "session": {
      const link = item[action.field];
      if (link) openSession(link);
      return;
    }
    case "agent": {
      const link = itemSession(item);
      return link ? runMainAgentAction(item) : openExternalUri(action.url);
    }
    case "reveal": return void import("../../lib/location").then(({ revealInFolder }) => revealInFolder(action.path));
  }
}

function chipProps(item: OriItem, chip: Chip, interactive = true) {
  return chip.action && interactive ? chipAction(() => runChip(item, chip.action!), chip.title ?? chip.label!, chip.label) : { title: chip.title };
}

const chipClass: Record<ChipKind, string> = {
  error: "chip error-state",
  reply: "chip reply",
  review: "chip review",
  overdue: "chip overdue",
  schedule: "chip",
  blocked: "chip blocked",
  waiting: "chip blocked",
  url: "chip url-chip",
  away: "chip url-chip",
  agent: "chip agent-link",
  symlink: "chip symlink-chip",
  result: "chip query-result",
};

/** One chip as `ori-view` describes it (PRE-04): its look comes from its kind. */
function ChipView({ item, chip, interactive = true }: { item: OriItem; chip: Chip; interactive?: boolean }) {
  if (chip.kind === "agent") return <AgentChip item={item} chip={chip} />;
  const className = `${chipClass[chip.kind]}${chip.kind === "review" && chip.action ? " linked" : ""}`;
  return (
    <span data-component="chip" data-variant={`kind:${chip.kind}${chip.kind === "schedule" || chip.kind === "overdue" ? ` format:${variantFormat(chip.text)}` : ""}`} data-action={chip.action && interactive ? "open" : undefined} className={className} {...(chip.kind === "error" ? { role: "note" } : {})} {...chipProps(item, chip, interactive)}>
      {chip.kind === "reply" ? <Icon name="reply" size={12} />
        : chip.kind === "review" ? <span className="state-dot" />
        : chip.kind === "blocked" ? <Icon name="blocked" size={12} />
        : chip.kind === "waiting" ? <Icon name="later" size={12} />
        : chip.kind === "url" || chip.kind === "away" ? <Icon name="link" size={12} />
        : chip.kind === "symlink" ? <><Icon name="chain" size={12} />{" "}</>
        : chip.kind === "result" ? <><Icon name="query" size={12} />{" "}</>
        : null}
      {chip.kind === "symlink" || chip.kind === "result" ? <span className="chip-label">{chip.text}</span>
        : chip.kind === "error" || chip.kind === "schedule" || chip.kind === "overdue" ? chip.text
        : chip.text ? <span className="chip-text">{chip.text}</span> : null}
      {chip.repeat ? <Icon name="repeat" size={12} /> : null}
      {chip.kind === "review" && chip.action ? <Icon name="link" size={12} /> : null}
    </span>
  );
}

/**
 * The chips a phone row shows (PRE-04): an agent's reply the owner has not read (AGT-02), and an overdue schedule.
 * Clicking the reply opens the session, as the Assignee field does. A phone's non-todo row is itself a button that opens the session, so its chips are only labels.
 */
export function PhoneChips({ row, meta = false, interactive = true }: { row: ItemRow; meta?: boolean; interactive?: boolean }) {
  const shown = row.chips?.filter((chip) => chip.kind === "reply" || chip.kind === "overdue") ?? [];
  if (!shown.length) return null;
  const chips = shown.map((chip) => <ChipView key={chip.kind} item={row.item} chip={chip} interactive={interactive} />);
  return meta ? <span className="item-meta">{chips}</span> : <>{chips}</>;
}

/**
 * A todo's robot chip, for its assignee. Clicking it does what clicking the Assignee field does, the agent's main action, and its secondary action opens the agent's actions menu without the assignment commands (AGT-13).
 */
function AgentChip({ item, chip }: { item: OriItem; chip: Chip }) {
  const link = itemSession(item);
  const [menu, setMenu] = useState<HTMLElement | null>(null);
  return (
    <>
      <span
        className={`chip agent-link${chip.unavailable ? " unavailable" : ""}`}
        data-own-menu={link ? true : undefined}
        {...chipProps(item, chip)}
        onContextMenu={(event) => {
          if (!link) return;
          event.preventDefault();
          event.stopPropagation();
          setMenu(event.currentTarget);
        }}
      >
        <Icon name="bot" size={13} />
      </span>
      {menu && link ? <AgentActionsMenu item={item} anchor={menu} onClose={() => setMenu(null)} /> : null}
    </>
  );
}

/** A row's chips from `ori-view`, split into the standing ones after the title and the quiet ones shown on hover (PRE-04). */
function rowChips(row: ItemRow): ItemChips {
  const standing: ReactNode[] = [];
  const quiet: ReactNode[] = [];
  for (const chip of row.chips ?? []) (chip.standing ? standing : quiet).push(<ChipView key={chip.kind} item={row.item} chip={chip} />);
  return { standing, quiet };
}

/** Every summary chip in one wrapping line, the quiet ones hidden until hover, as a card shows them. */
export function ItemMeta({ row }: { row: ItemRow }) {
  const { standing, quiet } = rowChips(row);
  if (!standing.length && !quiet.length) return null;
  return (
    <span className="item-meta">
      {standing}
      {quiet.length ? <span className="quiet-chips">{quiet}</span> : null}
    </span>
  );
}

/**
 * A desktop row's summary: standing chips after the title, and the quiet chips with the Open control in one hover cluster.
 * The cluster floats over the end of the row's last line rather than taking space, so hovering never adds a line.
 */
function DesktopRowSummary({ row, title, iconOpens, openable }: { row: ItemRow; title: string; iconOpens: boolean; openable: boolean }) {
  const { standing, quiet } = rowChips(row);
  return (
    <>
      {standing.length ? <span className="item-meta">{standing}</span> : null}
      {quiet.length || openable ? (
        <span className="row-hover">
          {quiet.length ? <span className="quiet-chips">{quiet}</span> : null}
          {openable ? (
            <button
              type="button"
              className="open-pill"
              data-component="open-control"
              data-action="item.open"
              tabIndex={-1}
              aria-hidden={iconOpens || undefined}
              aria-label={iconOpens ? undefined : `Open ${title}`}
              data-no-gesture
              data-no-select
              onClick={(event) => {
                event.stopPropagation();
                void runRowAction("item.open", [row]);
              }}
            ><Icon name="open" size={14} />Open</button>
          ) : null}
        </span>
      ) : null}
    </>
  );
}
