import { create } from "zustand";
import { isFlatLayout } from "../../shared/layout";
import { creationInsertion, defaultDraftType } from "../../client/view";
import {
  backspaceDraft,
  enterDraft,
  exitDraft,
  newDraft,
  newDraftId,
  pendingQueue,
  retypeDraft,
  settleAnchor,
  typeDraft,
  type Anchor,
  type Draft,
  type DraftPolicy,
  type DraftStep,
  type DraftType,
  type InsertionPoint,
  type PendingDraft,
  type Placement,
} from "../../client/drafts";
import type { OriBlankTextItemReplacementChoice } from "../../client/store";
import { entryRowKey } from "../../client/rows";
import { parentItemPath } from "../../client/types";
import { store } from "./api";
import { keepKeyboardOpen } from "./keyboard";
import { watchRestoredRow } from "./row-cursor";
import { clearRecovery, commitEditorsBeforeLeave, readRecovery, registerEditorLeaveGuard, writeRecovery } from "./editor-recovery";
import { z } from "zod";

/**
 * The web's inline composition: the one field being edited, the draft being
 * typed, and drafts already submitted but not yet on disk. What each event does
 * to a draft is `src/client/drafts.ts`, and its `pendingQueue` creates
 * submitted drafts; this holds them in a store, recovers the open draft after a
 * reload, and holds leaving the page until pending creations finish.
 */
type ComposeState = {
  draft: Draft | null;
  pending: PendingDraft[];
  /** The row key or draft id whose field has focus, and where its caret starts. */
  editing: { key: string; caret: number; baseText?: string; baseVersion?: string; recoveredText?: string } | null;
  recovery: boolean;
  recoverDraft(): void;
  retryPending(id: string): void;
  restoreReplacedTextItem(): void;
  /** Leaves a link chooser: a replacement restores its text item, a new draft becomes an empty text draft. */
  cancelLinkChoice(): void;
  edit(key: string, caret: number, recover?: boolean): void;
  stopEditing(key: string): void;
  startDraft(input: { placement: Placement; depth: number; type?: DraftType; text?: string; caret?: number }): void;
  setDraftText(text: string): void;
  /** Re-anchors the active draft, as indenting or outdenting it. */
  moveDraft(placement: Placement, depth: number): void;
  setDraftType(type: DraftType, text: string): void;
  chooseReplacementTarget(choice: OriBlankTextItemReplacementChoice, displayText: string): void;
  pasteDraft(text: string): void;
  stageTextItemReplacement(input: { rowKey: string; textItemPath: string; directoryPath: string; depth: number; type: OriBlankTextItemReplacementChoice["type"]; text: string; expectedHash: string }): void;
  /** Enter with the caret at `caret`. */
  /** True when Enter submitted the draft, so a new draft or the row takes focus next. */
  enterDraft(caret: number): boolean;
  /** Escape, or leaving the field by any other route. */
  exitDraft(how: "escape" | "leave"): void;
  /** Backspace in the empty draft; true when it deleted the line. */
  backspaceDraft(): boolean;
};

let editorSwitches = 0;

/** True between leaving one editor and opening the next, when no editor is open but focus shouldn't fall back to a row. */
export function isSwitchingEditors(): boolean {
  return editorSwitches > 0;
}

/** Every exit keeps an empty line on the web (editing.md Web profile, EDT-06). */
const policy = (): DraftPolicy => ({ flat: isFlatLayout(store.getState().layout), keepsEmptyLineOnLeave: true });

const placementSchema = z.object({ directoryPath: z.string(), relativeTo: z.string().optional(), position: z.enum(["top", "above", "below", "end"]) });
const replacementChoiceSchema = z.discriminatedUnion("type", [
  z.object({ type: z.literal("todo"), title: z.string() }),
  z.object({ type: z.literal("query"), title: z.string() }),
  z.object({ type: z.literal("folder"), name: z.string() }),
  z.object({ type: z.literal("file"), name: z.string() }),
  z.object({ type: z.literal("md"), name: z.string() }),
  z.object({ type: z.literal("symlink"), targetPath: z.string() }),
  z.object({ type: z.literal("session-link"), title: z.string(), sessionUri: z.string() }),
]);
const draftSchema = z.object({ id: z.string(), anchor: z.union([placementSchema, z.object({ directoryPath: z.string(), pending: z.string(), position: z.enum(["above", "below"]) })]), depth: z.number(), type: z.enum(["text", "todo", "folder", "file", "md", "query", "symlink", "session-link"]), text: z.string(), prefix: z.string().optional(), replacesTextItem: z.object({ path: z.string(), expectedHash: z.string(), rowKey: z.string().optional() }).optional(), replacementChoice: replacementChoiceSchema.optional() });
const recoveryRecord = readRecovery("creation");
const recovered = (() => {
  try { return recoveryRecord ? draftSchema.parse(JSON.parse(recoveryRecord.context)) : null; } catch { return null; }
})();

export function protectDraftAnchor(draft: Draft): void {
  let anchor: Anchor = draft.anchor;
  const seen = new Set<string>();
  while ("pending" in anchor && !seen.has(anchor.pending)) {
    const pending = anchor.pending;
    seen.add(pending);
    const previous = useCompose.getState().pending.find((candidate) => candidate.id === pending);
    if (!previous) break;
    anchor = previous.anchor;
  }
  const directory = store.getState().directoriesByPath[anchor.directoryPath];
  const path = !("pending" in anchor) ? anchor.relativeTo ?? directory?.entries.at(-1)?.path : undefined;
  const rowKey = draft.replacesTextItem?.rowKey ?? (path ? `directory:${anchor.directoryPath}:entry:${path}` : null);
  if (rowKey) store.getState().protectInteraction(draft.id, [rowKey]);
}

const queue = pendingQueue({
  state: store.getState,
  onSettled: (draft, path) => {
    store.getState().releaseInteraction(draft.id);
    const continuation = useCompose.getState().draft;
    if (!continuation) {
      watchRestoredRow(entryRowKey(parentItemPath(path), path));
      return;
    }
    const settled = { ...continuation, anchor: settleAnchor(continuation.anchor, draft.id, path) };
    useCompose.setState({ draft: settled });
    protectDraftAnchor(settled);
  },
});

export const useCompose = create<ComposeState>((set, get) => {
  queue.subscribe(() => set({ pending: queue.drafts() }));

  /** Runs what an event did to the active draft: keep editing it, close it, or queue its creation. */
  const run = (active: Draft, step: DraftStep): boolean => {
    if (step.kind === "edit") {
      if (step.draft !== active) set({ draft: step.draft, editing: { key: step.draft.id, caret: step.caret } });
      return false;
    }
    clearRecovery("creation");
    const closing = (state: ComposeState) => (state.editing?.key === active.id ? null : state.editing);
    if (step.kind === "close" && step.restore) {
      get().restoreReplacedTextItem();
      return false;
    }
    if (step.kind === "close") {
      store.getState().releaseInteraction(active.id);
      set((state) => ({ draft: null, editing: closing(state) }));
      if (step.trash) void store.getState().removeEntries([step.trash]);
      return true;
    }
    set((state) => ({
      draft: step.next,
      editing: step.next ? { key: step.next.id, caret: step.caret } : closing(state),
    }));
    void queue.submit(step.submit);
    if (step.next) protectDraftAnchor(step.next);
    return true;
  };
  const active = () => (get().recovery ? null : get().draft);

  return {
    draft: recovered,
    pending: [],
    editing: null,
    recovery: !!recovered,
    recoverDraft: () => { const draft = get().draft; if (draft) set({ recovery: false, editing: { key: draft.id, caret: draft.text.length } }); },
    retryPending: (id) => { void queue.retry(id); },
    cancelLinkChoice: () => {
      const draft = get().draft;
      if (!draft) return;
      if (draft.replacesTextItem) get().restoreReplacedTextItem();
      else get().setDraftType("text", "");
    },
    restoreReplacedTextItem: () => {
      const draft = get().draft;
      const replacement = draft?.replacesTextItem;
      if (!draft || !replacement) return;
      store.getState().releaseInteraction(draft.id);
      set({ draft: null, recovery: false, editing: { key: replacement.rowKey ?? `directory:${draft.anchor.directoryPath}:entry:${replacement.path}`, caret: 0, baseText: "", baseVersion: replacement.expectedHash } });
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

    stopEditing: (key) => {
      if (get().editing?.key === key) set({ editing: null });
    },

    startDraft: ({ placement, depth, type, text = "", caret = 0 }) => {
      const start = () => {
        get().exitDraft("leave");
        const draft = newDraft({ placement, depth }, type ?? defaultDraftType(store.getState(), placement.directoryPath, text), text);
        set({ draft, recovery: false, editing: { key: draft.id, caret } });
        protectDraftAnchor(draft);
      };
      void commitEditorsBeforeLeave().then((ok) => { if (ok) start(); });
    },

    stageTextItemReplacement: ({ rowKey, textItemPath, directoryPath, depth, type, text, expectedHash }) => {
      const active = get().editing;
      if (!active || active.key !== rowKey) return;
      clearRecovery(`text-item:${textItemPath}`);
      const draft: Draft = {
        id: newDraftId(),
        anchor: { directoryPath, relativeTo: textItemPath, position: "above" },
        depth,
        type,
        text,
        replacesTextItem: { path: textItemPath, expectedHash, rowKey },
      };
      set({ draft, recovery: false, editing: { key: draft.id, caret: text.length } });
      protectDraftAnchor(draft);
    },

    setDraftText: (text) => {
      const draft = get().draft;
      if (draft) set({ draft: typeDraft(draft, text) });
    },

    moveDraft: (placement, depth) => {
      const draft = get().draft;
      if (!draft) return;
      const moved = { ...draft, anchor: placement, depth };
      set({ draft: moved });
      protectDraftAnchor(moved);
    },

    setDraftType: (type, text) => {
      const draft = get().draft;
      if (draft) set({ draft: retypeDraft(draft, type, text), editing: { key: draft.id, caret: text.length } });
    },
    chooseReplacementTarget: (choice, displayText) => {
      const draft = get().draft;
      if (!draft || draft.type !== choice.type || (!draft.replacesTextItem && choice.type !== "symlink" && choice.type !== "session-link")) return;
      set({ draft: { ...draft, text: displayText, replacementChoice: choice } });
      get().exitDraft("escape");
    },
    pasteDraft: (text) => {
      const draft = get().draft;
      if (!draft) return;
      set({ draft: { ...draft, type: "text", text, pasteLines: true } });
      get().exitDraft("escape");
    },

    enterDraft: (caret) => { const draft = active(); return draft ? run(draft, enterDraft(draft, caret, policy())) : false; },
    exitDraft: (how) => { const draft = active(); if (draft) run(draft, exitDraft(draft, how, policy())); },
    backspaceDraft: () => { const draft = active(); return draft ? run(draft, backspaceDraft(draft)) : false; },
  };
});

useCompose.subscribe((state) => {
  if (state.draft && !state.recovery) writeRecovery("creation", { text: state.draft.text, baseText: "", baseVersion: null, context: JSON.stringify(state.draft) });
});

export const awaitPendingCreates = queue.idle;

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
