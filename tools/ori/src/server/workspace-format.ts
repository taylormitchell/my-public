import { mkdir, readFile, readdir, rmdir, stat, unlink } from "node:fs/promises";
import { basename, dirname, join } from "node:path";
import { compareCodePoints } from "../shared/directory";
import {
  COMMENT_FOLDERS,
  LEGACY_METADATA_NAME,
  METADATA_FILES,
  STORAGE_FOLDER_NAME,
} from "../shared/storage-paths";
import { OriRepositoryError } from "./repository-error";

export * from "../shared/storage-paths";

/**
 * The workspace schema from which directories keep metadata in
 * `.ori/meta.json` and comments in `.ori/comments/`. It is fixed here rather
 * than derived from the migration steps, so this code reads and writes the new
 * format before the step that converts a workspace ships.
 */
export const COMMENTS_SCHEMA_VERSION = 3;

/**
 * From this workspace schema todos are the Todo app's `.todo.md` files: Ori is a
 * file browser that never writes an old-format todo. The app's cutover writes
 * this version; Ori has no migration to it.
 */
export const TODOS_MOVED_SCHEMA_VERSION = 5;

export async function refuseMovedTodos(root: string): Promise<void> {
  if (await workspaceSchemaVersion(root) >= TODOS_MOVED_SCHEMA_VERSION) {
    throw new OriRepositoryError("Todos have moved to the Todo app (todo.taylors.tech), so Ori can't change them.", 409);
  }
}

const schemaVersions = new Map<string, { signature: string; version: number; checkedAt: number }>();
/** How long a read trusts the last version it saw; reads take both formats, so this only orders them. */
const READ_VERSION_AGE_MS = 1_000;

/**
 * The workspace's `.ori/schema.json` version, reread only when the file
 * changes, so a write's check costs one `stat`. A read passes `maxAgeMs` to
 * reuse a recent check, since a listing reads metadata for every child.
 */
export async function workspaceSchemaVersion(root: string, maxAgeMs = 0): Promise<number> {
  const recent = recentVersion(root, maxAgeMs);
  if (recent !== undefined) return recent;
  const path = join(root, ".ori/schema.json");
  const stats = await stat(path, { bigint: true }).catch((error: unknown) => {
    if (isMissing(error)) return null;
    throw error;
  });
  const signature = stats ? `${stats.ino}:${stats.mtimeNs}:${stats.size}` : "missing";
  const cached = schemaVersions.get(root);
  if (cached?.signature === signature) {
    cached.checkedAt = Date.now();
    return cached.version;
  }
  let version = 0;
  try {
    const value: unknown = stats ? JSON.parse(await readFile(path, "utf8")) : null;
    const stored = value && typeof value === "object" ? Reflect.get(value, "schemaVersion") : undefined;
    if (typeof stored === "number" && Number.isInteger(stored) && stored >= 0) version = stored;
  } catch {}
  schemaVersions.set(root, { signature, version, checkedAt: Date.now() });
  return version;
}

function recentVersion(root: string, maxAgeMs: number): number | undefined {
  const recent = schemaVersions.get(root);
  return recent && maxAgeMs > 0 && Date.now() - recent.checkedAt < maxAgeMs ? recent.version : undefined;
}

/** Whether the new format comes first; a read skips the `stat` when it checked within the last second. */
async function newFormatFirst(root: string, use: "read" | "write"): Promise<boolean> {
  const version = (use === "read" ? recentVersion(root, READ_VERSION_AGE_MS) : undefined) ?? await workspaceSchemaVersion(root);
  return version >= COMMENTS_SCHEMA_VERSION;
}

async function currentFirst<T>(root: string, pair: readonly [T, T], use: "read" | "write"): Promise<[T, T]> {
  return ordered(await newFormatFirst(root, use), pair);
}

function ordered<T>(newFirst: boolean, pair: readonly [T, T]): [T, T] {
  return newFirst ? [pair[1], pair[0]] : [pair[0], pair[1]];
}

/** A directory's metadata files as absolute paths, the current format's first. */
async function directoryMetadataFiles(root: string, directory: string, use: "read" | "write" = "read"): Promise<[string, string]> {
  const [current, other] = await currentFirst(root, METADATA_FILES, use);
  return [join(directory, current), join(directory, other)];
}

/**
 * A directory's metadata files, current format first, and its comment folders,
 * old format first, as absolute paths, for one read.
 */
export async function directoryStorageFiles(root: string, directory: string): Promise<{ metadata: [string, string]; comments: [string, string] }> {
  const newFirst = await newFormatFirst(root, "read");
  const absolute = ([first, second]: readonly [string, string]): [string, string] => [join(directory, first), join(directory, second)];
  return { metadata: absolute(ordered(newFirst, METADATA_FILES)), comments: absolute(COMMENT_FOLDERS) };
}

/** Where a directory's metadata is written. */
export async function directoryMetadataWriteFile(root: string, directory: string): Promise<string> {
  return (await directoryMetadataFiles(root, directory, "write"))[0];
}

/** The directory a metadata file's absolute path describes. */
export function metadataFileDirectory(file: string): string {
  return basename(file) === LEGACY_METADATA_NAME ? dirname(file) : dirname(dirname(file));
}

/**
 * Reads a directory's metadata: the current format's file if it exists, else
 * the other one. Null when neither exists. `childNames`, when the caller already
 * read the directory, skips files it cannot hold.
 */
export async function readDirectoryMetadataSource(
  root: string,
  directory: string,
  childNames?: ReadonlySet<string>,
): Promise<{ path: string; source: Buffer } | null> {
  for (const name of ordered(await newFormatFirst(root, "read"), METADATA_FILES)) {
    if (childNames && !childNames.has(name.split("/", 1)[0]!)) continue;
    const path = join(directory, name);
    try {
      return { path, source: await readFile(path) };
    } catch (error) {
      if (!isMissing(error) && !isErrno(error, "EISDIR")) throw error;
    }
  }
  return null;
}

/**
 * Writes a directory's metadata in the workspace's current format and removes
 * the other format's file, so a stranded old file converges on its next write.
 * `file` names either format's file; `write` does the atomic replacement.
 */
export async function writeDirectoryMetadataFile(
  root: string,
  file: string,
  content: string | Uint8Array,
  write: (path: string, content: string | Uint8Array) => Promise<void>,
): Promise<string> {
  const [target, leftover] = await directoryMetadataFiles(root, metadataFileDirectory(file), "write");
  if (basename(dirname(target)) === STORAGE_FOLDER_NAME) await mkdir(dirname(target), { recursive: true });
  await write(target, content);
  await removeLeftover(leftover);
  return target;
}

async function removeLeftover(path: string): Promise<void> {
  try {
    await unlink(path);
  } catch (error) {
    if (isMissing(error)) return;
    throw error;
  }
  // Below schema 3 a subdirectory never keeps an `.ori/` folder.
  if (basename(dirname(path)) === STORAGE_FOLDER_NAME) await rmdir(dirname(path)).catch(() => undefined);
}

/** The folder a new comment is written to, relative to its directory. */
export async function commentWriteFolder(root: string): Promise<string> {
  return (await currentFirst(root, COMMENT_FOLDERS, "write"))[0];
}

export interface CommentFile {
  name: string;
  /** Relative to the comment's directory, such as `log/<name>` or `.ori/comments/<name>`. */
  relativePath: string;
}

/**
 * A directory's comment files from both folders, newest first by name. When
 * both folders hold a name, the current format's copy wins. Reads only names,
 * and skips a folder whose first segment `childNames`, when given, lacks.
 */
export async function listCommentFiles(root: string, directory: string, childNames?: ReadonlySet<string>): Promise<CommentFile[]> {
  const [current, other] = await currentFirst(root, COMMENT_FOLDERS, "read");
  const byName = new Map<string, CommentFile>();
  for (const folder of [other, current]) {
    if (childNames && !childNames.has(folder.split("/")[0]!)) continue;
    const entries = await readdir(join(directory, folder), { withFileTypes: true }).catch((error: unknown) => {
      if (isMissing(error)) return [];
      throw error;
    });
    for (const entry of entries) {
      if (!entry.isFile() || !entry.name.endsWith(".md")) continue;
      byName.set(entry.name, { name: entry.name, relativePath: `${folder}/${entry.name}` });
    }
  }
  return [...byName.values()].sort((left, right) => compareCodePoints(right.name, left.name));
}

/** Whether a relative path inside an entry is one of its own comment folders, for fingerprints that ignore comments. */
export function isOwnCommentFolder(relativePath: string): boolean {
  return (COMMENT_FOLDERS as readonly string[]).includes(relativePath);
}

function isMissing(error: unknown): boolean {
  return isErrno(error, "ENOENT") || isErrno(error, "ENOTDIR");
}

function isErrno(error: unknown, code: string): boolean {
  return error instanceof Error && "code" in error && error.code === code;
}
