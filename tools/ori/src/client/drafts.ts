import type { ItemRow } from "./rows";
import type { OriBlankTextItemReplacementChoice, OriStoreState } from "./store";
import { multilineTextItems } from "./text-item-text";
import { draftRule } from "./view";

/**
 * A creation draft and what each editing event does to it, for every client
 * (EDT-04, EDT-06, BLK-03, BLK-05, NEW-04, NEW-05). The rules are ori-view's
 * (`core/ori-view/src/creation.rs`); clients read keys into these events and
 * run the step they return; `createDraftEntry` is the one store call a
 * submitted draft makes.
 */
export type DraftType = "text" | OriBlankTextItemReplacementChoice["type"];

export type Placement = {
  directoryPath: string;
  relativeTo?: string;
  position: "top" | "above" | "below" | "end";
};

/** Where a new line goes: its anchor and indent. */
export type InsertionPoint = { placement: Placement; depth: number };

/** Where a draft goes: a placement, or beside a submitted draft whose entry doesn't exist yet. */
export type Anchor = Placement | { directoryPath: string; pending: string; position: "above" | "below" };

export type Draft = {
  id: string;
  anchor: Anchor;
  depth: number;
  type: DraftType;
  text: string;
  /** The typed shortcut, such as `[] `, that turned a text draft into another type; Backspace restores it (BLK-05). */
  prefix?: string;
  pasteLines?: boolean;
  /** A blank text item this draft replaces once it commits (NEW-05). */
  replacesTextItem?: { path: string; expectedHash: string; rowKey?: string };
  replacementChoice?: OriBlankTextItemReplacementChoice;
};

export type PendingDraft = Draft & { status: "waiting" | "saving" | "failed"; error?: string };

/**
 * What a client's profile decides about leaving an empty line (EDT-06). The web
 * keeps it as a blank text item on every exit (DEC-51b, ORI-56); the TUI keeps
 * one only from an explicit Escape on a text draft and abandons the rest. Kept
 * for Taylor: both are registered in editing.md's Client profiles.
 */
export type DraftPolicy = { flat: boolean; keepsEmptyLineOnLeave: boolean };

/** What an event leaves: the draft still open, closed with nothing created, or submitted with an optional continuation. */
export type DraftStep =
  | { kind: "edit"; draft: Draft; caret: number; message?: string }
  | { kind: "close"; trash?: string; restore?: boolean }
  | { kind: "submit"; submit: Draft; next: Draft | null; caret: number };

let nextId = 0;
export const newDraftId = () => `draft:${Date.now()}:${++nextId}`;

export function newDraft(point: InsertionPoint, type: DraftType, text = ""): Draft {
  return { id: newDraftId(), anchor: point.placement, depth: point.depth, type, text };
}

/** What a creation command creates; a heading is a text draft that starts with its marker. */
export type Creation = "text" | "heading" | "todo" | "folder" | "file" | "md" | "query" | "symlink" | "session-link";

/** A draft of what a creation command makes: a heading is a text draft that starts with its marker. */
export function draftOf(creates: Creation): { type: DraftType; text: string; caret: number } {
  return draftRule({ event: "draft-of", creates });
}

/** An empty line's type menu option (NEW-05): the creation command, its label, hint and aliases, and the draft it turns the line into. */
export type SlashOption = { id: "item.create-text" | "item.create-heading" | "item.create-todo" | "item.create-folder" | "item.create-file" | "item.create-note" | "query.create" | "directory.item-picker" | "opencode.link-session"; label: string; hint: string; aliases: string; creates: Creation; type: DraftType; text: string; caret: number };

/** The type menu's options whose label or an alias has a word starting with `query`, the text after the slash, in catalogue order. */
export function slashOptions(query: string): SlashOption[] {
  return draftRule({ event: "slash", query });
}

/** The type menu's filter while an empty text's editor holds a `/` typed at its start, given the text around the caret; null when the menu does not apply (NEW-05). */
export function slashQuery(text: string, caret: number): string | null {
  return draftRule({ event: "slash-query", before: text.slice(0, caret), after: text.slice(caret) });
}

/** Typing into a text draft: `[] ` and `> ` turn it into a todo or folder draft (NEW-06). */
export function typeDraft(draft: Draft, text: string): Draft {
  return draftRule({ event: "type", draft, text });
}

/** The type a typed prefix such as `[] ` turns a text into, and the prefix's length (NEW-06). */
export function typedShortcut(text: string): { type: "todo" | "folder"; length: number } | null {
  const typed = typeDraft({ id: "", anchor: { directoryPath: "", position: "end" }, depth: 0, type: "text", text: "" }, text);
  return typed.type === "todo" || typed.type === "folder" ? { type: typed.type, length: typed.prefix?.length ?? 0 } : null;
}

/** Choosing a type from the slash menu or Change draft type keeps the insertion point (NEW-05). */
export function retypeDraft(draft: Draft, type: DraftType, text: string): Draft {
  return draftRule({ event: "retype", draft, type, text });
}

/** Enter in a creation draft (BLK-03, NEW-04, EDT-06). */
export function enterDraft(draft: Draft, caret: number, policy: DraftPolicy): DraftStep {
  return draftRule({ event: "enter", draft, caret, policy, nextId: newDraftId() });
}

/** A draft a client starts once a save lands: where, of what type, with what text, and the caret in it. */
export type Continuation = { point: InsertionPoint; type: DraftType; text: string; caret: number };

/** An existing text item's editor (BLK-02): the entry it edits and where. */
export type TextItemEdit = { path: string; directoryPath: string; depth: number };

/**
 * Enter in a text item editor (BLK-03): a list prefix alone is removed and editing stays; otherwise the
 * text item saves what it keeps, with its identity, and a text draft opens above or below it.
 * A client writes the saved text only when it differs from what the editor started with (EDT-05).
 */
export function enterTextItem(edit: TextItemEdit, text: string, caret: number): { kind: "edit"; text: string; caret: number } | { kind: "save"; text: string; next: Continuation } {
  return draftRule({ event: "enter-text-item", edit, text, caret });
}

/**
 * What a name or title editor continues from (NEW-04): the row's own insertion point, or null on the
 * opened item, whose parent the client reveals; `firstChild` is set on an expanded todo with visible children.
 */
export type RenameTarget = { path: string; type: string; point: InsertionPoint | null; firstChild?: Placement };

type Line = { kind: string; key: string; depth: number };

/** A row as the draft rules read it. */
function lineOf(row: Line): Record<string, unknown> {
  const shared = row as Line & { directoryPath?: string | null; entryPath?: string; resultOf?: string; collectionPath?: string; item?: { path: string; type: string }; expanded?: boolean };
  return {
    kind: row.kind,
    key: row.key,
    depth: row.depth,
    directoryPath: typeof shared.directoryPath === "string" ? shared.directoryPath : undefined,
    entryPath: shared.entryPath,
    resultOf: shared.resultOf,
    collectionPath: shared.collectionPath,
    ...(row.kind === "item" ? { path: shared.item?.path, type: shared.item?.type, expanded: shared.expanded } : {}),
  };
}

/** The first visible child of an expanded todo, which Enter at the end of its title continues above (NEW-04). */
export function firstChildPlacement(row: ItemRow, next: Line | undefined): Placement | undefined {
  return draftRule<Placement | null>({ event: "first-child", row: lineOf(row), next: next ? lineOf(next) : null }) ?? undefined;
}

/** What a client says when a rename is committed with an empty name (EDT-06). */
export const NAME_REQUIRED = "A name or title is required";

/**
 * Enter in a name or title editor, once the name saves at `savedPath`: a draft of the item's type below
 * it, above it with the caret at the start of a nonempty title, or as an expanded todo's first child
 * (NEW-04). A link has no effective type, so it continues with nothing and the reason.
 */
export function renameContinuation(target: RenameTarget, savedPath: string, above: boolean): { next: Continuation; reveal: boolean } | { unavailable: string } {
  return draftRule({ event: "rename", target, savedPath, above });
}

/** Escape, or leaving the draft by any other route, commits it (EDT-04) with the empty-line rules of EDT-06. */
export function exitDraft(draft: Draft, how: "escape" | "leave", policy: DraftPolicy): DraftStep {
  return draftRule({ event: "exit", draft, how, policy });
}

/**
 * Backspace in an empty draft (BLK-05): another type returns to text with its typed prefix, and a text draft deletes its line.
 * A staged replacement goes back to editing the blank text item it would have replaced (NEW-05).
 */
export function backspaceDraft(draft: Draft): DraftStep {
  return draftRule({ event: "backspace", draft });
}

/** Moves anchors that waited on a submitted draft to its created entry. */
export function settleAnchor(anchor: Anchor, id: string, path: string): Anchor {
  return "pending" in anchor && anchor.pending === id
    ? { directoryPath: anchor.directoryPath, relativeTo: path, position: anchor.position }
    : anchor;
}

/** Moves anchors that waited on a discarded draft to where that draft would have gone. */
export function discardAnchor(anchor: Anchor, discarded: Draft): Anchor {
  return "pending" in anchor && anchor.pending === discarded.id ? discarded.anchor : anchor;
}

export function replacementChoiceForDraft(draft: Draft): OriBlankTextItemReplacementChoice | null {
  return draftRule({ event: "choice", draft });
}

/** Creates a submitted draft's entry at its placement; `onCreated` runs in the tick the entry first renders. */
export async function createDraftEntry(
  state: OriStoreState,
  draft: Draft,
  placement: Placement,
  onCreated: (path: string) => void,
): Promise<{ path: string | null; error?: string }> {
  if (draft.replacesTextItem) {
    const choice = replacementChoiceForDraft(draft);
    if (!choice) return { path: null, error: "Complete the replacement details before retrying." };
    const item = await state.replaceBlankTextItem({ path: draft.replacesTextItem.path, baseVersion: draft.replacesTextItem.expectedHash, directoryPath: placement.directoryPath, onCreated, ...choice });
    return { path: item?.path ?? null };
  }
  if (draft.type === "text") {
    // Pasting text creates one text item per nonblank line (BLK-13).
    const textItems = draft.pasteLines ? multilineTextItems(draft.text)?.filter((textItem) => textItem.text.trim()) : null;
    if (textItems) return { path: (await state.pasteEntries({ ...placement, items: textItems, onCreated }))?.at(-1) ?? null };
    return { path: await state.createDirectoryTextEntry({ ...placement, text: draft.text, onCreated }) };
  }
  const choice = replacementChoiceForDraft(draft);
  if (draft.type === "symlink") {
    return { path: choice?.type === "symlink" ? await state.createSymlink({ ...placement, targetPath: choice.targetPath, onCreated }) : null };
  }
  const base = { parentPath: placement.directoryPath, relativeTo: placement.relativeTo, position: placement.position, onCreated };
  if (draft.type === "session-link") {
    if (choice?.type !== "session-link") return { path: null };
    const item = await state.createItem({ ...base, title: choice.title, name: `${choice.title}.uri`, type: "file", body: `${choice.sessionUri}\n` });
    return { path: item?.path ?? null };
  }
  const item = await state.createItem({ ...base, title: draft.text, type: draft.type });
  return { path: item?.path ?? null };
}

/**
 * Submitted drafts on their way to entries, for every client (EDT-09): created one request at a
 * time in submission order, each shown as a pending row until its entry exists. A failed one keeps
 * its text, holds back the drafts after it, and waits for Retry.
 */
export type PendingQueue = {
  drafts(): PendingDraft[];
  subscribe(listener: () => void): () => void;
  /** Queues a submitted draft, after the client has opened its continuation; resolves when the queue next stops. */
  submit(draft: Draft): Promise<void>;
  retry(id: string): Promise<void>;
  /** Drops a failed draft, for a client that offers Discard; the drafts after it take its place. */
  discard(id: string): Promise<void>;
  /** Resolves true once every submitted draft has its entry, false as soon as one has failed. */
  idle(): Promise<boolean>;
};

/**
 * `onSettled` runs as a draft's entry first renders, before listeners hear its pending row is gone:
 * a client moves its open continuation's anchor and cursor there, with `settleAnchor`.
 */
export function pendingQueue(input: {
  state: () => OriStoreState;
  onSettled(draft: Draft, path: string): void;
  onFailed?(draft: PendingDraft): void;
}): PendingQueue {
  let drafts: PendingDraft[] = [];
  const listeners = new Set<() => void>();
  const update = (next: PendingDraft[]) => {
    drafts = next;
    for (const listener of listeners) listener();
  };
  const settle = (draft: Draft, path: string) => {
    if (!drafts.some((item) => item.id === draft.id)) return;
    const rest = drafts.filter((item) => item.id !== draft.id).map((item) => ({ ...item, anchor: settleAnchor(item.anchor, draft.id, path) }));
    drafts = rest;
    input.onSettled(draft, path);
    update(rest);
  };
  const setStatus = (id: string, status: PendingDraft["status"], error?: string) =>
    update(drafts.map((item) => (item.id === id ? { ...item, status, error } : item)));

  let running = false;
  let current = Promise.resolve();
  const pump = (): Promise<void> => {
    if (running) return current;
    running = true;
    current = (async () => {
      try {
        for (;;) {
          const draft = drafts[0];
          if (!draft || draft.status === "failed" || "pending" in draft.anchor) return;
          setStatus(draft.id, "saving");
          let outcome: { path: string | null; error?: string } = { path: null };
          try { outcome = await createDraftEntry(input.state(), draft, draft.anchor, (path) => settle(draft, path)); } catch {}
          if (!outcome.path) {
            const error = outcome.error ?? input.state().error ?? "Creation failed. Retry.";
            setStatus(draft.id, "failed", error);
            input.onFailed?.({ ...draft, status: "failed", error });
            return;
          }
          settle(draft, outcome.path);
        }
      } finally { running = false; }
    })();
    return current;
  };

  return {
    drafts: () => drafts,
    subscribe: (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    submit: (draft) => {
      update([...drafts, { ...draft, status: "waiting" }]);
      return pump();
    },
    retry: (id) => {
      if (drafts.some((item) => item.id === id && item.status === "failed")) setStatus(id, "waiting");
      return pump();
    },
    discard: (id) => {
      const discarded = drafts.find((item) => item.id === id && item.status === "failed");
      if (discarded) update(drafts.filter((item) => item !== discarded).map((item) => ({ ...item, anchor: discardAnchor(item.anchor, discarded) })));
      return pump();
    },
    idle: () => new Promise((resolve) => {
      const outcome = () => (drafts.some((draft) => draft.status === "failed") ? false : drafts.length ? null : true);
      const now = outcome();
      if (now !== null) return resolve(now);
      const listener = () => {
        const result = outcome();
        if (result === null) return;
        listeners.delete(listener);
        resolve(result);
      };
      listeners.add(listener);
    }),
  };
}

export type DraftRow = { kind: "draft"; key: string; depth: number } & ({ pending: true; draft: PendingDraft } | { pending: false; draft: Draft });

/**
 * Places submitted drafts and the open one among a page's rows: beside their anchor entry or the
 * pending draft they follow, else at the end of their container, taking the place of its Add row (EDT-09, DIS-13).
 * A staged replacement takes the place of its blank text item (NEW-05). `toRow` makes the client's
 * row for a draft, given the row it follows.
 */
export function withDrafts<R extends Line, D extends Line>(
  rows: readonly R[],
  pending: PendingDraft[],
  draft: Draft | null,
  pagePath: string,
  grouped: boolean,
  toRow: (row: DraftRow, previous: R | D | undefined) => D,
): Array<R | D> {
  const drafts: DraftRow[] = [
    ...pending.map((entry): DraftRow => ({ kind: "draft", key: entry.id, depth: entry.depth, pending: true, draft: entry })),
    ...(draft ? [{ kind: "draft", key: draft.id, depth: draft.depth, pending: false, draft } satisfies DraftRow] : []),
  ];
  if (!drafts.length) return [...rows];
  const order = draftRule<Array<number | string>>({
    event: "place",
    lines: rows.map(lineOf),
    drafts: drafts.map(({ draft: { id, anchor, depth, replacesTextItem } }) => ({ id, anchor, depth, replacesTextItem })),
    pagePath,
    grouped,
  });
  const byId = new Map(drafts.map((row) => [row.key, row]));
  const result: Array<R | D> = [];
  for (const slot of order) result.push(typeof slot === "number" ? rows[slot]! : toRow(byId.get(slot)!, result.at(-1)));
  return result;
}
