import { link, lstat, readdir, readFile, unlink, writeFile } from "node:fs/promises";
import { join, posix } from "node:path";
import type { Ignore } from "ignore";
import { compareCodePoints } from "../shared/directory";
import { parseDirectoryDisplay, placeDisplay, withDirectoryDisplay, type ItemDisplay } from "../shared/item-display";
import { DIRECTORY_METADATA_NAME } from "./directory-metadata";
import { loadWorkspaceIgnorePolicy } from "./ignore-policy";
import { headingLinkUri, linkFileUri } from "./link";
import { rewriteTextSource } from "./references";
import { referenceSourceFormat } from "./references";
import { reserveFileName, textFileStem } from "./text-file-name";
import { readWorkspaceJson, writeWorkspaceJson } from "./workspace-state";
import type { WorkspaceMigration } from "./migrations";

type Renames = Record<string, string>;

/** Old path to new path, tracked so a rerun, or a merge that lost part of the conversion, can finish it. */
export const STANDARD_FILES_MANIFEST = ".ori/migrations/standard-files.json";

interface WorkspaceDirectory {
  path: string;
  /** Every name here, including symlinks and subdirectories. */
  names: string[];
  files: string[];
}

const child = (directory: string, name: string) => directory ? `${directory}/${name}` : name;
const isBlock = (name: string) => name.toLowerCase().endsWith(".block");
const isLink = (name: string) => name.endsWith(".link");
const REFERENCES_OLD_FILE = /\.(block|link)\b/;

function isMissing(error: unknown): boolean {
  return error instanceof Error && Reflect.get(error, "code") === "ENOENT";
}

async function workspaceDirectories(root: string, policy: Ignore): Promise<WorkspaceDirectory[]> {
  const directories: WorkspaceDirectory[] = [];
  async function visit(path: string): Promise<void> {
    const entries = await readdir(join(root, path), { withFileTypes: true });
    if (path && entries.some((entry) => entry.name === ".git")) return;
    directories.push({
      path,
      names: entries.map((entry) => entry.name),
      files: entries.filter((entry) => entry.isFile() && !policy.ignores(child(path, entry.name))).map((entry) => entry.name),
    });
    for (const entry of entries) {
      const relative = child(path, entry.name);
      if (!entry.isDirectory() || policy.ignores(`${relative}/`)) continue;
      if (relative === ".ori") {
        await visit(".ori/views").catch((error) => { if (!isMissing(error)) throw error; });
        continue;
      }
      await visit(relative);
    }
  }
  await visit("");
  return directories;
}

async function readMetadata(root: string, directory: string): Promise<Record<string, unknown>> {
  const path = child(directory, DIRECTORY_METADATA_NAME);
  const value: unknown = JSON.parse(await readFile(join(root, path), "utf8"));
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error(`Directory metadata is not an object: ${path}`);
  return Object.fromEntries(Object.entries(value));
}

function storedOrder(metadata: Record<string, unknown>): string[] {
  return Array.isArray(metadata.order) ? metadata.order.filter((entry): entry is string => typeof entry === "string") : [];
}

/** New names for this directory's old files, in display order so the same files always get the same names. */
async function planDirectory(root: string, directory: WorkspaceDirectory, manifest: Renames): Promise<Renames> {
  const legacy = directory.files.filter((name) => isBlock(name) || isLink(name));
  if (!legacy.length) return {};
  const order = directory.files.includes(DIRECTORY_METADATA_NAME) ? storedOrder(await readMetadata(root, directory.path)) : [];
  const ordered = [...new Set([...order.filter((name) => legacy.includes(name)), ...[...legacy].sort(compareCodePoints)])];
  const taken = new Set(directory.names.map((name) => name.toLowerCase()));
  const planned: Renames = {};
  for (const name of ordered) {
    const path = child(directory.path, name);
    const recorded = manifest[path];
    if (recorded && !taken.has(posix.basename(recorded).toLowerCase())) {
      taken.add(posix.basename(recorded).toLowerCase());
      planned[path] = recorded;
    } else if (isLink(name)) {
      planned[path] = child(directory.path, reserveFileName(name.slice(0, -".link".length), ".uri", taken));
    } else {
      const text = await readFile(join(root, path), "utf8");
      planned[path] = child(directory.path, reserveFileName(textFileStem(text), ".md", taken));
    }
  }
  return planned;
}

async function moveFile(root: string, from: string, to: string): Promise<void> {
  const source = join(root, from);
  const destination = join(root, to);
  if (!await lstat(source).then((stats) => stats.isFile(), (error) => { if (isMissing(error)) return false; throw error; })) return;
  await link(source, destination).catch(async (error) => {
    if (Reflect.get(error, "code") !== "EEXIST" || !(await readFile(source)).equals(await readFile(destination))) throw error;
  });
  await unlink(source);
}

/** A directory's metadata after its files are renamed, or null when nothing in it changes. */
function convertedMetadata(metadata: Record<string, unknown>, directory: string, planned: Renames, renames: Renames): Record<string, unknown> | null {
  const order = storedOrder(metadata);
  const inThisDirectory = (name: string) => child(directory, name);
  const stale = order.filter((name) => !name.startsWith("/") && renames[inThisDirectory(name)]);
  const oldNames = new Set([...stale, ...Object.keys(planned).filter((path) => posix.dirname(path) === (directory || ".")).map((path) => posix.basename(path))]);
  const nextOrder = [...new Set(order.map((entry) => {
    if (entry.startsWith("/")) {
      const renamed = renames[entry.slice(1)];
      return renamed ? `/${renamed}` : entry;
    }
    const renamed = renames[inThisDirectory(entry)];
    return renamed ? posix.basename(renamed) : entry;
  }))];
  const stored = parseDirectoryDisplay(metadata.display);
  let display = stored;
  for (const name of oldNames) {
    const { [name]: choice, ...items } = display.items;
    display = { ...display, items };
    const next = renames[inThisDirectory(name)]!;
    const value: ItemDisplay | null = isBlock(name) ? choice ?? "content" : null;
    if (value) display = placeDisplay(display, "markdown", posix.basename(next), value);
  }
  const { display: nextDisplay } = withDirectoryDisplay({}, display);
  const unchangedDisplay = JSON.stringify(nextDisplay) === JSON.stringify(withDirectoryDisplay({}, stored).display);
  const orderChanged = JSON.stringify(nextOrder) !== JSON.stringify(order);
  if (!orderChanged && unchangedDisplay) return null;
  const next: Record<string, unknown> = { ...metadata, ...(orderChanged ? { order: nextOrder } : {}) };
  if (unchangedDisplay) return next;
  if (nextDisplay === undefined) delete next.display;
  else next.display = nextDisplay;
  return next;
}

/** A heading link file's URI, pointed at the heading's new file; Ori no longer parses a `.block` target. */
function rewriteHeadingUri(content: string, renames: Renames): string {
  const line = linkFileUri(content);
  const match = line && /^ori:\/([^#]*)#(.+)$/.exec(line.uri);
  if (!line || !match) return content;
  try {
    const renamed = renames[decodeURIComponent(match[2]!)];
    if (!renamed) return content;
    const directoryPath = match[1]!.split("/").map(decodeURIComponent).join("/");
    return `${content.slice(0, line.start)}${headingLinkUri({ directoryPath, entryPath: renamed })}${content.slice(line.end)}`;
  } catch {
    return content;
  }
}

async function rewriteReferences(root: string, directories: WorkspaceDirectory[], renames: Renames): Promise<void> {
  const mappings = Object.entries(renames).map(([oldPath, newPath]) => ({ oldPath, newPath }));
  for (const directory of directories) {
    for (const name of await readdir(join(root, directory.path))) {
      const path = child(directory.path, name);
      const format = referenceSourceFormat(path);
      if (!format) continue;
      const stats = await lstat(join(root, path));
      if (!stats.isFile()) continue;
      const content = await readFile(join(root, path), "utf8");
      if (!REFERENCES_OLD_FILE.test(content)) continue;
      const rewritten = format === "link" ? rewriteHeadingUri(content, renames) : rewriteTextSource(path, path, format, content, mappings).content;
      if (rewritten !== content) await writeFile(join(root, path), rewritten);
    }
  }
}

async function rewriteWorkspaceState(root: string, renames: Renames): Promise<void> {
  const remap = <T extends Record<string, unknown>>(record: T, field: string): T => {
    const value = record[field];
    return typeof value === "string" && renames[value] ? { ...record, [field]: renames[value] } : record;
  };
  const viewState = await readWorkspaceJson(root, ".ori/view-state.json");
  if (viewState && typeof viewState === "object" && "entries" in viewState && Array.isArray(viewState.entries)) {
    const entries: Array<Record<string, unknown>> = viewState.entries;
    const next = entries.map((entry) => remap(remap(entry, "path"), "hostPath"));
    if (JSON.stringify(next) !== JSON.stringify(entries)) await writeWorkspaceJson(root, ".ori/view-state.json", { ...viewState, entries: next });
  }
  const settings = await readWorkspaceJson(root, ".ori/settings.json");
  if (settings && typeof settings === "object" && "favourites" in settings && Array.isArray(settings.favourites)) {
    const favourites: unknown[] = settings.favourites;
    const next = favourites.map((path) => typeof path === "string" ? renames[path] ?? path : path);
    if (JSON.stringify(next) !== JSON.stringify(favourites)) await writeWorkspaceJson(root, ".ori/settings.json", { ...settings, favourites: next });
  }
}

/**
 * Convert every `.block` and `.link` left in a workspace, and repair directories
 * whose `order` still names a converted file, as happens when a merge keeps the
 * older side of a `.ori.json`. Every step checks what is on disk first, so this
 * can rerun after an interruption.
 */
export async function convertStandardFiles(root: string, apply: boolean): Promise<number> {
  const policy = await loadWorkspaceIgnorePolicy(root);
  const directories = await workspaceDirectories(root, policy);
  const stored = await readWorkspaceJson(root, STANDARD_FILES_MANIFEST);
  const manifest: Renames = stored && typeof stored === "object" && "renames" in stored && stored.renames && typeof stored.renames === "object"
    ? Object.fromEntries(Object.entries(stored.renames).filter((entry): entry is [string, string] => typeof entry[1] === "string"))
    : {};
  const planned: Renames = {};
  for (const directory of directories) Object.assign(planned, await planDirectory(root, directory, manifest));
  const renames = { ...manifest, ...planned };

  const metadata = new Map<string, Record<string, unknown>>();
  for (const directory of directories) {
    const stored = directory.files.includes(DIRECTORY_METADATA_NAME) ? await readMetadata(root, directory.path) : {};
    const converted = convertedMetadata(stored, directory.path, planned, renames);
    if (converted) metadata.set(child(directory.path, DIRECTORY_METADATA_NAME), converted);
  }
  const changed = Object.keys(planned).length + metadata.size;
  if (!apply || !changed) return changed;

  await writeWorkspaceJson(root, STANDARD_FILES_MANIFEST, { renames });
  for (const [from, to] of Object.entries(planned)) await moveFile(root, from, to);
  for (const [path, value] of metadata) await writeWorkspaceJson(root, path, value);
  await rewriteReferences(root, directories, renames);
  await rewriteWorkspaceState(root, renames);
  return changed;
}

export const standardFiles: WorkspaceMigration = {
  name: "Standard files",
  description: "Turn .block files into Markdown shown as content and .link files into .uri files",
  run: convertStandardFiles,
};
