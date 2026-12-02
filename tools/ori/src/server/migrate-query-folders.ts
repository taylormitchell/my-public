import { lstat, readFile } from "node:fs/promises";
import { join, posix } from "node:path";
import { METADATA_FILES } from "../shared/storage-paths";
import { parseDirectoryMetadata, type DirectoryMetadata } from "./directory-metadata";
import { loadWorkspaceIgnorePolicy } from "./ignore-policy";
import { workspaceDirectories } from "./migrate-comments";
import { writeWorkspaceJson } from "./workspace-state";
import type { WorkspaceMigration } from "./migrations";

const IDENTITY_FIELDS = ["type", "id", "title"];

const child = (directory: string, name: string) => directory ? `${directory}/${name}` : name;
const isEmptyText = (value: unknown) => typeof value === "string" && value.trim() === "";

const isRegularFile = (path: string) => lstat(path).then((stats) => stats.isFile(), (error) => {
  if (error instanceof Error && ["ENOENT", "ENOTDIR"].includes(String(Reflect.get(error, "code")))) return false;
  throw error;
});

/** The folder a query folder's metadata becomes, with every other field and its order kept; null when the metadata is not a legacy query's. */
function withoutQueryIdentity(metadata: DirectoryMetadata): DirectoryMetadata | null {
  if (metadata.type !== "query") return null;
  return Object.fromEntries(Object.entries(metadata).filter(([key, value]) => !IDENTITY_FIELDS.includes(key) && !(key === "description" && isEmptyText(value))));
}

/**
 * Turn each legacy query directory, in either metadata format, into a plain
 * folder with a query: `type`, `id`, `title` and an empty `description` go.
 * Every file is read and parsed before any is written, and a converted file no
 * longer matches, so a rerun converts only what is left.
 */
export async function convertQueryFolders(root: string, apply: boolean): Promise<number> {
  const policy = await loadWorkspaceIgnorePolicy(root);
  const converted: Array<{ path: string; metadata: DirectoryMetadata }> = [];
  for (const directory of await workspaceDirectories(root, policy)) {
    for (const file of METADATA_FILES) {
      const path = child(directory.path, file);
      if (policy.ignores(path) || !await isRegularFile(join(root, path))) continue;
      const stored = parseDirectoryMetadata(await readFile(join(root, path), "utf8"), path);
      const metadata = withoutQueryIdentity(stored);
      if (!metadata) continue;
      converted.push({ path, metadata });
      const name = posix.basename(directory.path);
      if (!apply && typeof stored.title === "string" && stored.title !== name) console.log(`Query folder ${directory.path || "(root)"}: label "${stored.title}" becomes "${name}"`);
    }
  }
  if (apply) for (const { path, metadata } of converted) await writeWorkspaceJson(root, path, metadata);
  return converted.length;
}

export const queryFolders: WorkspaceMigration = {
  name: "Query folders",
  description: "Make each query folder a plain folder with a query: remove its query type, id, and title",
  run: convertQueryFolders,
};
