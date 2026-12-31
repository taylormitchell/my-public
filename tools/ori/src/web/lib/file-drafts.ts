import { create } from "zustand";
import { z } from "zod";
import { fileKind, mergeText, type TextMergeEdit } from "../../client/view";
import { activeBackend } from "./backend";
import { store } from "./api";

type Version = { body: string; hash: string };

/**
 * A file's text as its editor has it and the stored version it was typed over. It lives outside the editor, so a save
 * outlasts the page it began on. It is saved a while after the last key (`saveAfterMs`), and at once by `saveFile`.
 */
export type FileDraft = {
  text: string;
  base: Version;
  /** What a version from elsewhere last changed in the text `from`, for the editor to apply where the caret is not. */
  merged: { from: string; edits: TextMergeEdit[] } | null;
  /** Both that version and the typing changed the same lines, which are now in the text twice. */
  both: boolean;
  /** Why the last save failed; it is tried again until it succeeds. */
  failure: string | null;
};

export const useFileDrafts = create<Record<string, FileDraft>>(() => ({}));

export const editorText = (body: string): string => body.replace(/\r\n/g, "\n");
const unsaved = (draft: FileDraft): boolean => draft.text !== editorText(draft.base.body);

/** Keeps a file that used CRLF throughout on CRLF, since editors work with LF. */
const storedText = (source: string, text: string): string =>
  source.includes("\r\n") && !source.replace(/\r\n/g, "").includes("\n") ? text.replace(/\n/g, "\r\n") : text;

const RETRY_MS = [3_000, 10_000, 30_000, 60_000];
type Run = { timer?: ReturnType<typeof setTimeout>; saving?: Promise<boolean>; /** What the saves since the last one that was confirmed tried to write; any of them may have arrived. */ sent: string[]; failures: number; /** The page said that the last save failed, after its editor closed. */ told: boolean; continues: boolean; editors: number };
const runs = new Map<string, Run>();
const runOf = (path: string): Run => {
  let run = runs.get(path);
  if (!run) runs.set(path, run = { sent: [], failures: 0, told: false, continues: false, editors: 0 });
  return run;
};

function put(path: string, change: Partial<FileDraft>): FileDraft {
  const next = { ...useFileDrafts.getState()[path]!, ...change };
  useFileDrafts.setState({ [path]: next });
  keep(path, next);
  return next;
}

/** Takes in a version of the file from elsewhere: its changes join the typing. `was` is what both came from. */
function take(path: string, theirs: Version, was = useFileDrafts.getState()[path]!.base.body): FileDraft {
  const draft = useFileDrafts.getState()[path]!;
  const { edits, both } = mergeText(editorText(was), draft.text, editorText(theirs.body));
  let text = draft.text;
  for (const edit of [...edits].reverse()) text = text.slice(0, edit.start) + edit.text + text.slice(edit.end);
  return put(path, { text, base: theirs, merged: edits.length ? { from: draft.text, edits } : draft.merged, both: draft.both || both });
}

/** Opens a file's draft for an editor, and answers what closes it: the draft goes once it is saved and no editor has it. */
export function editFile(path: string, stored: Version): () => void {
  if (!useFileDrafts.getState()[path]) useFileDrafts.setState({ [path]: { text: editorText(stored.body), base: stored, merged: null, both: false, failure: null } });
  const run = runOf(path);
  run.editors += 1;
  return () => {
    run.editors -= 1;
    void saveFile(path).then((saved) => { if (saved) release(path); });
  };
}

function release(path: string): void {
  const run = runs.get(path);
  const draft = useFileDrafts.getState()[path];
  if (run?.editors || run?.saving || (draft && unsaved(draft))) return;
  // The page would show the older text the store still has.
  const stored = store.getState().contentByPath[path];
  if (draft && stored?.contentHash && stored.contentHash !== draft.base.hash) return;
  runs.delete(path);
  useFileDrafts.setState((drafts) => { const { [path]: _, ...others } = drafts; return others; }, true);
}

/** The store read a new version: an editor with nothing unsaved shows it, and one with typing meets it at its save (EDT-11). */
export function followFile(path: string, stored: Version): void {
  const draft = useFileDrafts.getState()[path];
  if (!draft || unsaved(draft) || runs.get(path)?.saving) return;
  if (draft.base.hash !== stored.hash) take(path, stored);
  release(path);
}

export function typeInFile(path: string, text: string): void {
  const draft = useFileDrafts.getState()[path];
  if (!draft || draft.text === text) return;
  const next = put(path, { text });
  const run = runOf(path);
  if (run.failures) return;
  clearTimeout(run.timer);
  if (unsaved(next)) run.timer = setTimeout(() => void saveFile(path), fileKind(path).saveAfterMs);
}

export function acceptBoth(path: string): void {
  if (useFileDrafts.getState()[path]) put(path, { both: false });
}

/** Saves what is unsaved now, and answers whether the file then holds the text. */
export function saveFile(path: string): Promise<boolean> {
  const run = runOf(path);
  clearTimeout(run.timer);
  run.saving ??= save(path, run).finally(() => {
    run.saving = undefined;
    if (!run.editors) release(path);
  });
  return run.saving;
}

/** What leaving a page waits for: the save, but not a slow one, which goes on without the page. */
export async function leaveFile(path: string): Promise<true> {
  if (useFileDrafts.getState()[path]) await Promise.race([saveFile(path), new Promise((resolve) => setTimeout(resolve, 400))]);
  return true;
}

export function saveFiles(): void {
  for (const [path, draft] of Object.entries(useFileDrafts.getState())) if (unsaved(draft)) void saveFile(path);
}

async function save(path: string, run: Run): Promise<boolean> {
  for (;;) {
    const draft = useFileDrafts.getState()[path];
    if (!draft || !unsaved(draft)) {
      run.failures = 0;
      run.told = false;
      if (draft?.failure) put(path, { failure: null });
      return true;
    }
    const body = storedText(draft.base.body, draft.text);
    if (run.sent.at(-1) !== body) run.sent = [...run.sent.slice(-4), body];
    keep(path, draft);
    const outcome = await store.getState().saveText({ path, body, expectedHash: draft.base.hash, kind: "content", autosave: true, continues: run.continues });
    if (outcome.ok) {
      run.continues = true;
      const saved = { body, hash: await sha256(body) };
      put(path, { base: saved, failure: null });
      run.failures = 0;
      run.told = false;
      run.sent = [];
      const stored = store.getState().contentByPath[path];
      if (stored?.contentHash && stored.body !== null && stored.contentHash !== saved.hash && stored.contentHash !== draft.base.hash) take(path, { body: stored.body, hash: stored.contentHash });
      continue;
    }
    const theirs = outcome.kind === "conflict" ? await store.getState().readTextVersion(path) : null;
    if (theirs?.contentHash && theirs.contentHash !== draft.base.hash && theirs.body !== null) {
      // A save whose answer was lost comes back as a conflict with what it wrote.
      const mine = run.sent.some((sent) => editorText(theirs.body!).trimEnd() === editorText(sent).trimEnd());
      take(path, { body: theirs.body, hash: theirs.contentHash }, mine ? theirs.body : undefined);
      continue;
    }
    const wait = RETRY_MS[Math.min(run.failures, RETRY_MS.length - 1)]!;
    run.failures += 1;
    put(path, { failure: outcome.message });
    if (!run.editors && !run.told) store.setState({ error: `${path.slice(path.lastIndexOf("/") + 1)} is not saved yet: ${outcome.message}. Your text is kept on this device and Ori tries again.` });
    run.told ||= !run.editors;
    run.timer = setTimeout(() => void saveFile(path), wait);
    return false;
  }
}

async function sha256(body: string): Promise<string> {
  // Without it (plain HTTP) the next save meets its own text as a conflict and goes on from there.
  if (!crypto.subtle) return "";
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(body));
  return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}

// What is unsaved is also in local storage, so it outlasts the tab. The tab that has it open holds a lock with the tab's
// name, and the next start of Ori saves what no open tab has.
const prefix = `ori:file-draft:${activeBackend.url}:`;
const tab = `ori:tab:${Math.random().toString(36).slice(2)}`;
void navigator.locks?.request(tab, () => new Promise(() => {})).catch(() => undefined);
const record = z.object({ text: z.string(), base: z.object({ body: z.string(), hash: z.string() }), sent: z.array(z.string()), tab: z.string() });

function keep(path: string, draft: FileDraft): void {
  try {
    if (unsaved(draft)) localStorage.setItem(prefix + path, JSON.stringify({ text: draft.text, base: draft.base, sent: runs.get(path)?.sent ?? [], tab }));
    else localStorage.removeItem(prefix + path);
  } catch {}
}

/** Saves what is unsaved when the page is hidden, closed or back online, and what a closed tab left behind. */
export function installFileSaves(): () => void {
  void saveFilesLeftBehind();
  document.addEventListener("visibilitychange", saveFiles);
  window.addEventListener("pagehide", saveFiles);
  window.addEventListener("beforeunload", saveFiles);
  window.addEventListener("online", saveFiles);
  return () => {
    document.removeEventListener("visibilitychange", saveFiles);
    window.removeEventListener("pagehide", saveFiles);
    window.removeEventListener("beforeunload", saveFiles);
    window.removeEventListener("online", saveFiles);
  };
}

async function saveFilesLeftBehind(): Promise<void> {
  const left = Object.keys(localStorage).filter((key) => key.startsWith(prefix));
  if (!left.length || !navigator.locks) return;
  const open = new Set((await navigator.locks.query()).held?.map((lock) => lock.name));
  for (const key of left) {
    const path = key.slice(prefix.length);
    let kept: z.infer<typeof record>;
    try { kept = record.parse(JSON.parse(localStorage.getItem(key) ?? "")); } catch { continue; }
    if (open.has(kept.tab)) continue;
    const draft = useFileDrafts.getState()[path];
    if (draft && unsaved(draft)) continue;
    runOf(path).sent = kept.sent;
    useFileDrafts.setState({ [path]: { text: kept.text, base: kept.base, merged: null, both: false, failure: null } });
    void saveFile(path);
  }
}
