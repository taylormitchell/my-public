import { link, lstat, mkdir, readdir, readFile, readlink, realpath, rename, rm, rmdir, symlink, unlink, writeFile } from "node:fs/promises";
import type { Dirent } from "node:fs";
import { dirname, join, posix } from "node:path";
import type { Ignore } from "ignore";
import { COMMENT_FOLDERS, LEGACY_COMMENTS_FOLDER as LOG, LEGACY_METADATA_NAME, METADATA_FILES, commentDirectoryPath } from "../shared/storage-paths";
import { commentCreatedAt } from "./comment-document";
import { parseOriDocument } from "./frontmatter";
import { loadWorkspaceIgnorePolicy } from "./ignore-policy";
import { runProcess } from "./process";
import { headingLinkUri, linkFileUri } from "./link";
import { rewriteTextSource } from "./references";
import { referenceSourceFormat } from "./references";
import { readWorkspaceJson, writeWorkspaceJson } from "./workspace-state";
import type { WorkspaceMigration } from "./migrations";

type Renames = Record<string, string>;

/** Old comment path to new comment path, and every directory whose `log/` held comments, so a rerun can finish an interrupted conversion. */
export const COMMENTS_MANIFEST = ".ori/migrations/comments.json";

const METADATA_PATH = METADATA_FILES[1];
const COMMENTS_PATH = COMMENT_FOLDERS[1];
const SETTINGS_PATH = ".ori/settings.json";
const MENTIONS_LOG = /log(?:\/|%2F)/i;
const DATED_NAME = /^\d{4}-\d{2}-\d{2}/;

export interface CommentsMigrationSummary {
  metadataFiles: number;
  commentFiles: number;
  logFoldersRemoved: number;
  /** Log folders that hold something besides the moved comments, left in place. */
  logFoldersKept: string[];
  referencesRewritten: number;
  settingsWritten: boolean;
}

export interface WorkspaceDirectory {
  path: string;
  entries: Dirent[];
}

interface Manifest {
  comments: Renames;
  logDirectories: string[];
}

const child = (directory: string, name: string) => directory ? `${directory}/${name}` : name;

function isMissing(error: unknown): boolean {
  return error instanceof Error && ["ENOENT", "ENOTDIR"].includes(String(Reflect.get(error, "code")));
}

const exists = (path: string) => lstat(path).then(() => true, (error) => { if (isMissing(error)) return false; throw error; });
const isRegularFile = (path: string) => lstat(path).then((stats) => stats.isFile(), (error) => { if (isMissing(error)) return false; throw error; });

export async function workspaceDirectories(root: string, policy: Ignore): Promise<WorkspaceDirectory[]> {
  const directories: WorkspaceDirectory[] = [];
  async function visit(path: string): Promise<void> {
    const entries = await readdir(join(root, path), { withFileTypes: true });
    if (path && entries.some((entry) => entry.name === ".git")) return;
    directories.push({ path, entries });
    for (const entry of entries) {
      const relative = child(path, entry.name);
      if (!entry.isDirectory() || policy.ignores(`${relative}/`)) continue;
      if (relative === ".ori") {
        await visit(".ori/views").catch((error) => { if (!isMissing(error)) throw error; });
        continue;
      }
      if (entry.name === ".ori") continue;
      await visit(relative);
    }
  }
  await visit("");
  return directories;
}

function readManifest(stored: unknown): Manifest {
  const record = stored && typeof stored === "object" ? Object.fromEntries(Object.entries(stored)) : {};
  const comments = record.comments && typeof record.comments === "object" ? Object.entries(record.comments) : [];
  return {
    comments: Object.fromEntries(comments.filter((entry): entry is [string, string] => typeof entry[1] === "string")),
    logDirectories: Array.isArray(record.logDirectories) ? record.logDirectories.filter((entry): entry is string => typeof entry === "string") : [],
  };
}

function commentPath(directory: string, name: string): string {
  return child(directory, `${COMMENTS_PATH}/${name}`);
}

/** The directories whose `log/` holds comments to move, and the comments' new paths. */
function planComments(directories: WorkspaceDirectory[], policy: Ignore, logEntries: Map<string, string[]>): { comments: Renames; logDirectories: string[] } {
  const comments: Renames = {};
  const logDirectories: string[] = [];
  for (const directory of directories) {
    const log = directory.entries.find((entry) => entry.name === LOG && entry.isDirectory());
    if (!log || policy.ignores(`${child(directory.path, LOG)}/`)) continue;
    const names = (logEntries.get(directory.path) ?? []).filter((name) => name.endsWith(".md") && !policy.ignores(child(child(directory.path, LOG), name)));
    for (const name of names) comments[child(child(directory.path, LOG), name)] = commentPath(directory.path, name);
    if (names.length) logDirectories.push(directory.path);
  }
  return { comments, logDirectories };
}

/** Comments are ordered by name, so a log file whose name has no date gets its time as a prefix: its `createdAt`, else when Git first added it, else its modified time. */
async function undatedCommentTime(root: string, path: string): Promise<string> {
  const created = commentCreatedAt(parseOriDocument(await readFile(join(root, path), "utf8")).frontmatter, "");
  if (created) return new Date(created).toISOString();
  const { stdout, exitCode } = await runProcess(["git", "-C", root, "log", "--follow", "--diff-filter=A", "--format=%aI", "--", path]);
  const added = exitCode === 0 ? stdout.trim().split("\n").at(-1) : undefined;
  if (added && Number.isFinite(new Date(added).getTime())) return new Date(added).toISOString();
  return (await lstat(join(root, path))).mtime.toISOString();
}

/** A `log/.ori.json` that only orders or displays files is safe to drop once those files have moved. */
function namesOnlyFiles(metadata: unknown): boolean {
  if (!metadata || typeof metadata !== "object" || Array.isArray(metadata)) return false;
  const display = Reflect.get(metadata, "display");
  const displayHoldsItemsOnly = display === undefined || (typeof display === "object" && display !== null && !Array.isArray(display) && Object.keys(display).every((key) => key === "items"));
  return Object.keys(metadata).every((key) => key === "order" || key === "display") && displayHoldsItemsOnly;
}

/** What becomes of a directory's `log/` once `moved` names are gone: removed, kept because it holds something else, or already gone. */
async function logFolderOutcome(root: string, directory: string, moved: Set<string>): Promise<"removed" | "kept" | "gone"> {
  const names = await readdir(join(root, directory, LOG)).catch((error) => { if (isMissing(error)) return null; throw error; });
  if (!names) return "gone";
  const remaining = names.filter((name) => !moved.has(name) && name !== LEGACY_METADATA_NAME);
  if (remaining.length) return "kept";
  if (names.includes(LEGACY_METADATA_NAME)) {
    const stored: unknown = JSON.parse(await readFile(join(root, directory, LOG, LEGACY_METADATA_NAME), "utf8"));
    if (!namesOnlyFiles(stored)) return "kept";
  }
  return "removed";
}

async function writeAtomic(path: string, content: string | Buffer): Promise<void> {
  const temporary = `${path}.${crypto.randomUUID()}.tmp`;
  try {
    await writeFile(temporary, content);
    await rename(temporary, path);
  } finally {
    await rm(temporary, { force: true });
  }
}

/**
 * Move a file with `content` as its new bytes (the old bytes when null). A source that is
 * already gone has moved; a destination holding the same bytes is a move that stopped
 * before the source was removed. Anything else there is a conflict.
 */
async function moveFile(root: string, from: string, to: string, content: string | null): Promise<void> {
  const source = join(root, from);
  const destination = join(root, to);
  if (!await isRegularFile(source)) return;
  const original = await readFile(source);
  const next = content === null ? original : Buffer.from(content);
  await mkdir(dirname(destination), { recursive: true });
  if (await exists(destination)) {
    if (!(await readFile(destination)).equals(next)) throw new Error(`Cannot move ${from}: ${to} already exists with different content`);
  } else if (next.equals(original)) {
    await link(source, destination);
  } else {
    await writeAtomic(destination, next);
  }
  await unlink(source);
}

/** A comment's heading URI, pointed at the comment's new file in the directory that owns it. */
function rewriteHeadingUri(content: string, renames: Renames): { content: string; count: number } {
  const line = linkFileUri(content);
  const match = line && /^ori:\/([^#]*)#(.+)$/.exec(line.uri);
  if (!line || !match) return { content, count: 0 };
  try {
    const old = decodeURIComponent(match[2]!);
    const renamed = renames[old];
    if (!renamed) return { content, count: 0 };
    return { content: `${content.slice(0, line.start)}${headingLinkUri({ directoryPath: commentDirectoryPath(old), entryPath: renamed })}${content.slice(line.end)}`, count: 1 };
  } catch {
    return { content, count: 0 };
  }
}

/** A file's content with every reference to a moved comment rewritten; `newPath` differs from `path` for a moved comment, whose relative links follow it. */
function rewriteSource(path: string, newPath: string, content: string, renames: Renames): { content: string; count: number } {
  const format = referenceSourceFormat(path) ?? "markdown";
  if (format === "link") return rewriteHeadingUri(content, renames);
  if (path === newPath && !MENTIONS_LOG.test(content)) return { content, count: 0 };
  const mappings = Object.entries(renames).map(([oldPath, newTarget]) => ({ oldPath, newPath: newTarget }));
  const rewritten = rewriteTextSource(path, newPath, format, content, mappings);
  return { content: rewritten.content, count: rewritten.referenceCount };
}

/** Drop `log` from `order` once its folder is gone, and repoint `/path` entries at moved comments. */
function convertedMetadata(text: string, dropLog: boolean, renames: Renames): { content: string; count: number } {
  const metadata: unknown = JSON.parse(text);
  if (!metadata || typeof metadata !== "object" || Array.isArray(metadata) || !("order" in metadata) || !Array.isArray(metadata.order)) return { content: text, count: 0 };
  const order: unknown[] = metadata.order;
  let count = 0;
  const next = order
    .filter((entry) => !(dropLog && entry === LOG))
    .map((entry) => {
      const renamed = typeof entry === "string" && entry.startsWith("/") ? renames[entry.slice(1)] : undefined;
      if (renamed) count += 1;
      return renamed ? `/${renamed}` : entry;
    });
  return JSON.stringify(next) === JSON.stringify(order) ? { content: text, count } : { content: `${JSON.stringify({ ...metadata, order: next }, null, 2)}\n`, count };
}

/** Where a symlink should point once the comment it targets has moved, or null when it is unaffected. */
async function retargetedSymlink(root: string, path: string, renames: Renames): Promise<string | null> {
  const target = await readlink(join(root, path));
  const directory = posix.dirname(path);
  if (!target.startsWith("/")) {
    const renamed = renames[posix.normalize(posix.join(directory, target))];
    return renamed ? posix.relative(directory, renamed) : null;
  }
  for (const prefix of new Set([root, await realpath(root)])) {
    const renamed = target.startsWith(`${prefix}/`) ? renames[target.slice(prefix.length + 1)] : undefined;
    if (renamed) return join(prefix, renamed);
  }
  return null;
}

async function replaceSymlink(root: string, path: string, target: string): Promise<void> {
  const absolute = join(root, path);
  const temporary = `${absolute}.${crypto.randomUUID()}.tmp`;
  try {
    await symlink(target, temporary);
    await rename(temporary, absolute);
  } finally {
    await rm(temporary, { force: true });
  }
}

async function rewriteWorkspaceState(root: string, renames: Renames, apply: boolean): Promise<number> {
  let count = 0;
  const remap = <T extends Record<string, unknown>>(record: T, field: string): T => {
    const value = record[field];
    if (typeof value !== "string" || !renames[value]) return record;
    count += 1;
    return { ...record, [field]: renames[value] };
  };
  const viewState = await readWorkspaceJson(root, ".ori/view-state.json");
  if (viewState && typeof viewState === "object" && "entries" in viewState && Array.isArray(viewState.entries)) {
    const entries: Array<Record<string, unknown>> = viewState.entries;
    const next = entries.map((entry) => remap(remap(entry, "path"), "hostPath"));
    if (apply && JSON.stringify(next) !== JSON.stringify(entries)) await writeWorkspaceJson(root, ".ori/view-state.json", { ...viewState, entries: next });
  }
  const settings = await readWorkspaceJson(root, SETTINGS_PATH);
  if (settings && typeof settings === "object" && "favourites" in settings && Array.isArray(settings.favourites)) {
    const favourites: unknown[] = settings.favourites;
    const next = favourites.map((path) => {
      if (typeof path !== "string" || !renames[path]) return path;
      count += 1;
      return renames[path];
    });
    if (apply && JSON.stringify(next) !== JSON.stringify(favourites)) await writeWorkspaceJson(root, SETTINGS_PATH, { ...settings, favourites: next });
  }
  return count;
}

/**
 * Move every directory's `.ori.json` to `.ori/meta.json` and its `log/*.md` to
 * `.ori/comments/`, keeping the bytes of every file whose content has no reason
 * to change. Every step checks what is on disk first, so this can rerun after an
 * interruption.
 */
export async function convertComments(root: string, apply: boolean): Promise<CommentsMigrationSummary> {
  const policy = await loadWorkspaceIgnorePolicy(root);
  const directories = await workspaceDirectories(root, policy);
  const manifest = readManifest(await readWorkspaceJson(root, COMMENTS_MANIFEST));

  const logEntries = new Map<string, string[]>();
  for (const directory of directories) {
    if (directory.entries.some((entry) => entry.name === LOG && entry.isDirectory())) logEntries.set(directory.path, await readdir(join(root, directory.path, LOG)));
  }
  const planned = planComments(directories, policy, logEntries);
  for (const [from, to] of Object.entries(planned.comments)) {
    if (DATED_NAME.test(posix.basename(from))) continue;
    planned.comments[from] = manifest.comments[from] ?? child(posix.dirname(to), `${(await undatedCommentTime(root, from)).replace(/[:.]/g, "-")}-${posix.basename(from)}`);
  }
  const renames: Renames = { ...manifest.comments, ...planned.comments };
  const logDirectories = [...new Set([...manifest.logDirectories, ...planned.logDirectories])].sort();
  const moved = (directory: string) => new Set(Object.keys(renames).filter((path) => posix.dirname(path) === child(directory, LOG)).map((path) => posix.basename(path)));

  const metadataDirectories = directories
    .filter((directory) => posix.basename(directory.path) !== LOG && directory.entries.some((entry) => entry.name === LEGACY_METADATA_NAME && entry.isFile() && !policy.ignores(child(directory.path, LEGACY_METADATA_NAME))))
    .map((directory) => directory.path);
  const metadataToMove = new Set(metadataDirectories);
  for (const directory of logDirectories) if (await isRegularFile(join(root, directory, LEGACY_METADATA_NAME))) metadataToMove.add(directory);
  const metadataToCheck = new Set([...metadataToMove, ...logDirectories]);

  const outcomes = new Map<string, "removed" | "kept" | "gone">();
  for (const directory of logDirectories) outcomes.set(directory, await logFolderOutcome(root, directory, moved(directory)));
  const summary: CommentsMigrationSummary = {
    metadataFiles: metadataToMove.size,
    commentFiles: Object.keys(planned.comments).length,
    logFoldersRemoved: [...outcomes.values()].filter((outcome) => outcome === "removed").length,
    logFoldersKept: logDirectories.filter((directory) => outcomes.get(directory) === "kept").map((directory) => child(directory, LOG)),
    referencesRewritten: 0,
    settingsWritten: !await exists(join(root, SETTINGS_PATH)),
  };
  if (apply && summary.metadataFiles + summary.commentFiles > 0) await writeWorkspaceJson(root, COMMENTS_MANIFEST, { comments: renames, logDirectories });

  for (const [from, to] of Object.entries(planned.comments)) {
    const content = await readFile(join(root, from), "utf8");
    const rewritten = rewriteSource(from, to, content, renames);
    summary.referencesRewritten += rewritten.count;
    if (apply) await moveFile(root, from, to, rewritten.content === content ? null : rewritten.content);
  }

  if (apply) {
    for (const directory of logDirectories) {
      const names = moved(directory);
      if (await logFolderOutcome(root, directory, names) !== "removed") continue;
      await rm(join(root, directory, LOG, LEGACY_METADATA_NAME), { force: true });
      await rmdir(join(root, directory, LOG));
    }
  }

  for (const directory of metadataToCheck) {
    const old = child(directory, LEGACY_METADATA_NAME);
    const next = child(directory, METADATA_PATH);
    const source = await isRegularFile(join(root, old)) ? old : next;
    if (!await isRegularFile(join(root, source))) continue;
    const text = await readFile(join(root, source), "utf8");
    const dropLog = logDirectories.includes(directory) && (outcomes.get(directory) !== "kept");
    const converted = convertedMetadata(text, dropLog, renames);
    const rewritten = rewriteSource(old, old, converted.content, renames);
    summary.referencesRewritten += converted.count + rewritten.count;
    if (source === old) {
      if (apply) await moveFile(root, old, next, rewritten.content === text ? null : rewritten.content);
    } else if (rewritten.content !== text) {
      summary.metadataFiles += 1;
      if (apply) await writeAtomic(join(root, next), rewritten.content);
    }
  }

  for (const directory of directories) {
    const names = await readdir(join(root, directory.path)).catch((error) => { if (isMissing(error)) return []; throw error; });
    for (const name of names) {
      const path = child(directory.path, name);
      if (renames[path] || name === LEGACY_METADATA_NAME) continue;
      const stats = await lstat(join(root, path));
      if (stats.isSymbolicLink()) {
        const target = await retargetedSymlink(root, path, renames);
        if (!target) continue;
        summary.referencesRewritten += 1;
        if (apply) await replaceSymlink(root, path, target);
        continue;
      }
      if (!stats.isFile() || !referenceSourceFormat(path) || policy.ignores(path)) continue;
      const content = await readFile(join(root, path), "utf8");
      if (!MENTIONS_LOG.test(content)) continue;
      const rewritten = rewriteSource(path, path, content, renames);
      summary.referencesRewritten += rewritten.count;
      if (apply && rewritten.content !== content) await writeAtomic(join(root, path), rewritten.content);
    }
  }
  summary.referencesRewritten += await rewriteWorkspaceState(root, renames, apply);

  if (apply && summary.settingsWritten) await writeWorkspaceJson(root, SETTINGS_PATH, {});
  if (apply) for (const directory of summary.logFoldersKept) console.warn(`Comments migration left ${directory} in place: it holds more than comments`);
  return summary;
}

export const comments: WorkspaceMigration = {
  name: "Comments",
  description: "Move each directory's .ori.json to .ori/meta.json and its log/ entries to .ori/comments/",
  held: true,
  async run(root, apply) {
    const summary = await convertComments(root, apply);
    return summary.metadataFiles + summary.commentFiles + summary.referencesRewritten + (summary.settingsWritten ? 1 : 0);
  },
};
