import { spawnSync } from "node:child_process";
import {
  readFileSync,
  renameSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { headingLinkUri } from "../../server/link";
import type { OriClipboard, OriClipboardEntry } from "../../client/clipboard";

export type { OriClipboard, OriClipboardEntry };

type SharedClipboard = {
  version: 1;
  scope: string;
  text: string;
  clipboard: OriClipboard;
};

/** One file per user, shared by every TUI on the machine; `ORI_CLIPBOARD_FILE` moves it, as the journeys do. */
export const sharedClipboardPath = () => process.env.ORI_CLIPBOARD_FILE ?? join(tmpdir(), `ori-clipboard-${process.getuid?.() ?? "user"}.json`);

export function clipboardText(clipboard: OriClipboard, scope = ""): string {
  return clipboard.entries
    .map((entry) => {
       if (entry.kind === "entry")
         return scope ? resolve(scope, entry.path) : entry.path;
       if (entry.kind === "heading-link")
          return headingLinkUri(entry);
       if (entry.kind === "cut-entry")
         return scope ? resolve(scope, entry.path) : entry.path;
       return entry.text;
    })
    .join("\n");
}

export function writeTerminalClipboard(
  text: string,
  clipboard: OriClipboard = { entries: textEntries(text) },
  scope = "",
): void {
  if (!process.stdout.isTTY) {
    writeSharedClipboard({ version: 1, scope, text, clipboard });
    return;
  }
  if (process.platform === "darwin") {
    const result = spawnSync("pbcopy", { input: text });
    if (result.status === 0) {
      writeSharedClipboard({ version: 1, scope, text, clipboard });
      return;
    }
  }
  process.stdout.write(
    `\u001b]52;c;${Buffer.from(text, "utf8").toString("base64")}\u0007`,
  );
  writeSharedClipboard({ version: 1, scope, text, clipboard });
}

export function clipboardForPaste(
  localClipboard: OriClipboard | null,
  scope: string,
): OriClipboard | null {
  const terminalText = readTerminalClipboard();
  const shared = readSharedClipboard();
  if (terminalText === null) {
    if (shared?.scope === scope) return shared.clipboard;
    if (shared) return { entries: textEntries(shared.text) };
    return localClipboard;
  }
  if (shared?.scope === scope && shared.text === terminalText)
    return shared.clipboard;
  if (
    localClipboard &&
    clipboardText(localClipboard, scope) === terminalText
  )
    return localClipboard;

  const entries = textEntries(terminalText);
  return entries.length > 0 ? { entries } : null;
}

/** The Ori clipboard another TUI process on this machine last wrote, as text when it was for another workspace (CLP-01). */
export function sharedClipboard(scope: string): OriClipboard | null {
  const shared = readSharedClipboard();
  if (!shared) return null;
  return shared.scope === scope ? shared.clipboard : { entries: textEntries(shared.text) };
}

function textEntries(text: string): OriClipboardEntry[] {
  if (text === "") return [];
  const lines = text.replace(/\r\n?/g, "\n").split("\n");
  if (lines.at(-1) === "") lines.pop();
  return lines.map((line) => ({ kind: "text", text: line }));
}

function readTerminalClipboard(): string | null {
  if (process.platform !== "darwin") return null;
  const result = spawnSync("pbpaste", { encoding: "utf8" });
  return result.status === 0 ? result.stdout : null;
}

function writeSharedClipboard(shared: SharedClipboard): void {
  const temporaryPath = `${sharedClipboardPath()}.${process.pid}`;
  try {
    writeFileSync(temporaryPath, JSON.stringify(shared), { mode: 0o600 });
    renameSync(temporaryPath, sharedClipboardPath());
  } catch {
    try {
      unlinkSync(temporaryPath);
    } catch {}
  }
}

function readSharedClipboard(): SharedClipboard | null {
  try {
    const value: unknown = JSON.parse(readFileSync(sharedClipboardPath(), "utf8"));
    return isSharedClipboard(value) ? value : null;
  } catch {
    return null;
  }
}

function isSharedClipboard(value: unknown): value is SharedClipboard {
  if (!value || typeof value !== "object") return false;
  const shared = value as Partial<SharedClipboard>;
  return (
    shared.version === 1 &&
    typeof shared.scope === "string" &&
    typeof shared.text === "string" &&
    Boolean(shared.clipboard) &&
    Array.isArray(shared.clipboard?.entries) &&
    shared.clipboard.entries.every(isClipboardEntry)
  );
}

function isClipboardEntry(value: unknown): value is OriClipboardEntry {
  if (!value || typeof value !== "object") return false;
  if (Reflect.get(value, "kind") === "text") return typeof Reflect.get(value, "text") === "string";
  if (Reflect.get(value, "kind") === "cut-entry") {
    const recordId = Reflect.get(value, "recordId");
    const groupId = Reflect.get(value, "groupId");
    return typeof Reflect.get(value, "path") === "string" &&
      typeof Reflect.get(value, "trashPath") === "string" &&
      (recordId === undefined || typeof recordId === "string") &&
      (groupId === undefined || typeof groupId === "string");
  }
  if (Reflect.get(value, "kind") === "heading-link") {
    return (
      typeof Reflect.get(value, "directoryPath") === "string" &&
      typeof Reflect.get(value, "entryPath") === "string" &&
      typeof Reflect.get(value, "text") === "string"
    );
  }
  const kind = Reflect.get(value, "kind");
  const path = Reflect.get(value, "path");
  const paste = Reflect.get(value, "paste");
  const targetPath = Reflect.get(value, "targetPath");
  const sourcePath = Reflect.get(value, "sourcePath");
  return (
    kind === "entry" &&
    typeof path === "string" &&
    (paste === "copy" || paste === "link") &&
    (targetPath === undefined || typeof targetPath === "string") &&
    (sourcePath === undefined || typeof sourcePath === "string")
  );
}
