import { useRef, useState, type KeyboardEvent, type MouseEvent, type ReactNode } from "react";
import { runRowAction } from "../../lib/actions";
import { displayTitle, itemLink, type OriItem } from "../../../client/types";
import { store } from "../../lib/api";
import { openExternalUri, openProvided } from "../../lib/item";
import { AgentActionsMenu } from "../todos/AgentMenu";
import { runMainAgentAction } from "../../lib/agent-actions";
import type { Chip, ChipAction, ChipKind, ItemRow } from "../../../client/rows";
import { useSheet } from "../../lib/sheet";
import { longPress } from "../../lib/gestures";
import { Icon } from "../ui/Icon";
import { TypeIcon } from "../ui/ItemShape";
import { LinkStateShape } from "../ui/LinkStateShape";
import { TodoStateShape } from "../ui/TodoStateShape";
import { itemState } from "../../../client/view";
import { remoteFilePath } from "../../../shared/remote-file";
import { variantFormat, variantType } from "../../lib/components";
import { DecisionGlyph } from "../decision/DecisionGlyph";
import type { Stamp } from "./ScreenRow";
import type { Node } from "../../../client/screen-types";
import type { AgentGlyphState, LinkMark, TodoDisplayState } from "../../../client/todo-state";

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

/** Whether a click on a title's button landed on the title's words, or came from the keyboard, rather than the space the button fills around them. */
export function clickedTitleText(event: MouseEvent): boolean {
  return event.detail === 0 || (event.target instanceof Element && event.target.closest("[data-raw-start]") !== null);
}

/** The alias mark at a glyph's lower-left corner (ORI-236, ORI-240): Finder's alias arrow on a symlink, a magnifier on a query result, knocked out of the glyph by the row's own background. A row that lives in the page's folder has none. */
export function AliasMark({ alias }: { alias: string | undefined }) {
  if (alias !== "symlink" && alias !== "result") return null;
  const shape = alias === "symlink"
    ? <path d="M2.6 7.4L7.4 2.6M3.9 2.6h3.5v3.5" />
    : <><circle cx="4.3" cy="4.3" r="2.7" /><path d="M6.4 6.4L8.7 8.7" /></>;
  return (
    <svg className="alias-mark" viewBox="0 0 10 10" aria-hidden="true" data-alias={alias}>
      <g className="knock">{shape}</g>
      <g className="ink">{shape}</g>
    </svg>
  );
}

/** What a todo glyph node of the screen tree says to draw (TDO-02): the display state, or the agent state that shows in its place, the provider's mark and the tooltip. */
function drawnBy(glyph: Node): { state: TodoDisplayState; agent: AgentGlyphState | null; mark: LinkMark | null; title: string } {
  const state = glyph.variants?.state ?? "ready";
  const agent = state.startsWith("agent-") ? (state.slice("agent-".length) as AgentGlyphState) : null;
  return { state: agent ? "ready" : (state as TodoDisplayState), agent, mark: (glyph.variants?.mark as LinkMark | undefined) ?? null, title: glyph.text ?? "" };
}

/** The same for a checkbox drawn outside a page's rows, which has no node: the item's state as `ori-view` gives it. */
function fromItem(item: OriItem) {
  const { display, agent, mark, title } = itemState(item).todo!;
  return { state: display, agent, mark, title };
}

/** PA-05: the glyph is the completion checkbox, and right-click (desktop) or press and hold (phone) on it opens only the status chooser. Why: ORI-52, ORI-127. Reason: one-tap completion is core to touch. */
export function TodoBox({ item, glyph, stamp, press, alias }: { item: OriItem; glyph?: Node; stamp?: Stamp; press?: () => void; alias?: string }) {
  const { state, agent, mark, title } = glyph ? drawnBy(glyph) : fromItem(item);
  const done = state === "done" || state === "closed";
  const button = useRef<HTMLButtonElement>(null);
  const hold = longPress(() => useSheet.getState().open({ kind: "status", paths: [item.path], anchor: button.current ?? undefined }));
  return (
    <button
      ref={button}
      type="button"
      className={`glyph todo-box state-${state}${agent ? ` agent-${agent}` : ""}${alias ? " aliased" : ""}`}
      data-component="glyph"
      data-variant={`type:todo state:${agent ? `agent-${agent}` : state}`}
      data-action="todo.toggle"
      {...stamp}
      aria-label={`${done ? "Reopen" : "Complete"} ${displayTitle(item)}`}
      aria-pressed={done}
      title={title}
      data-no-touch-gesture
      onClick={() => press ? press() : void store.getState().toggleTodo(item.path)}
      onPointerDown={hold.onPointerDown}
      onPointerMove={hold.onPointerMove}
      onPointerUp={hold.onPointerUp}
      onPointerCancel={hold.onPointerCancel}
      onContextMenuCapture={(event) => {
        event.stopPropagation();
        hold.onContextMenu(event);
      }}
    >
      <TodoStateShape state={state} agent={agent} mark={mark} />
      <AliasMark alias={alias} />
    </button>
  );
}

/** The row's one glyph: a todo's checkbox or a type icon. */
export function ItemGlyph({ row, node, opens, stamp, press, alias }: { row: ItemRow; node: Node; opens: boolean; stamp?: Stamp; press?: () => void; alias?: string }) {
  const item = row.item;
  if (item.type === "todo") return <TodoBox item={item} glyph={node} stamp={stamp} press={press} alias={alias} />;
  const icon =
    item.type === "folder"
      ? "folder"
      : remoteFilePath(item.link?.uri ?? "")
        ? "cloud"
        : item.type === "link"
        ? "link"
        : "file";
  const { signal, activity, decision } = itemState(item);
  const shape = signal ? <LinkStateShape signal={signal} /> : decision ? <DecisionGlyph status={decision} size={15} /> : <TypeIcon item={item} name={icon} size={17} />;
  if (opens) {
    return (
      <button
        type="button"
        className={`glyph type-icon open-icon${alias ? " aliased" : ""}`}
        data-component="glyph"
        data-variant={`type:${variantType(item.type)}${decision ? ` state:${decision}` : ""}`}
        data-action="item.open"
        {...stamp}
        title={activity}
        tabIndex={-1}
        aria-label={`Open ${displayTitle(item)}`}
        data-no-select
        onClick={(event) => {
          event.stopPropagation();
          if (press) press();
          else void runRowAction("item.open", [row]);
        }}
      >
        {shape}
        <AliasMark alias={alias} />
      </button>
    );
  }
  return (
    <span className={`glyph type-icon${alias ? " aliased" : ""}`} data-component="glyph" data-variant={`type:${variantType(item.type)}`} {...stamp} aria-hidden="true" title={activity}>
      {shape}
      <AliasMark alias={alias} />
    </span>
  );
}

type ItemChips = { standing: ReactNode[]; quiet: ReactNode[] };

/** What clicking a chip does, as `ori-view` decided it. */
export function runChip(item: OriItem, action: ChipAction): void {
  switch (action.kind) {
    case "url": return openExternalUri(action.url);
    case "link": {
      const link = item[action.field];
      if (link) openProvided(link);
      return;
    }
    case "agent": {
      const link = itemLink(item);
      return link ? runMainAgentAction(item) : openExternalUri(action.url);
    }
  }
}

function chipProps(item: OriItem, chip: Chip, interactive = true, open?: () => void) {
  return chip.action && interactive ? chipAction(open ?? (() => runChip(item, chip.action!)), chip.title ?? chip.label!, chip.label) : { title: chip.title };
}

const chipClass: Record<ChipKind, string> = {
  error: "chip error-state",
  reply: "chip reply",
  review: "chip review",
  decisions: "chip decisions",
  questions: "chip decision-questions",
  answered: "chip decision-answered",
  withdrawn: "chip decision-withdrawn",
  author: "chip agent-link",
  overdue: "chip overdue",
  schedule: "chip",
  blocked: "chip blocked",
  waiting: "chip blocked",
  url: "chip url-chip",
  away: "chip url-chip",
  agent: "chip agent-link",
  status: "chip status",
  result: "chip query-result",
};

/** One chip as `ori-view` describes it (PRE-04): its look comes from its kind. */
export function ChipView({ item, chip, interactive = true, stamp, open }: { item: OriItem; chip: Chip; interactive?: boolean; stamp?: Stamp; open?: () => void }) {
  if (chip.kind === "agent") return <AgentChip item={item} chip={chip} stamp={stamp} open={open} />;
  const dot = chip.kind === "reply" && !chip.text;
  const className = `${chipClass[chip.kind]}${chip.kind === "review" && chip.action ? " linked" : ""}${dot ? " dot" : ""}${chip.tone ? ` tone-${chip.tone}` : ""}`;
  return (
    <span data-component="chip" data-variant={`kind:${chip.kind} presence:${chip.standing ? "standing" : "quiet"}${chip.kind === "schedule" || chip.kind === "overdue" ? ` format:${variantFormat(chip.text)}` : ""}`} data-action={chip.action && interactive ? "open" : undefined} className={className} {...(chip.kind === "error" ? { role: "note" } : {})} {...chipProps(item, chip, interactive, open)} {...stamp}>
      {chip.kind === "reply" ? dot ? <span className="state-dot" /> : <Icon name="reply" size={12} />
        : chip.kind === "review" ? <span className="state-dot" />
        : chip.kind === "blocked" || chip.kind === "waiting" ? <Icon name="blocked" size={12} />
        : chip.kind === "url" || chip.kind === "away" ? <Icon name="link" size={12} />
        : chip.kind === "result" ? <><Icon name="query" size={12} />{" "}</>
        : chip.kind === "author" ? <Icon name="bot" size={13} />
        : null}
      {chip.kind === "result" ? <span className="chip-label">{chip.text}</span>
        : chip.kind === "error" || chip.kind === "schedule" || chip.kind === "overdue" ? chip.text
        : chip.text ? <span className="chip-text">{chip.text}</span> : null}
      {chip.repeat ? <Icon name="repeat" size={12} /> : null}
      {chip.kind === "review" && chip.action ? <Icon name="link" size={12} /> : null}
    </span>
  );
}

/**
 * The chips a phone row shows (PRE-04): an unread update such as an agent's reply (AGT-02), and an overdue schedule.
 * Clicking the reply opens the session, as the Assignee field does. A phone's non-todo row is itself a button that opens the session, so its chips are only labels.
 */
export function PhoneChips({ row, meta = false, interactive = true }: { row: ItemRow; meta?: boolean; interactive?: boolean }) {
  const shown = row.chips?.filter((chip) => chip.kind === "reply" || chip.kind === "overdue") ?? [];
  if (!shown.length) return null;
  const chips = shown.map((chip) => <ChipView key={chip.kind} item={row.item} chip={chip} interactive={interactive} />);
  return meta ? <span className="item-meta">{chips}</span> : <>{chips}</>;
}

/**
 * A todo's robot chip, for its assignee. Clicking it does what clicking the Assignee field does, the agent's main action, and its secondary action opens the agent's actions menu without the assignment commands.
 */
function AgentChip({ item, chip, stamp, open }: { item: OriItem; chip: Chip; stamp?: Stamp; open?: () => void }) {
  const link = itemLink(item);
  const [menu, setMenu] = useState<HTMLElement | null>(null);
  return (
    <>
      <span
        className={`chip agent-link${chip.unavailable ? " unavailable" : ""}`}
        data-own-menu={link ? true : undefined}
        {...chipProps(item, chip, true, open)}
        {...stamp}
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
