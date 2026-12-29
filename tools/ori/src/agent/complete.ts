import { randomUUID } from "node:crypto";
import { mkdir, realpath, rename, writeFile } from "node:fs/promises";
import { dirname, isAbsolute, join, relative, resolve } from "node:path";
import { parseDirectoryMetadata, serializeDirectoryMetadata } from "../server/directory-metadata";
import { serializeOriDocument } from "../server/frontmatter";
import { newCommentFileName } from "../server/comment-document";
import { commentWriteFolder, readDirectoryMetadataSource, refuseMovedTodos, writeDirectoryMetadataFile } from "../server/workspace-format";
import { completeTodoMetadata, localDateInTimeZone, normalizeDate, stringField } from "../server/todo-metadata";

export async function completeFileTodo(root: string, path: string, completed: boolean, options: { asOf?: string; timeZone?: string }): Promise<{ path: string; advanced: boolean; metadata: Record<string, unknown> }> {
  if (!path || isAbsolute(path) || path.split(/[\\/]/).includes("..")) throw new Error("Expected a workspace-relative todo directory path");
  const workspace = await realpath(root);
  await refuseMovedTodos(workspace);
  const directory = await realpath(resolve(workspace, path));
  const relativePath = relative(workspace, directory);
  if (relativePath === ".." || relativePath.startsWith("../") || isAbsolute(relativePath)) throw new Error("Todo must be inside the workspace");
  const stored = await readDirectoryMetadataSource(workspace, directory);
  if (!stored) throw new Error(`Not a todo: ${path}`);
  const metadata = parseDirectoryMetadata(stored.source, stored.path);
  if (metadata.type !== "todo") throw new Error(`Not a todo: ${path}`);
  const asOf = options.asOf !== undefined ? normalizeDate(options.asOf) : localDateInTimeZone(options.timeZone);
  if (options.timeZone !== undefined) new Intl.DateTimeFormat("en-US", { timeZone: options.timeZone });
  const assignee = stringField(metadata.assignee);
  const advanced = completeTodoMetadata(metadata, completed, asOf, options.timeZone);
  await writeDirectoryMetadataFile(workspace, stored.path, serializeDirectoryMetadata(metadata), atomicWrite);
  if (assignee && assignee !== metadata.assignee) {
    const createdAt = new Date().toISOString();
    await atomicWrite(join(directory, await commentWriteFolder(workspace), newCommentFileName(createdAt)), serializeOriDocument({ createdAt, summary: "Cleared assignee" }, `Cleared assignment to ${assignee}`));
  }
  return { path, advanced, metadata };
}

async function atomicWrite(path: string, text: string | Uint8Array): Promise<void> {
  await mkdir(dirname(path), { recursive: true });
  const temporary = `${path}.${randomUUID()}.tmp`;
  await writeFile(temporary, text);
  await rename(temporary, path);
}
