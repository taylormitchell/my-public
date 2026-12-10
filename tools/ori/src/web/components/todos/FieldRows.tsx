import { saveLink, type ActionId } from "../../../client/actions";
import { createContext, useCallback, useContext, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { useShallow } from "zustand/react/shallow";
import { scheduleState, statusLabel, todayLocalDate } from "../../../shared/todo";
import { assigneeDisplayLabel, isSessionTarget, parentPathSegments, todoBlockedBy, todoBlockedReason, todoBlocker, todoEventsFromItem, todoReminderAtFromItem, todoReviewAsk, type OriItem } from "../../../client/types";
import { fieldBlock } from "../../../client/view";
import { addableFields, fieldRowTitle, sessionIdOf, stringFields, type FieldBlockRow, type FieldName, type FieldRow, type FieldValueRow, type LinkEdit } from "../../../client/fields";
import { useOriStore } from "../../../client/store";
import { store } from "../../lib/api";
import { variantFormat } from "../../lib/components";
import { shortUrl } from "../../lib/format";
import { calendarEventLabel } from "../../../shared/calendar-event";
import { reminderLabel } from "../../../shared/reminder";
import { todoSchedule, todoStatus } from "../../../client/types";
import { formAnchor, useSheet } from "../../lib/sheet";
import { openPath, revealInFolder } from "../../lib/location";
import type { Node } from "../../../client/screen-types";
import { Parts, stamp } from "../entries/ScreenRow";
import { useDesktop } from "../../lib/desktop";
import { rowAttributes, type FieldAction } from "../../lib/field-rows";
import { longPress } from "../../lib/gestures";
import { BlockerChooser, TodoFieldSheets } from "./TodoFieldSheets";
import { TodoInlineField } from "./TodoInlineField";
import { BottomSheet, SheetAnchor } from "../ui/BottomSheet";
import { AgentActionsMenu } from "./AgentMenu";
import { Icon } from "../ui/Icon";
import { rowActionAvailable, runRowAction, sheetActions } from "../../lib/actions";
import { beginFieldDrag, dragAttributes } from "../../lib/field-drag";
import { focusRowCursor } from "../../lib/row-cursor";
import { openFieldActions, pageRow } from "../../lib/row-actions";
import { captureTodoField, releaseTodoField, revalidateTodoField } from "./todo-field-target";
import { editQueryField } from "../page/ListingFields";
import { hasQuerySource, savedListingField } from "../../../shared/directory";

/** The rows of an item's metadata drawer: the same field rows the inline properties block lists (TDO-05, DIS-13), then Add field. `cursor` makes them stops of the page's row cursor. `open` shows the drawer whatever its preference. */
export function FieldBlockView({ item, away = false, open = false, cursor = true, className = "properties" }: { item: OriItem; away?: boolean; open?: boolean; cursor?: boolean; className?: string }) {
  const metadataExpanded = useOriStore((state) => !state.collapsedMetadata[item.path]);
  const fieldState = useOriStore(useShallow((state) => ({ queriesByPath: state.queriesByPath, queryErrorsByPath: state.queryErrorsByPath, expandedMetadataFields: state.expandedMetadataFields, addingField: state.addingField, editingLink: state.editingLink })));
  const hidden = !open && !metadataExpanded;
  const base = cursor ? `field:${item.path}` : `sheet:${item.path}`;
  const block = fieldBlock(fieldState, item, { base, depth: 0, away });
  return (
    <>
      <dl
        className={className}
        data-component="metadata-drawer"
        hidden={hidden}
        onContextMenu={cursor ? (event) => {
          if (!(event.target instanceof Element) || event.target.closest("textarea, input, [data-own-menu]")) return;
          const key = event.target.closest<HTMLElement>("[data-row-key]")?.dataset.rowKey;
          const row = block.rows.find((candidate) => candidate.key === key);
          if (!row) return;
          event.preventDefault();
          openFieldActions(row);
        } : undefined}
      >
        {block.rows.map((row) => <FieldRowView key={row.key} row={row} cursor={cursor} />)}
      </dl>
      {cursor ? null : <FieldsFoot item={item} unset={block.unset} hidden={hidden} />}
    </>
  );
}

/** The + Add field control under a phone's block of fields, which has no hover or keys to add one by. It runs Add field… on the opened todo. */
function FieldsFoot({ item, unset, hidden }: { item: OriItem; unset: FieldName[]; hidden?: boolean }) {
  const servers = useOriStore((state) => state.config?.opencodeServers);
  if (!addableFields(unset, Boolean(servers?.length)).length) return null;
  return (
    <div className="field-chips" hidden={hidden}>
      <button type="button" className="field-chip" onClick={() => void runRowAction("item.add-field", [pageRow(item)])}>+ Add field</button>
    </div>
  );
}

const FieldRowContext = createContext<{ row: FieldBlockRow; node?: Node } | null>(null);

/** The stamps of a field row: from its screen node when the tree drew it, else (the page's own drawer, which the tree does not draw yet) the hand-written ones. */
function useFieldMarks(legacy: Record<string, string | undefined>) {
  const node = useContext(FieldRowContext)?.node;
  return node ? stamp(node) : legacy;
}

/** One field or list item of the metadata, as a row of a drawer's list or of the page's. */
export function FieldRowView({ row, cursor, node }: { row: FieldBlockRow; cursor: boolean; node?: Node }) {
  return <FieldRowContext.Provider value={cursor ? { row, node } : null}><FieldRowBody row={row} cursor={cursor} /></FieldRowContext.Provider>;
}

/** The hover controls in the margin left of a field or link row, as an entry row has: add beside it, and drag it or open its actions (ORI-163). Calendar events have none, since events are ordered by time. */
function FieldGutter() {
  const context = useContext(FieldRowContext);
  if (!context) return null;
  const { row, node } = context;
  if (node) return <Parts nodes={(node.children ?? []).filter((part) => part.component === "gutter")} row={row} owner={node} />;
  if (row.kind === "field-value" && row.name === "calendar") return null;
  const label = fieldRowTitle(row);
  return (
    <span className="row-gutter" data-component="gutter" data-no-select>
      {rowActionAvailable("item.insert-below", [row]) ? (
        <button
          type="button"
          className="row-add"
          data-component="add-control"
          data-action="create"
          tabIndex={-1}
          aria-label={`Add below ${label}`}
          title="Add below (Alt-click: above)"
          onClick={(event) => {
            event.stopPropagation();
            void runRowAction(event.altKey ? "item.insert-above" : "item.insert-below", [row]);
          }}
        ><Icon name="plus" size={16} /></button>
      ) : null}
      <button
        type="button"
        className="row-handle"
        data-component="drag-handle"
        data-action="menu"
        tabIndex={-1}
        aria-label={`Actions for ${label}`}
        title="Drag to move, click for actions"
        onPointerDown={(event) => {
          const element = event.currentTarget.closest<HTMLElement>("[data-row-key]");
          if (element) beginFieldDrag(event.nativeEvent, row, element);
        }}
        onClick={(event) => {
          event.stopPropagation();
          openFieldActions(row);
        }}
      ><Icon name="grip" size={16} /></button>
    </span>
  );
}

function FieldRowBody({ row, cursor }: { row: FieldBlockRow; cursor: boolean }) {
  const key = cursor ? row.key : undefined;
  if (row.kind === "field-value") return row.name === "calendar" ? <CalendarEventRow row={row} rowKey={key} /> : <LinkValueRow row={row} rowKey={key} />;
  switch (row.name) {
    case "location":
      return <LocationField row={row} rowKey={key} />;
    case "status":
      return <StatusField row={row} rowKey={key} />;
    case "schedule":
      return <ScheduleField row={row} rowKey={key} />;
    case "reminder":
      return <ReminderField row={row} rowKey={key} />;
    case "description":
    case "next":
    case "review":
      return <TextField row={row} rowKey={key} />;
    case "url":
      return <UrlField row={row} rowKey={key} />;
    case "links":
      return <LinksField row={row} rowKey={key} />;
    case "blocked":
      return <BlockedField row={row} rowKey={key} />;
    case "assignee":
      return <AssigneeField row={row} rowKey={key} />;
    case "upvotes":
      return <Property label="Upvotes" rowKey={key}><span className="field-static">{String(row.item.frontmatter.upvotes)}</span></Property>;
    case "expression":
    case "sort":
    case "group":
    case "order":
    case "filters":
      return <ListingField row={row} rowKey={key} />;
    case "calendar":
      return null;
  }
}

function useFieldFeedback() {
  return useCallback((message: string, failed = false) => {
    if (failed) store.setState({ error: message, status: message });
    else store.getState().setStatus(message);
  }, []);
}

/** Runs a change to a field on the todo it was started on, even if the todo has moved since. */
function useFieldWrites(item: OriItem) {
  const setFeedback = useFieldFeedback();
  const path = item.path;
  const apply = (field: string, failure: string, run: (targetPath: string) => Promise<boolean>) => async () => {
    const owner = captureTodoField(item, field);
    try {
      const target = await revalidateTodoField(owner);
      if (!target) {
        setFeedback(store.getState().error ?? `/${path} is no longer the same todo.`, true);
        return;
      }
      if (!(await run(target.path))) setFeedback(store.getState().error ?? `Could not ${failure}.`, true);
    } finally {
      releaseTodoField(owner);
    }
  };
  return { apply };
}

/** Clears a field or removes a list item, which is the field's Clear command whichever door it comes through. */
function clearRow(row: FieldBlockRow) {
  return () => void runRowAction("item.remove", [row], {}, { surface: "web.field-menu" });
}

function copyRow(row: FieldBlockRow) {
  return () => void runRowAction("item.copy", [row], {}, { surface: "web.field-menu" });
}

type TypedField = "description" | "next" | "url" | "links" | "review" | "blocked";

const SAVE: Record<TypedField, (target: string, value: string) => Promise<boolean>> = {
  description: (target, value) => store.getState().setTodoDescription(target, value),
  next: (target, value) => store.getState().setTodoNext(target, value.trim() || null),
  url: (target, value) => store.getState().setTodoUrl(target, value.trim() || null),
  links: (target, value) => store.getState().setTodoLinks(target, readLinkLines(value)),
  review: (target, value) => store.getState().setTodoReview(target, value.trim() || null),
  blocked: (target, value) => store.getState().setTodoBlocked(target, value),
};

const TYPED_LABELS: Record<TypedField, string> = {
  description: "Description",
  next: "Next action",
  url: "URL",
  links: "Links",
  review: "Review ask",
  blocked: "Blocked reason",
};

function typedValue(item: OriItem, field: TypedField): string {
  switch (field) {
    case "links":
      return stringFields(item.frontmatter.links).join("\n");
    case "review":
      return todoReviewAsk(item) ?? "";
    case "blocked":
      return todoBlockedReason(item) ?? "";
    default: {
      const value = item.frontmatter[field];
      return typeof value === "string" ? value : "";
    }
  }
}

/** A text field edited in place: its row, saved on blur, Enter, or Escape (TDO-06). */
function InlineText({ row, field, multiline, display, autoEdit, onDone }: { row: FieldRow; field: TypedField; multiline: boolean; display?: string; autoEdit?: boolean; onDone?(): void }) {
  const item = row.item;
  return (
    <TodoInlineField
      path={item.path}
      field={field}
      label={TYPED_LABELS[field]}
      rowKey={row.key}
      value={typedValue(item, field)}
      placeholder={`Add ${TYPED_LABELS[field].toLowerCase()}`}
      target={item}
      multiline={multiline}
      autoEdit={autoEdit ?? row.adding}
      display={display}
      onDone={() => {
        if (store.getState().addingField?.base === baseOf(row)) store.getState().setAddingField(null);
        onDone?.();
      }}
      onSave={(value, targetPath) => SAVE[field](targetPath ?? item.path, value)}
      getError={() => store.getState().error}
    />
  );
}

function baseOf(row: FieldRow): string {
  return row.key.slice(0, -(row.name.length + 1));
}

function Property({ label, rowKey, onRemove, actions, className, variant, action, children }: { label: string; rowKey?: string; onRemove?: () => void; actions?: ReactNode; className?: string; variant?: string; action?: string; children: ReactNode }) {
  const row = useContext(FieldRowContext)?.row ?? null;
  const marks = useFieldMarks({ "data-component": "field", "data-variant": row && "name" in row ? `name:${row.name}${variant ? ` ${variant}` : ""}` : undefined, "data-action": action ?? (onRemove ? "edit" : undefined) });
  return (
    <div className={`property todo-property${className ? ` ${className}` : ""}`} {...marks} {...rowAttributes(rowKey)} {...dragAttributes(rowKey === undefined ? null : row)}>
      {rowKey === undefined ? null : <FieldGutter />}
      <dt>{label}</dt>
      <dd>{children}</dd>
      <div className="property-actions">
        {actions}
        {onRemove ? (
          <button type="button" className="property-remove" data-field-action="remove" aria-label={`Remove ${label.toLowerCase()}`} onClick={onRemove}>
            <Icon name="close" size={12} />
          </button>
        ) : null}
      </div>
    </div>
  );
}

/** A list item's row, lined up under its field's value. */
function ValueProperty({ label, rowKey, field, className, actions, children }: { label: string; rowKey?: string; field?: string; className: string; actions: ReactNode; children: ReactNode }) {
  const row = useContext(FieldRowContext)?.row ?? null;
  return (
    <div className={`property todo-property field-value ${className}`} {...rowAttributes(rowKey, field)} {...dragAttributes(rowKey === undefined ? null : row)}>
      {rowKey === undefined ? null : <FieldGutter />}
      <dt>{label}</dt>
      <dd>{children}</dd>
      <div className="property-actions">{actions}</div>
    </div>
  );
}

function FieldIcon({ label, icon, action, expanded, onClick }: { label: string; icon: "link" | "copy" | "edit" | "close" | "chevron" | "expand"; action?: FieldAction; expanded?: boolean; onClick(): void }) {
  return (
    <button type="button" className="field-icon" data-field-action={action} aria-label={label} title={label} aria-expanded={expanded} onClick={onClick}>
      <Icon name={icon} size={14} />
    </button>
  );
}

function LocationField({ row, rowKey }: { row: FieldRow; rowKey?: string }) {
  const itemsByPath = useOriStore((state) => state.itemsByPath);
  const workspaceRoot = useOriStore((state) => state.config?.workspaceRoot);
  const path = row.item.path;
  const segments = parentPathSegments(path, itemsByPath, workspaceRoot?.split("/").filter(Boolean).at(-1) ?? "Workspace");
  const home = segments.join(" / ");
  return (
    <Property label="Location" rowKey={rowKey}>
      <button type="button" className="location-value" title={`Reveal in ${home}`} aria-label={`Reveal in ${home}`} onClick={() => revealInFolder(path)}>
        {segments.length > 1 ? <><span className="location-ancestors">{segments.slice(0, -1).join(" / ")}</span><span className="location-separator">/</span></> : null}
        <span className="location-parent">{segments.at(-1)}</span>
      </button>
    </Property>
  );
}

function StatusField({ row, rowKey }: { row: FieldRow; rowKey?: string }) {
  const openSheet = useSheet((state) => state.open);
  return (
    <Property label="Status" rowKey={rowKey} action="menu">
      <button type="button" onClick={() => openSheet({ kind: "status", paths: [row.item.path] })}>{statusLabel(todoStatus(row.item))}</button>
    </Property>
  );
}

function ScheduleField({ row, rowKey }: { row: FieldRow; rowKey?: string }) {
  const openSheet = useSheet((state) => state.open);
  const schedule = todoSchedule(row.item);
  return (
    <Property label="Schedule" rowKey={rowKey} onRemove={clearRow(row)} variant={schedule ? `format:${variantFormat(scheduleState(schedule, todayLocalDate()).label)}` : undefined}>
      <button type="button" onClick={() => openSheet({ kind: "schedule", paths: [row.item.path] })}>{schedule ? scheduleLabelValue(schedule) : "Add a schedule"}</button>
    </Property>
  );
}

function ReminderField({ row, rowKey }: { row: FieldRow; rowKey?: string }) {
  const openSheet = useSheet((state) => state.open);
  const reminder = todoReminderAtFromItem(row.item);
  return (
    <Property label="Reminder" rowKey={rowKey} onRemove={clearRow(row)}>
      <button type="button" onClick={() => openSheet({ kind: "reminder", path: row.item.path })}>{reminder ? reminderLabel(reminder) : "Add a reminder"}</button>
    </Property>
  );
}

function TextField({ row, rowKey }: { row: FieldRow; rowKey?: string }) {
  const field = row.name as "description" | "next" | "review";
  return <Property label={row.label} rowKey={rowKey} onRemove={clearRow(row)}><InlineText row={row} field={field} multiline={field === "description"} /></Property>;
}

function UrlField({ row, rowKey }: { row: FieldRow; rowKey?: string }) {
  const [editing, setEditing] = useState(false);
  const item = row.item;
  const url = typedValue(item, "url");
  return (
    <Property
      label="URL"
      rowKey={rowKey}
      onRemove={clearRow(row)}
      actions={url ? (
        <>
          {isWebUrl(url) && !editing ? <FieldIcon label="Edit URL" icon="edit" action="edit" onClick={() => setEditing(true)} /> : null}
          {sheetActions(["todo.copy-url"], [pageRow(item)]).map((action) => (
            <FieldIcon key={action.id} label={action.label} icon="copy" action="copy" onClick={() => void action.run({ surface: "web.field-menu", submenu: "URL" })} />
          ))}
        </>
      ) : null}
    >
      {url && isWebUrl(url) && !editing && !row.adding ? (
        <a className="field-link" href={url} target="_blank" rel="noopener noreferrer" title={url}>{shortUrl(url)}</a>
      ) : <InlineText row={row} field="url" multiline={false} display={shortUrl(url)} autoEdit={editing || row.adding} onDone={() => setEditing(false)} />}
    </Property>
  );
}

function LinksField({ row, rowKey }: { row: FieldRow; rowKey?: string }) {
  const [editing, setEditing] = useState(false);
  const workspaceRoot = useOriStore((state) => state.config?.workspaceRoot);
  const item = row.item;
  const links = stringFields(item.frontmatter.links);
  const sessionLinks = new Map((item.sessionLinks ?? []).flatMap((link) => isSessionTarget(link.target) ? [[link.target.sessionId, link] as const] : []));
  const sessionOf = (link: string) => {
    const id = sessionIdOf(link);
    return id ? sessionLinks.get(id) : undefined;
  };
  const listed = links.length > 0 && !editing;
  const edit = () => {
    store.getState().setMetadataFieldOpen(row.key, false);
    setEditing(true);
  };
  return (
    <Property
      label="Links"
      rowKey={rowKey}
      onRemove={clearRow(row)}
      actions={listed ? (
        <>
          <FieldIcon label="Edit links" icon="edit" action="edit" onClick={edit} />
          <FieldIcon label={row.expanded ? "Collapse links" : "Expand links"} icon={row.expanded ? "expand" : "chevron"} action="toggle" expanded={row.expanded} onClick={() => store.getState().setMetadataFieldOpen(row.key, !row.expanded)} />
        </>
      ) : null}
    >
      {!listed ? (
        <InlineText row={row} field="links" multiline autoEdit={editing || row.adding} onDone={() => setEditing(false)} />
      ) : row.expanded ? null : (
        <span className="field-preview field-link-list" title={links.join("\n")}>
          {links.map((link, index) => {
            const target = linkTarget(link, workspaceRoot, sessionOf(link));
            const session = sessionOf(link);
            return (
              <span key={`${index}:${link}`}>
                {index > 0 ? ", " : null}
                {session?.title ? (
                  <a className="field-link" href={session.uri}>{session.title}</a>
                ) : target.href ? (
                  <a className="field-link" href={target.href} target="_blank" rel="noopener noreferrer">{target.label}</a>
                ) : target.path !== undefined ? (
                  <button type="button" className="field-link" onClick={() => void openPath(target.path!)}>{target.label}</button>
                ) : target.label}
              </span>
            );
          })}
        </span>
      )}
    </Property>
  );
}

function LinkValueRow({ row, rowKey }: { row: FieldValueRow; rowKey?: string }) {
  const workspaceRoot = useOriStore((state) => state.config?.workspaceRoot);
  const link = row.value;
  const id = sessionIdOf(link);
  const session = id ? (row.item.sessionLinks ?? []).find((candidate) => isSessionTarget(candidate.target) && candidate.target.sessionId === id) : undefined;
  const target = linkTarget(link, workspaceRoot, session);
  if (row.editing) return <ValueProperty label="" rowKey={rowKey} field={row.field} className="link-row" actions={null}><LinkEditor row={row} /></ValueProperty>;
  return (
    <ValueProperty
      label=""
      rowKey={rowKey}
      field={row.field}
      className="link-row"
      actions={
        <>
          <FieldIcon label={`Copy ${target.label}`} icon="copy" action="copy" onClick={copyRow(row)} />
          <FieldIcon label={`Remove ${target.label}`} icon="close" action="remove" onClick={clearRow(row)} />
        </>
      }
    >
      {session?.title ? (
        <a className="assignee-pill" href={session.uri} title={[session.title, session.session?.activity].filter(Boolean).join("\n")}>
          <span className={`state-dot${sessionDot(session) ? ` ${sessionDot(session)}` : ""}`} />
          <span className="assignee-pill-text">{session.title}</span>
        </a>
      ) : target.href ? (
        <a href={target.href} target="_blank" rel="noopener noreferrer" title={link}>{target.label}</a>
      ) : target.path !== undefined ? (
        <button type="button" className="link-row-open" title={link} onClick={() => void openPath(target.path!)}>{target.label}</button>
      ) : (
        <span title={link}>{target.label}</span>
      )}
    </ValueProperty>
  );
}

/** The input of a link being added or renamed in place: Enter or leaving it saves a non-empty value, and Escape or an empty value changes nothing. */
function LinkEditor({ row }: { row: FieldValueRow }) {
  const [draft, setDraft] = useState(row.value);
  const input = useRef<HTMLInputElement>(null);
  const finished = useRef(false);
  useLayoutEffect(() => {
    input.current?.focus();
    input.current?.setSelectionRange(draft.length, draft.length);
  }, []);
  const finish = async (save: boolean, refocus: boolean) => {
    if (finished.current) return;
    finished.current = true;
    const editing = store.getState().editingLink;
    const edit: LinkEdit = { item: row.item, field: row.field, index: row.index, replace: row.editing === "replace", value: row.value, from: editing?.from ?? row.key };
    const saved = save ? await saveLink(store, edit, draft) : null;
    store.getState().setEditingLink(null);
    if (refocus) focusRowCursor(saved?.key ?? edit.from);
  };
  return (
    <input
      ref={input}
      className="description-field"
      aria-label="Link"
      placeholder="Add link"
      value={draft}
      enterKeyHint="done"
      onChange={(event) => setDraft(event.target.value)}
      onKeyDown={(event) => {
        if (event.nativeEvent.isComposing) return;
        if (event.key === "Enter" || event.key === "Escape") {
          event.preventDefault();
          void finish(true, true);
        }
      }}
      onBlur={() => void finish(true, false)}
    />
  );
}

function CalendarEventRow({ row, rowKey }: { row: FieldValueRow; rowKey?: string }) {
  const event = todoEventsFromItem(row.item)[row.index]!;
  const label = calendarEventLabel(event, true);
  return (
    <ValueProperty
      label={row.label}
      rowKey={rowKey}
      className="calendar-event-row"
      actions={
        <>
          <FieldIcon label={`Copy ${label}`} icon="copy" action="copy" onClick={copyRow(row)} />
          <FieldIcon label={`Remove ${label}`} icon="close" action="remove" onClick={clearRow(row)} />
        </>
      }
    >
      {event.url && isWebUrl(event.url) ? (
        <a href={event.url} target="_blank" rel="noopener noreferrer" title={label}>{label}</a>
      ) : <span title={label}>{label}</span>}
    </ValueProperty>
  );
}

function BlockedField({ row, rowKey }: { row: FieldRow; rowKey?: string }) {
  const desktop = useDesktop();
  const itemsByPath = useOriStore((state) => state.itemsByPath);
  const [sheet, setSheet] = useState<{ anchor?: HTMLElement } | null>(null);
  const [choosing, setChoosing] = useState(false);
  const { apply } = useFieldWrites(row.item);
  const item = row.item;
  const reason = todoBlockedReason(item);
  const blockerId = todoBlockedBy(item);
  const blocker = todoBlocker(item, itemsByPath);
  const clear = clearRow(row);
  return (
    <>
      {desktop ? (
        <Property label="Blocked" rowKey={rowKey} onRemove={clear}>
          <span className="blocked-value" data-blocked-path={item.path}>
            <InlineText row={row} field="blocked" multiline={false} />
            <button
              type="button"
              className={blockerId ? "blocked-blocker" : "blocked-blocker empty"}
              title={blocker ? `/${blocker.path}` : undefined}
              onClick={() => setChoosing(true)}
            >
              {blocker ? `Blocked by ${blocker.title}` : blockerId ? "Unavailable blocker" : "+ Blocker"}
            </button>
          </span>
        </Property>
      ) : (
        <Property label="Blocked" rowKey={rowKey} onRemove={clear}>
          <button type="button" onClick={() => setSheet({ anchor: formAnchor() })}>
            {[reason, blocker ? `Blocked by ${blocker.title}` : blockerId ? "Unavailable blocker" : null].filter(Boolean).join(" · ")}
          </button>
        </Property>
      )}
      {sheet ? (
        <SheetAnchor.Provider value={sheet.anchor}>
          <TodoFieldSheets item={item} sheet={{ kind: "blocked" }} onClose={() => setSheet(null)} onFeedback={() => {}} />
        </SheetAnchor.Provider>
      ) : null}
      {choosing ? (
        <BlockerChooser
          item={item}
          blockerId={blockerId}
          onClose={() => setChoosing(false)}
          onChoose={(id) => {
            setChoosing(false);
            if (!id) store.getState().setAddingField(null);
            void apply("blocked", "change the blocker", (target) => store.getState().setTodoBlockedBy(target, id))();
          }}
        />
      ) : null}
    </>
  );
}

function AssigneeField({ row, rowKey }: { row: FieldRow; rowKey?: string }) {
  const servers = useOriStore((state) => state.config?.opencodeServers);
  const item = row.item;
  const assignee = item.assignee;
  const assigneeTitle = assignee ? assigneeDisplayLabel(assignee) : "";
  const assigneePill = isSessionTarget(assignee?.target) ? assignee.title?.trim() || null : null;
  const href = assignee?.uri ?? "";
  const dot = assignee ? sessionDot(assignee) : null;
  const session = assignee && isSessionTarget(assignee.target) ? { ...assignee, target: assignee.target } : null;
  const anchor = useRef<HTMLAnchorElement>(null);
  const choose = useRef<HTMLButtonElement>(null);
  const [menu, setMenu] = useState<HTMLElement | null>(null);
  const state = assignee?.session
    ? `${availabilityName(assignee.session.availability)} · ${sessionStateName(assignee.session.state)}${assignee.session.activity ? ` · ${assignee.session.activity}` : ""}`
    : null;
  useEffect(() => {
    if (row.adding && !assignee) setMenu(choose.current);
  }, []);
  const assignmentRows = (ids: ActionId[]) => (
    <>
      {sheetActions(ids, [pageRow(item)]).map((action) => (
        <button key={action.id} type="button" className="sheet-action" onClick={() => { setMenu(null); void action.run({ surface: "web.field-menu", submenu: "Assignee" }); }}>{action.label}</button>
      ))}
      {!servers?.length ? <small>No agent servers are configured.</small> : null}
    </>
  );
  return (
    <>
      <Property
        label="Assignee"
        rowKey={rowKey}
        onRemove={clearRow(row)}
      >
        {assignee ? (
          <span className="assignee-value">
            <a
              className={assigneePill ? "assignee-pill" : "assignee-link"}
              data-own-menu
              href={href}
              title={[assigneeTitle, state].filter(Boolean).join("\n")}
              {...(isWebUrl(href) ? { target: "_blank", rel: "noopener noreferrer" } : {})}
              {...longPress(() => setMenu(anchor.current))}
              ref={anchor}
            >
              {assigneePill ? (
                <>
                  <span className={`state-dot${dot ? ` ${dot}` : ""}`} />
                  <span className="assignee-pill-text">{assigneePill}</span>
                </>
              ) : assignee.uri}
            </a>
            {assignee.session?.activity ? <small className="assignee-activity">{assignee.session.activity}</small> : null}
          </span>
        ) : (
          <button type="button" className="assignee-choose" ref={choose} onClick={(event) => setMenu(event.currentTarget)}>Choose agent…</button>
        )}
      </Property>
      {menu && session ? (
        <AgentActionsMenu item={item} anchor={menu} title="Assignee" surface="web.field-menu" onClose={() => setMenu(null)}>
          {assignmentRows(ASSIGNMENT_COMMANDS)}
        </AgentActionsMenu>
      ) : menu ? (
        <BottomSheet title="Assignee" anchor={menu} menu onClose={() => setMenu(null)}>
          <div className="sheet-actions">
            {assignmentRows(AGENT_COMMANDS)}
          </div>
        </BottomSheet>
      ) : null}
    </>
  );
}

/** The rows of what a folder or todo lists: its query, saved sort and group, and manual order. They belong to the item, so a page's drawer and an inline properties block show the same ones. */
function ListingField({ row, rowKey }: { row: FieldRow; rowKey?: string }) {
  const item = row.item;
  const query = useOriStore((state) => (hasQuerySource(item) ? state.queriesByPath[item.path] : undefined));
  const name = row.name as "expression" | "sort" | "group" | "order" | "filters";
  const drag = rowKey === undefined ? null : row;
  const gutter = rowKey === undefined ? null : <FieldGutter />;
  const marks = useFieldMarks({ "data-component": "field", "data-variant": `name:${name}` });
  if (name === "order") {
    const order = query?.query.frontmatter.order;
    const count = Array.isArray(order) ? order.filter((key) => typeof key === "string" && key.startsWith("/")).length : 0;
    return <div className="property" {...marks} {...rowAttributes(rowKey)} {...dragAttributes(drag)}>{gutter}<dt>{row.label}</dt><dd>{count} {count === 1 ? "item" : "items"} placed</dd></div>;
  }
  if (name === "filters") {
    return <div className="property" {...marks} {...rowAttributes(rowKey)} {...dragAttributes(drag)}>{gutter}<dt>{row.label}</dt><dd><button type="button" onClick={() => editQueryField(item.path, "filters")}>Edit filters…</button></dd></div>;
  }
  const text = name === "expression" ? query ? query.expression || "(all items)" : String(item.frontmatter.query ?? "") : savedListingField(item, name) ?? "";
  return (
    <div className={name === "expression" ? "property" : "property todo-property"} {...marks} {...rowAttributes(rowKey)} {...dragAttributes(drag)}>
      {gutter}
      <dt>{row.label}</dt>
      <dd><button type="button" onClick={() => editQueryField(item.path, name)}>{text}</button></dd>
      {name !== "expression" ? (
        <div className="property-actions">
          <button type="button" className="property-remove" data-field-action="remove" aria-label={`Remove ${row.label.toLowerCase()}`} onClick={clearRow(row)}>
            <Icon name="close" size={12} />
          </button>
        </div>
      ) : null}
    </div>
  );
}

/** The Assignee field's menu follows an assigned session's actions with these (AGT-06, AGT-13). */
const ASSIGNMENT_COMMANDS: ActionId[] = ["todo.assign", "todo.start-agent", "todo.link-session", "todo.session-details", "todo.clear-assignee"];

/** Its menu for an assignee that is not a session. */
const AGENT_COMMANDS: ActionId[] = ["item.message-agent", ...ASSIGNMENT_COMMANDS];

function isWebUrl(value: string): boolean {
  return /^https?:\/\//i.test(value);
}

/** The assignee pill's dot: working while the session runs, failed when it failed. */
function sessionDot(link: NonNullable<OriItem["assignee"]>): "working" | "failed" | null {
  const state = link.session?.state;
  return state === "working" || state === "watching" ? "working" : state === "failed" ? "failed" : null;
}

/** How a link reads and opens: web pages in a tab, workspace paths in Ori, sessions by their live title. */
function linkTarget(link: string, workspaceRoot: string | undefined, session?: NonNullable<OriItem["assignee"]>): { label: string; href?: string; path?: string } {
  const sessionId = sessionIdOf(link);
  if (sessionId) return { label: session?.title || `Session ${sessionId.slice(0, 16)}`, href: link };
  if (isWebUrl(link)) return { label: shortUrl(link), href: link };
  const root = workspaceRoot?.replace(/\/+$/, "");
  if (root && link.startsWith(`${root}/`)) {
    const path = link.slice(root.length + 1);
    return { label: path, path };
  }
  return { label: link };
}

function readLinkLines(value: string): string[] {
  return value.split(/\r?\n/).map((link) => link.trim()).filter(Boolean);
}

function scheduleLabelValue(schedule: NonNullable<ReturnType<typeof todoSchedule>>): string {
  return [
    scheduleState(schedule, todayLocalDate()).label,
    schedule.repeat,
    schedule.description,
  ].filter(Boolean).join(" · ") || "Add a schedule";
}

function availabilityName(value: string): string {
  if (value === "available") return "Available";
  if (value === "missing") return "Session missing";
  return "Unavailable";
}

function sessionStateName(value: string): string {
  if (value === "permission") return "Needs permission";
  if (value === "question") return "Has a question";
  if (value === "replied") return "Replied";
  if (value === "blocked") return "Blocked";
  return value.charAt(0).toUpperCase() + value.slice(1);
}
