import { create } from "zustand";
import { isFlatLayout } from "../../shared/layout";
import { creationInsertion, defaultDraftType, viewLoaded } from "../../client/view";
import type { Draft, DraftPolicy, DraftStep, DraftType, InsertionPoint, Placement } from "../../client/drafts";
import * as composer from "../../client/compose";
import type { OriBlankTextItemReplacementChoice } from "../../client/store";
import { entryRowKey } from "../../client/rows";
import { parentItemPath } from "../../client/types";
import { store } from "./api";
import { keepKeyboardOpen } from "./keyboard";
import { watchRestoredRow } from "./row-cursor";
import { clearRecovery, commitEditorsBeforeLeave, readRecovery, registerEditorLeaveGuard, writeRecovery } from "./editor-recovery";
import { z } from "zod";

/**
 * The web's inline composition: the one field being edited and where its caret starts. The open draft, the
 * submitted ones and the edits being saved are ori-view's compose (`src/client/compose.ts`), which places and
 * draws them among the page's rows; `draft` is its open draft for the editor, and `frame` changes whenever the
 * page must be built again. This also recovers the open draft after a reload and holds leaving the page until
 * pending creations finish.
 */
type ComposeState = {
  draft: Draft | null;
  frame: number;
  /** The row key or draft id whose field has focus, where its caret starts, and an editor reopened after its save failed. */
  editing: { key: string; caret: number; baseText?: string; baseVersion?: string; recoveredText?: string; error?: string } | null;
  recovery: boolean;
  recoverDraft(): void;
  retryPending(id: string): void;
  /** Leaves a link chooser: a replacement restores its text item, a new draft becomes an empty text draft. */
  cancelLinkChoice(): void;
  edit(key: string, caret: number, recover?: boolean): void;
  /** Opens the editor of `key` again with the text whose save failed and why, unless another editor is open. */
  reopen(key: string, input: { text: string; baseText?: string; baseVersion?: string; error: string }): void;
  stopEditing(key: string): void;
  startDraft(input: { placement: Placement; depth: number; type?: DraftType; text?: string; caret?: number }): void;
  setDraftText(text: string): void;
  /** Tab or Shift+Tab: indents or outdents the active draft. */
  shiftDraft(direction: "indent" | "outdent"): void;
  setDraftType(type: DraftType, text: string): void;
  chooseReplacementTarget(choice: OriBlankTextItemReplacementChoice, displayText: string): void;
  pasteDraft(text: string): void;
  stageTextItemReplacement(input: { rowKey: string; textItemPath: string; directoryPath: string; depth: number; type: OriBlankTextItemReplacementChoice["type"]; text: string; expectedHash: string }): void;
  /** Enter with the caret at `caret`. */
  /** True when Enter submitted the draft, so a new draft or the row takes focus next. */
  enterDraft(caret: number): boolean;
  /** Escape, or leaving the field by any other route. */
  exitDraft(): void;
  /** Backspace in the empty draft; true when it deleted the line. */
  backspaceDraft(): boolean;
};

let editorSwitches = 0;

/** True between leaving one editor and opening the next, when no editor is open but focus shouldn't fall back to a row. */
export function isSwitchingEditors(): boolean {
  return editorSwitches > 0;
}

const policy = (): DraftPolicy => ({ flat: isFlatLayout(store.getState().layout) });
const creating: composer.Creating = {
  state: store.getState,
  created: (id, path) => {
    store.getState().releaseInteraction(id);
    if (!useCompose.getState().draft) watchRestoredRow(entryRowKey(parentItemPath(path), path));
  },
};

const placementSchema = z.object({ directoryPath: z.string(), relativeTo: z.string().optional(), position: z.enum(["top", "above", "below", "end"]) });
const recoverySchema = z.object({
  page: z.string(),
  draft: z.object({ anchor: z.union([placementSchema, z.object({ directoryPath: z.string(), pending: z.string(), position: z.enum(["above", "below"]) })]), depth: z.number(), type: z.enum(["text", "todo", "folder", "file", "md", "query", "symlink", "provider-link"]), text: z.string(), replacesTextItem: z.object({ path: z.string(), expectedHash: z.string(), rowKey: z.string().optional() }).optional() }),
});
const recovered = (() => {
  const record = readRecovery("creation");
  try { return record ? recoverySchema.parse(JSON.parse(record.context)) : null; } catch { return null; }
})();

/** Keeps the row a draft goes beside on screen while the draft waits on it. */
function protectDraftAnchor(draft: Draft): void {
  if ("pending" in draft.anchor) return;
  const path = draft.anchor.relativeTo ?? store.getState().directoriesByPath[draft.anchor.directoryPath]?.entries.at(-1)?.path;
  const rowKey = draft.replacesTextItem?.rowKey ?? (path ? entryRowKey(draft.anchor.directoryPath, path) : null);
  if (rowKey) store.getState().protectInteraction(draft.id, [rowKey]);
}

export const useCompose = create<ComposeState>((set, get) => {
  /** Goes back to editing the blank text item a replacement draft would have replaced (NEW-05). */
  const restore = (draft: Draft) => {
    const replacement = draft.replacesTextItem;
    if (!replacement) return;
    store.getState().releaseInteraction(draft.id);
    composer.dropDraft();
    set({ recovery: false, editing: { key: replacement.rowKey ?? entryRowKey(draft.anchor.directoryPath, replacement.path), caret: 0, baseText: "", baseVersion: replacement.expectedHash } });
  };
  /** Runs what an event did to the open draft: keep editing it, close it, or submit it and edit its continuation. */
  const run = (active: Draft, step: DraftStep | null): boolean => {
    if (!step || step.kind === "edit") {
      if (step) set({ editing: { key: step.draft.id, caret: step.caret } });
      return false;
    }
    clearRecovery("creation");
    const closing = (state: ComposeState) => (state.editing?.key === active.id ? null : state.editing);
    if (step.kind === "close" && step.restore) {
      restore(active);
      return false;
    }
    if (step.kind === "close") {
      store.getState().releaseInteraction(active.id);
      set((state) => ({ editing: closing(state) }));
      if (step.trash) void store.getState().removeEntries([step.trash]);
      return true;
    }
    set((state) => ({ editing: step.next ? { key: step.next.id, caret: step.caret } : closing(state) }));
    if (step.next) protectDraftAnchor(step.next);
    return true;
  };
  const active = () => (get().recovery ? null : get().draft);
  const start = (page: string, insertion: composer.Insertion, extra: { replacesTextItem?: Draft["replacesTextItem"] } = {}) => {
    if (get().recovery) composer.dropDraft();
    const started = composer.startDraft(page, insertion, policy(), creating, extra);
    if (started.left?.kind === "close" && started.left.trash) void store.getState().removeEntries([started.left.trash]);
    set({ recovery: false, editing: { key: started.id, caret: started.caret } });
    protectDraftAnchor(started.draft);
  };

  return {
    draft: null,
    frame: 0,
    editing: null,
    recovery: false,
    recoverDraft: () => { const draft = get().draft; if (draft) set({ recovery: false, editing: { key: draft.id, caret: draft.text.length } }); },
    retryPending: (id) => { void composer.retryCreation(id, creating); },
    cancelLinkChoice: () => {
      const draft = get().draft;
      if (!draft) return;
      if (draft.replacesTextItem) restore(draft);
      else get().setDraftType("text", "");
    },

    edit: (key, caret, recover = false) => {
      void (async () => {
        editorSwitches++;
        try {
          if (!await commitEditorsBeforeLeave()) return;
          const state = store.getState();
          const entry = Object.entries(state.directoriesByPath).flatMap(([directoryPath, directory]) =>
            directory.entries.filter((candidate) => `directory:${directoryPath}:entry:${candidate.path}` === key && candidate.rawText !== null),
          )[0];
          const path = entry?.path;
          if (!path) { set({ editing: { key, caret } }); return; }
          const rawText = entry?.rawText ?? state.contentByPath[path]?.body?.replace(/\n$/, "") ?? "";
          const recovery = readRecovery(`text-item:${path}`);
          if (recovery) {
            set({ editing: { key, caret, baseText: recovery.baseText, baseVersion: recovery.baseVersion ?? undefined, recoveredText: recover ? recovery.text : undefined } });
            return;
          }
          const content = await store.getState().readTextVersion(path);
          const source = content && content.item.path === path && content.body !== null && content.contentHash !== null
            ? { text: content.body.replace(/\n$/, ""), version: content.contentHash }
            : null;
          set({ editing: { key, caret, baseText: source?.text ?? rawText, baseVersion: source?.version } });
        } finally {
          editorSwitches--;
        }
      })();
    },

    reopen: (key, { text, baseText, baseVersion, error }) => {
      if (get().editing || get().draft) return;
      set({ editing: { key, caret: text.length, baseText, baseVersion, recoveredText: text, error } });
    },

    stopEditing: (key) => {
      if (get().editing?.key === key) set({ editing: null });
    },

    startDraft: ({ placement, depth, type, text = "", caret = 0 }) => {
      const page = store.getState().currentPath;
      void commitEditorsBeforeLeave().then((ok) => {
        if (ok) start(page, { ...placement, depth, type: type ?? defaultDraftType(store.getState(), placement.directoryPath, text), text, caret });
      });
    },

    stageTextItemReplacement: ({ rowKey, textItemPath, directoryPath, depth, type, text, expectedHash }) => {
      const active = get().editing;
      if (!active || active.key !== rowKey) return;
      clearRecovery(`text-item:${textItemPath}`);
      start(store.getState().currentPath, { directoryPath, relativeTo: textItemPath, position: "above", depth, type, text }, { replacesTextItem: { path: textItemPath, expectedHash, rowKey } });
    },

    setDraftText: (text) => {
      if (!get().draft) return;
      const typed = composer.typeDraft(text);
      if (typed?.retyped) set({ editing: { key: typed.draft.id, caret: typed.caret } });
    },

    shiftDraft: (direction) => {
      if (!get().draft) return;
      const shifted = composer.shiftDraft(direction);
      if (shifted?.expand) void store.getState().toggleExpand(shifted.expand.key, shifted.expand.path);
      if (get().draft) protectDraftAnchor(get().draft!);
    },

    setDraftType: (type, text) => {
      const draft = get().draft;
      if (draft && composer.retypeDraft(type, text)) set({ editing: { key: draft.id, caret: text.length } });
    },
    chooseReplacementTarget: (choice, displayText) => {
      const draft = get().draft;
      if (!draft || draft.type !== choice.type || (!draft.replacesTextItem && choice.type !== "symlink" && choice.type !== "provider-link")) return;
      composer.chooseDraft(choice, displayText);
      get().exitDraft();
    },
    pasteDraft: (text) => {
      if (!get().draft) return;
      composer.pasteDraft(text);
      get().exitDraft();
    },

    enterDraft: (caret) => { const draft = active(); return draft ? run(draft, composer.enterDraft(caret, policy(), creating)) : false; },
    exitDraft: () => { const draft = active(); if (draft) run(draft, composer.exitDraft(policy(), creating)); },
    backspaceDraft: () => { const draft = active(); return draft ? run(draft, composer.backspaceDraft(creating)) : false; },
  };
});

composer.subscribeCompose(() => {
  const open = composer.composeState().open;
  const draft = open?.draft ?? null;
  useCompose.setState({ draft, frame: composer.composeFrame() });
  if (draft && !useCompose.getState().recovery) writeRecovery("creation", { text: draft.text, baseText: "", baseVersion: null, context: JSON.stringify({ page: open!.page, draft }) });
});

if (recovered) {
  void viewLoaded().then(() => {
    const { page, draft } = recovered;
    const anchor = "pending" in draft.anchor ? { directoryPath: draft.anchor.directoryPath, position: "end" as const } : draft.anchor;
    useCompose.setState({ recovery: true });
    composer.startDraft(page, { ...anchor, depth: draft.depth, type: draft.type, text: draft.text }, policy(), creating, { replacesTextItem: draft.replacesTextItem });
  });
}

export const awaitPendingCreates = composer.pendingCreations;

registerEditorLeaveGuard("pending-creations", awaitPendingCreates);

/** Starts a draft at the insertion point, or at the top of a page's listing without one; call it inside the tap. */
export function startDraftAt(point: InsertionPoint | null | undefined, pagePath: string, type?: DraftType, text = ""): void {
  keepKeyboardOpen();
  const top = (): InsertionPoint => {
    const insertion = creationInsertion(store.getState(), "item.create", []);
    return insertion && insertion.directoryPath === pagePath
      ? { placement: { directoryPath: insertion.directoryPath, relativeTo: insertion.relativeTo, position: insertion.position }, depth: 0 }
      : { placement: { directoryPath: pagePath, position: "top" }, depth: 0 };
  };
  useCompose.getState().startDraft({ ...(point ?? top()), type, text, caret: text.length });
}

export function startDraftAtTop(pagePath: string, type?: DraftType): void {
  startDraftAt(null, pagePath, type);
}
