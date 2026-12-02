import { extname } from "node:path";
import type { OriItem } from "./contracts";
import type { RustMutationService } from "./rust/mutations";
import type { RustFiles } from "./rust/files";
import { OriRepositoryError } from "./repository-error";
import { isEditableTextName } from "./media-types";
import { addRemoteFile } from "./remote-file";
import { DATABASE_HOME_HOST, DATABASE_HOME_ROOT } from "./database-home";
import { placeDatabase } from "./database-link";
import { REMOTE_ROOT, remoteLinkUri, type RemoteLink } from "../shared/remote-file";

export interface AddFileInput {
  parentPath: string;
  name: string;
  bytes: Uint8Array;
}

const SQLITE_HEADER = "SQLite format 3\0";

const numbered = (name: string, copy: number) => {
  if (copy === 1) return name;
  const extension = extname(name);
  return `${name.slice(0, name.length - extension.length)} (${copy})${extension}`;
};

/**
 * Adds a file to a folder: text Ori can edit becomes a workspace file, a SQLite database goes to the database
 * home, and anything else goes to Dropbox under /Ori. The last two get a link file in the folder. A taken name
 * gets a numeric suffix, so nothing is overwritten.
 */
export async function addFile(
  repository: RustFiles,
  mutations: RustMutationService,
  { parentPath, name, bytes }: AddFileInput,
): Promise<OriItem> {
  const trimmed = validFileName(name);
  const parent = await requireFolder(repository, parentPath);

  if (Buffer.from(bytes.subarray(0, SQLITE_HEADER.length)).toString("latin1") === SQLITE_HEADER) return linkNewFile(repository, mutations, parent, trimmed, databaseStore(parent, bytes));
  const text = isEditableTextName(trimmed) ? decodeText(bytes) : null;
  if (text !== null) return mutations.create({ parentPath, title: trimmed, name: trimmed, type: "file", body: text });

  const folder = `${REMOTE_ROOT}${parent ? `/${parent}` : ""}`;
  return linkNewFile(repository, mutations, parent, trimmed, async (candidate) => {
    const link: RemoteLink = { kind: "dropbox", path: `${folder}/${candidate}` };
    const stored = await addRemoteFile(link.path, bytes).catch((error: unknown) => {
      throw new OriRepositoryError(`Could not upload ${candidate} to Dropbox: ${error instanceof Error ? error.message : String(error)}`);
    });
    return stored ? link : null;
  });
}

/** Creates an empty database in the database home and a link file for it in a folder. */
export async function createDatabase(
  repository: RustFiles,
  mutations: RustMutationService,
  { parentPath, name }: Omit<AddFileInput, "bytes">,
): Promise<OriItem> {
  const trimmed = validFileName(name);
  const parent = await requireFolder(repository, parentPath);
  return linkNewFile(repository, mutations, parent, trimmed, databaseStore(parent));
}

function validFileName(name: string): string {
  const trimmed = name.trim();
  if (!trimmed || trimmed === "." || trimmed === ".." || /[/\\\0]/.test(trimmed)) throw new OriRepositoryError(`Not a file name: ${name}`);
  return trimmed;
}

async function requireFolder(repository: RustFiles, path: string): Promise<string> {
  const folder = await repository.getStorage(path).catch(() => null);
  if (!folder || folder.item.entryKind !== "directory") throw new OriRepositoryError(`Not a folder: ${path}`, 404);
  return folder.item.path;
}

/** Stores a new file under the first free name (`name`, `name (2)`, ...) that is free in the folder too, and creates the folder's link file to it. `store` returns the link, or null when the name is taken where the file lives. */
async function linkNewFile(
  repository: RustFiles,
  mutations: RustMutationService,
  folder: string,
  name: string,
  store: (candidate: string) => Promise<RemoteLink | null>,
): Promise<OriItem> {
  for (let copy = 1; ; copy += 1) {
    const candidate = numbered(name, copy);
    const linkName = `${candidate}.uri`;
    if (await repository.getStorage(folder ? `${folder}/${linkName}` : linkName).catch(() => null)) continue;
    const link = await store(candidate);
    if (!link) continue;
    return mutations.create({ parentPath: folder, title: linkName, name: linkName, type: "file", body: `${remoteLinkUri(link)}\n`, strictName: true });
  }
}

/** Places a database, with `bytes` or empty, at the folder's path in the database home. */
const databaseStore = (folder: string, bytes?: Uint8Array) => async (candidate: string): Promise<RemoteLink | null> => {
  const link: RemoteLink = { kind: "sqlite", host: DATABASE_HOME_HOST, path: `${DATABASE_HOME_ROOT}${folder ? `/${folder}` : ""}/${candidate}` };
  return await placeDatabase(link, bytes) ? link : null;
};

function decodeText(bytes: Uint8Array): string | null {
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    return null;
  }
}
