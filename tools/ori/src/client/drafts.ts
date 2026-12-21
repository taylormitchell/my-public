import type { OriBlankTextItemReplacementChoice, OriStoreState } from "./store";
import { multilineTextItems } from "./text-item-text";
import { draftRule } from "./view";

/**
 * A creation draft and the stateless creation rules (EDT-04, EDT-06, BLK-03,
 * BLK-05, NEW-04, NEW-05), from ori-view (`core/ori-view/src/creation.rs`).
 * The open draft and the submitted ones live in ori-view's compose
 * (`compose.ts`); `createDraftEntry` is the one store call a submitted draft
 * makes.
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
  /** The typed shortcut, such as `[] `, that turned a text draft into another type, or a text draft's heading marker, such as `## `, which its field leaves out; Backspace restores it (BLK-05, ORI-218). */
  prefix?: string;
  pasteLines?: boolean;
  /** A blank text item this draft replaces once it commits (NEW-05). */
  replacesTextItem?: { path: string; expectedHash: string; rowKey?: string };
  replacementChoice?: OriBlankTextItemReplacementChoice;
};

/**
 * What a client's profile decides about leaving an empty line (EDT-06). The web
 * keeps it as a blank text item on every exit (DEC-51b, ORI-56); the TUI keeps
 * one only from an explicit Escape on a text draft and abandons the rest. Kept
 * for Taylor: both are registered in editing.md's Client profiles.
 */

/** What an event leaves: the draft still open, closed with nothing created, or submitted with an optional continuation. */
export type DraftStep =
  | { kind: "edit"; id: string; draft: Draft; caret: number; message?: string }
  | { kind: "close"; id: string; trash?: string; restore?: boolean }
  | { kind: "submit"; id: string; next: Draft | null; caret: number };

/** What a creation command creates; a heading is a text draft that starts with its marker. */
export type Creation = "text" | "heading" | "todo" | "folder" | "file" | "md" | "query" | "symlink" | "provider-link";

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

/** The type a typed prefix such as `[] ` turns a text into, and the prefix's length. */
export function typedShortcut(text: string): { type: "todo" | "folder"; length: number } | null {
  const typed = draftRule<Draft>({ event: "type", draft: { id: "", anchor: { directoryPath: "", position: "end" }, depth: 0, type: "text", text: "" }, text });
  return typed.type === "todo" || typed.type === "folder" ? { type: typed.type, length: typed.prefix?.length ?? 0 } : null;
}

/** A draft a client starts once a save lands: where, of what type, with what text, and the caret in it. */
export type Continuation = { point: InsertionPoint; type: DraftType; text: string; caret: number };

/** An existing text item's editor: the entry it edits and where. */
export type TextItemEdit = { path: string; directoryPath: string; depth: number };

/**
 * Enter in a text item editor (BLK-03): a list prefix alone is removed and editing stays; otherwise the
 * text item saves what it keeps, with its identity, and a text draft opens above or below it.
 * A client writes the saved text only when it differs from what the editor started with.
 */
export function enterTextItem(edit: TextItemEdit, text: string, caret: number): { kind: "edit"; text: string; caret: number } | { kind: "save"; text: string; next: Continuation } {
  return draftRule({ event: "enter-text-item", edit, text, caret });
}

/**
 * What a name or title editor continues from (NEW-04): the row's own insertion point, or null on the
 * opened item, whose parent the client reveals; `firstChild` is set on an expanded todo with visible children.
 */
export type RenameTarget = { path: string; type: string; point: InsertionPoint | null; firstChild?: Placement };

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
  if (draft.type === "provider-link") {
    if (choice?.type !== "provider-link") return { path: null };
    const item = await state.createItem({ ...base, title: choice.title, name: `${choice.title}.uri`, type: "file", body: `${choice.uri}\n` });
    return { path: item?.path ?? null };
  }
  const item = await state.createItem({ ...base, title: draft.text, type: draft.type });
  return { path: item?.path ?? null };
}
