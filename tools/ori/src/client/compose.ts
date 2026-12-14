import { createDraftEntry, type Draft, type DraftPolicy, type DraftStep, type DraftType, type Placement } from "./drafts";
import type { OriBlankTextItemReplacementChoice, OriStoreState } from "./store";
import { compose } from "./view";

/**
 * A page's in-between rows for the web and the TUI (ORI-217): ori-view's compose keeps the open draft, the
 * submitted ones and edits of existing rows, and the page's rows place and draw them. This sends each event,
 * creates what the queue hands out, and tells the clients when the page must be built again.
 */
const listeners = new Set<() => void>();
let frame = 0;

function changed(): void {
  frame++;
  for (const listener of listeners) listener();
}

/** Calls `listener` after each event that changes what a page shows. */
export function subscribeCompose(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** Changes with each event that changes what a page shows. */
export const composeFrame = (): number => frame;

export type Insertion = Placement & { depth: number; type: DraftType; text: string; caret?: number };
export type Started = { id: string; draft: Draft; caret: number; left: DraftStep | null };
export type ComposeState = {
  open: { page: string; draft: Draft } | null;
  pending: Array<{ id: string; page: string; status: "saving" | "failed"; created: string | null; error: string | null }>;
  edits: Array<{ key: string; page: string; text: string; status: "editing" | "saving" | "failed" }>;
};

/** What creating needs from a client: its store, and what it does once a draft's entry exists or its create failed. */
export type Creating = { state: () => OriStoreState; created?: (id: string, path: string) => void; failed?: (error: string) => void };

function run<T>(event: { event: string } & Record<string, unknown>): T {
  const answer = compose<T>(event);
  changed();
  return answer;
}

/** Runs what leaving or submitting a draft did: a submitted one is created. */
function step(answer: DraftStep | null, creating: Creating): DraftStep | null {
  if (answer?.kind === "submit") void createPending(creating);
  return answer;
}

/** Opens a draft at an insertion `View.creation` answered, leaving the open one first; `id` and `replacesTextItem` restore or stage one. */
export function startDraft(page: string, insertion: Insertion, policy: DraftPolicy, creating: Creating, extra: { id?: string; replacesTextItem?: Draft["replacesTextItem"] } = {}): Started {
  const started = run<Started>({ event: "start", page, insertion, policy, ...extra });
  step(started.left, creating);
  return started;
}

/** The open draft's field now holds `text`; null without one. */
export function typeDraft(text: string): { draft: Draft; retyped: boolean; caret: number } | null {
  return run({ event: "type", text });
}

/** The type menu or Change draft type (NEW-05). */
export function retypeDraft(type: DraftType, text: string): Draft | null {
  return run<{ draft: Draft } | null>({ event: "retype", type, text })?.draft ?? null;
}

/** Tab or Shift+Tab in the open draft (PLC-05): the container it opened, if its row was closed; null when it cannot move. */
export function shiftDraft(direction: "indent" | "outdent"): { expand: { key: string; path: string } | null } | null {
  return run({ event: "shift", direction });
}

/** A link draft's chosen target, or a replacement's, which the draft shows as `text`. */
export function chooseDraft(choice: OriBlankTextItemReplacementChoice, text: string): void {
  run({ event: "choose", choice, text });
}

/** Text with line breaks pasted into an empty draft: one text item per line (BLK-13). */
export function pasteDraft(text: string): void {
  run({ event: "paste", text });
}

export function enterDraft(caret: number, policy: DraftPolicy, creating: Creating): DraftStep | null {
  return step(run({ event: "enter", caret, policy }), creating);
}

/** Escape, or leaving the field by any other route (EDT-04). */
export function exitDraft(policy: DraftPolicy, creating: Creating): DraftStep | null {
  return step(run({ event: "exit", policy }), creating);
}

/** Backspace in the empty draft (BLK-05). */
export function backspaceDraft(creating: Creating): DraftStep | null {
  return step(run({ event: "backspace" }), creating);
}

/** The open draft goes without creating anything. */
export function dropDraft(): void {
  run({ event: "drop" });
}

export function composeState(): ComposeState {
  return compose({ event: "state" });
}

let creating: Promise<void> | null = null;

/** Creates the submitted drafts one at a time in submission order (EDT-09); a failed one holds the rest back until Retry. */
export function createPending(input: Creating): Promise<void> {
  return (creating ??= pump(input).finally(() => { creating = null; }));
}

async function pump(input: Creating): Promise<void> {
  for (;;) {
    const job = run<(Draft & { page: string; placement: Placement }) | null>({ event: "next" });
    if (!job) return;
    // The entry takes the draft's place in the commit that first lists it, else once the reload is done.
    let listed = false;
    const created = (path: string) => {
      if (listed) return;
      listed = true;
      compose({ event: "created", id: job.id, path });
      input.created?.(job.id, path);
    };
    let outcome: { path: string | null; error?: string } = { path: null };
    try { outcome = await createDraftEntry(input.state(), job, job.placement, created); } catch {}
    if (!outcome.path) {
      const error = outcome.error ?? input.state().error ?? "Creation failed. Retry.";
      run({ event: "failed", id: job.id, error });
      input.failed?.(error);
      return;
    }
    created(outcome.path);
    run({ event: "reloaded", page: job.page });
  }
}

export function retryCreation(id: string, input: Creating): Promise<void> {
  run({ event: "retry", id });
  return createPending(input);
}

/** Drops a failed creation; the drafts after it take its place. */
export function discardCreation(id: string, input: Creating): Promise<void> {
  run({ event: "discard", id });
  return createPending(input);
}

/** Resolves true once every submitted draft has its entry, false as soon as one has failed. */
export function pendingCreations(): Promise<boolean> {
  return new Promise((resolve) => {
    const settled = () => {
      const { pending } = composeState();
      return pending.some((entry) => entry.status === "failed") ? false : pending.length ? null : true;
    };
    const now = settled();
    if (now !== null) return resolve(now);
    const stop = subscribeCompose(() => {
      const result = settled();
      if (result === null) return;
      stop();
      resolve(result);
    });
  });
}

export type Edit = { page: string; key: string; path: string; text: string; textItem: boolean };

/** An existing row's text, a text item's or an item's title, starts being edited: its row is in its editor. */
export function startEdit(edit: Edit): void {
  run({ event: "edit", ...edit });
}

/** The editor of `key` closed without saving. */
export function cancelEdit(key: string): void {
  run({ event: "cancel", key });
}

/** The editor of `key` left with `text`: whether to save it (EDT-05). Every row of the item shows `text` from this frame on until the reload after the save shows it. */
export function commitEdit(key: string, text: string): boolean {
  return run<{ save: boolean }>({ event: "commit", key, text }).save;
}

/** The save of `key` answered and `page` reloaded. */
export function editSaved(page: string, key: string): void {
  compose({ event: "saved", key });
  run({ event: "reloaded", page });
}

export function editFailed(key: string, error: string): void {
  run({ event: "edit-failed", key, error });
}
