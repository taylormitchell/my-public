import { createHash, randomUUID } from "node:crypto";
import { lstat, mkdir, open, readFile, realpath, rm, stat } from "node:fs/promises";
import { basename, dirname, join, relative } from "node:path";
import { Hono, type Context } from "hono";
import { ORI_CLIENT_HEADER } from "../shared/changes";
import { addFile, decodeText, MAX_TEXT_BYTES } from "./add-file";
import type { OriItem } from "./contracts";
import { isLinkFilePath, remoteLinkOfFile } from "./link";
import { isEditableTextName, rawMediaType } from "./media-types";
import { cacheRemoteFile, remoteImageUrl } from "./remote-file";
import { OriRepositoryError } from "./repository-error";
import type { OriHistoryCapture, OriHistoryExecution, RustHost } from "./rust/host";
import type { OriStorageEntry, RustFiles } from "./rust/files";
import type { RustMutationService } from "./rust/mutations";
import type { RustTrashService } from "./rust/trash";

/** Pages that may read and write files; `host` is the request's own. */
export function isTrustedOrigin(origin: string, host?: string): boolean {
  return /^https:\/\/(?:[a-z0-9-]+\.)*taylors\.tech$/i.test(origin)
    || /^http:\/\/(?:localhost|127\.0\.0\.1)(?::\d+)?$/.test(origin)
    || (host !== undefined && URL.parse(origin)?.host === host);
}

const HASHED_BYTES = 8 * 1024 * 1024;
const sha256 = (bytes: Uint8Array | string) => createHash("sha256").update(bytes).digest("hex");

/** A file's version: the hash of its bytes, which the engine's `expectedHash` compares too, or its size and time when it is large. */
async function versionOf(absolutePath: string): Promise<{ etag: string; size: number; modified: Date; bytes: Buffer<ArrayBuffer> | null }> {
  const info = await stat(absolutePath);
  const bytes = info.size <= HASHED_BYTES ? await readFile(absolutePath) : null;
  return { etag: bytes ? `"${sha256(bytes)}"` : `"${info.size.toString(16)}-${Math.round(info.mtimeMs).toString(16)}"`, size: bytes?.byteLength ?? info.size, modified: info.mtime, bytes };
}

const tagMatches = (header: string, etag: string | null) =>
  etag !== null && (header.trim() === "*" || header.split(",").some((tag) => tag.trim().replace(/^W\//, "") === etag));

/** Answers with a file's bytes, or the part a Range header asks for, which audio and video players need to seek, and Safari to play a video at all. The response must reach Bun as it is: around a wrapped one, Bun reads a large file ahead into memory. */
async function sendFile(c: Context, absolutePath: string, mediaType: string, remoteRev?: string): Promise<Response> {
  const version = await versionOf(absolutePath);
  const etag = remoteRev === undefined ? version.etag : `"${remoteRev}"`;
  const headers: Record<string, string> = {
    "Content-Type": mediaType,
    "X-Content-Type-Options": "nosniff",
    "Cache-Control": "no-cache",
    "Accept-Ranges": "bytes",
    ETag: etag,
    ...(remoteRev === undefined ? { "Last-Modified": version.modified.toUTCString() } : {}),
  };
  if (tagMatches(c.req.header("If-None-Match") ?? "", etag)) return new Response(null, { status: 304, headers });
  const part = (start: number, end: number) => version.bytes ? version.bytes.subarray(start, end) : Bun.file(absolutePath).slice(start, end);
  const { size } = version;
  const ifRange = c.req.header("If-Range");
  const range = ifRange === undefined || ifRange === etag ? /^bytes=(\d*)-(\d*)$/.exec(c.req.header("Range") ?? "") : null;
  if (!range || (!range[1] && !range[2])) return new Response(part(0, size), { headers: { ...headers, "Content-Length": String(size) } });
  const start = range[1] ? Number(range[1]) : Math.max(0, size - Number(range[2]));
  const end = range[1] && range[2] ? Math.min(Number(range[2]), size - 1) : size - 1;
  if (start > end) return new Response(null, { status: 416, headers: { "Content-Range": `bytes */${size}` } });
  return new Response(part(start, end + 1), { status: 206, headers: { ...headers, "Content-Length": String(end + 1 - start), "Content-Range": `bytes ${start}-${end}/${size}` } });
}

/** Sends a workspace file as it is. A link file to a Dropbox file answers with that file, so a page reads it like the files beside it, and an image in the width `?width` asks for; `?link` answers with the link itself. */
export async function sendWorkspaceFile(c: Context, target: OriStorageEntry): Promise<Response> {
  const link = c.req.query("link") === undefined ? await remoteLink(target) : null;
  if (!link) return sendFile(c, target.absolutePath, rawMediaType(target.item.name));
  if (link.kind === "sqlite") return c.text(`${target.item.name} links to a live database, which is not downloaded. Run SQL on it with the database.sql operation (ori sql).`, 400);
  const resized = await remoteImageUrl(link.path, Number(c.req.query("width")));
  if (resized) return new Response(null, { status: 302, headers: { Location: resized, "Cache-Control": "private, max-age=86400" } });
  const remote = await cacheRemoteFile(link.path);
  if (!remote) return c.text(`Not in Dropbox: ${link.path}`, 404);
  return sendFile(c, remote.localPath, rawMediaType(link.path), remote.rev);
}

const remoteLink = async (target: OriStorageEntry) =>
  isLinkFilePath(target.item.name) ? remoteLinkOfFile(await readFile(target.absolutePath, "utf8")) : null;

/** The entry a link in the workspace points at, or the entry itself; null when the link is broken or leaves the workspace. */
export async function followLink(repository: RustFiles, entry: OriStorageEntry | null): Promise<OriStorageEntry | null> {
  if (!entry?.isSymlink) return entry;
  return entry.item.targetPath === null ? null : repository.getStorageToRead(entry.item.targetPath);
}

/** Runs `use` with the request's body in a file on the workspace's disk, so a file of any size passes through without being held in memory. A body cut short writes nothing. */
export async function withReceivedBody<Result>(root: string, request: Request, use: (body: { path: string; size: number }) => Promise<Result>): Promise<Result> {
  const path = join(root, ".ori", "cache", `add-${randomUUID()}`);
  await mkdir(dirname(path), { recursive: true });
  try {
    let size = 0;
    const file = await open(path, "wx");
    try {
      for await (const chunk of (request.body ?? []) as unknown as AsyncIterable<Uint8Array>) {
        await file.appendFile(chunk);
        size += chunk.byteLength;
      }
    } finally {
      await file.close();
    }
    const declared = Number(request.headers.get("Content-Length") ?? size);
    if (declared !== size) throw new OriRepositoryError(`The request declared ${declared} bytes and carried ${size}, so nothing was written`);
    return await use({ path, size });
  } finally {
    await rm(path, { force: true });
  }
}

type FilesStatus = 400 | 403 | 404 | 405 | 409 | 412;

class FilesError extends Error {
  constructor(readonly status: FilesStatus, message: string) {
    super(message);
  }
}

export interface FilesApiDependencies {
  repository: RustFiles;
  mutations: RustMutationService;
  trash: RustTrashService;
  rust: RustHost;
  /** Runs one write at a time; a body is received before, so a slow upload holds up nothing. */
  exclusive<Result>(run: () => Promise<Result>): Promise<Result>;
  executeHistory<Result>(clientId: string, label: string, run: (capture: OriHistoryCapture | null) => Promise<Result>): Promise<OriHistoryExecution<Result>>;
  /** Puts the undo receipt in the response's headers. */
  reportHistory(c: Context, execution: OriHistoryExecution<unknown>): unknown;
}

const parentOf = (path: string) => (path.includes("/") ? path.slice(0, path.lastIndexOf("/")) : "");
const inFolder = (folder: string, name: string) => (folder ? `${folder}/${name}` : name);
const shown = (path: string) => path || "the workspace root";
const fileAddress = (path: string, folder: boolean) => `/api/files/${path.split("/").map(encodeURIComponent).join("/")}${folder && path ? "/" : ""}`;

function checkedPath(path: string): string {
  if (path && path.split("/").some((name) => !name || name === "." || name === "..") || path.includes("\0")) throw new FilesError(400, `Not a workspace path: ${path}`);
  return path;
}

/** The workspace path in a request's address, and whether the address ends with a slash, as a folder's does. */
function addressed(c: Context): { path: string; slash: boolean } {
  const { pathname } = new URL(c.req.url);
  let path: string;
  try {
    path = decodeURIComponent(pathname.slice(pathname.indexOf("/files") + "/files".length + 1));
  } catch {
    throw new FilesError(400, "The address is not valid percent-encoding");
  }
  const slash = path === "" || path.endsWith("/");
  return { path: checkedPath(path.replace(/\/$/, "")), slash };
}

/**
 * `/api/files/<path>`: the workspace's files over plain HTTP. GET reads a file or lists a folder, PUT creates or replaces, POST
 * adds to a folder under a free name, PATCH moves and DELETE moves to trash. Every write is one of Ori's own mutations.
 */
export function createFilesApi({ repository, mutations, trash, rust, exclusive, executeHistory, reportHistory }: FilesApiDependencies): Hono {
  const root = repository.workspaceRoot();

  /** `path` with linked folders above it replaced by the folders they point to, since writes and folder orders belong to the real folder. */
  const physical = async (path: string) => {
    if (!path) return path;
    const [realRoot, parent] = await Promise.all([realpath(root), realpath(join(root, parentOf(path))).catch(() => null)]);
    if (parent === null) return path;
    const folder = relative(realRoot, parent);
    if (folder === ".." || folder.startsWith("../")) throw new FilesError(404, `Nothing at ${path}`);
    return inFolder(folder, basename(path));
  };
  const entryAt = async (path: string) => repository.getStorageToRead(await physical(path));
  const requireEntry = async (path: string) => {
    const entry = await entryAt(path);
    if (!entry) throw new FilesError(404, `Nothing at ${shown(path)}`);
    return entry;
  };
  const requireParent = async (path: string) => {
    const parent = await followLink(repository, await entryAt(parentOf(path)));
    if (parent?.item.entryKind !== "directory") throw new FilesError(409, `No folder at ${shown(parentOf(path))}`);
    const name = basename(path);
    if (name !== name.trim()) throw new FilesError(400, `A name cannot start or end with a space: "${name}"`);
    return { parentPath: parent.item.path, name, path: inFolder(parent.item.path, name) };
  };
  const refuseOwnData = (path: string) => {
    if (path.split("/").includes(".ori") && !path.startsWith(".ori/views/")) throw new FilesError(403, `${path} is Ori's own data`);
  };

  const describe = async (item: OriItem & { target?: OriItem | null }) => {
    const target = item.entryKind === "symlink" ? item.target ?? (item.targetPath === null ? null : await repository.getItem(item.targetPath).catch(() => null)) : item;
    const absolute = join(root, item.path);
    const info = target ? await stat(absolute).catch(() => null) : await lstat(absolute).catch(() => null);
    const kind = !target ? "link" : target.entryKind === "directory" ? "folder" : "file";
    const title = item.title ?? target?.title;
    return {
      name: item.name,
      path: item.path,
      kind,
      size: kind === "file" ? info?.size ?? null : null,
      modified: info?.mtime.toISOString() ?? null,
      ...(title ? { title } : {}),
      ...(item.entryKind === "symlink" && item.targetPath !== null ? { link: item.targetPath } : {}),
    };
  };

  /** Refuses the write when the version the client names is not the one stored. */
  const checkVersion = async (c: Context, target: OriStorageEntry | null) => {
    const wanted = c.req.header("If-Match");
    const unwanted = c.req.header("If-None-Match");
    if (wanted === undefined && unwanted === undefined) return null;
    const etag = target?.item.entryKind === "file" ? (await versionOf(target.absolutePath)).etag : target ? '"folder"' : null;
    if (wanted !== undefined && !tagMatches(wanted, etag)) throw new FilesError(412, target ? `${target.item.path} has changed since you read it` : "There is no such file to replace");
    if (unwanted !== undefined && tagMatches(unwanted, etag)) throw new FilesError(412, `${target!.item.path} already exists`);
    return wanted === undefined ? null : etag;
  };

  const run = async <Result>(c: Context, label: string, write: () => Promise<Result>): Promise<Result> => {
    const execution = await executeHistory(c.req.header(ORI_CLIENT_HEADER) ?? "", label, write);
    reportHistory(c, execution);
    if (execution.error !== undefined) throw execution.error;
    return execution.value as Result;
  };

  const written = async (c: Context, item: OriItem, created: boolean) => {
    const folder = item.entryKind === "directory";
    if (!folder) c.header("ETag", (await versionOf(join(root, item.path))).etag);
    if (created) c.header("Location", fileAddress(item.path, folder));
    return c.json(await describe(item), created ? 201 : 200);
  };

  const read = async (c: Context) => {
    const { path, slash } = addressed(c);
    const target = await followLink(repository, await requireEntry(path));
    if (!target) throw new FilesError(404, `${path} is a link to something outside the workspace, or to nothing`);
    if (target.item.entryKind !== "directory") {
      if (slash) throw new FilesError(404, `${path} is a file; its address has no slash at the end`);
      return sendWorkspaceFile(c, target);
    }
    if (!slash) {
      const url = new URL(c.req.url);
      return c.body(null, 307, { Location: `./${url.pathname.slice(url.pathname.lastIndexOf("/") + 1)}/${url.search}` });
    }
    await rust.coordinator.ensureFresh();
    const { entries } = await rust.engine.call<{ entries: Array<OriItem & { target: OriItem | null; isResult?: boolean }> }>("list", { path: target.item.path });
    const body = JSON.stringify(await Promise.all(entries.filter((entry) => !entry.isResult).map(describe)));
    const etag = `"${sha256(body)}"`;
    const headers = { "Content-Type": "application/json", "Cache-Control": "no-cache", ETag: etag };
    if (tagMatches(c.req.header("If-None-Match") ?? "", etag)) return new Response(null, { status: 304, headers });
    return new Response(body, { headers });
  };

  const putFolder = (c: Context, path: string) => exclusive(async () => {
    const existing = await entryAt(path);
    const target = await followLink(repository, existing);
    if (target?.item.entryKind === "directory") return written(c, target.item, false);
    if (existing) throw new FilesError(409, `There is a file at ${path}`);
    refuseOwnData(path);
    const { parentPath, name } = await requireParent(path);
    return written(c, await run(c, `Create ${name}`, () => mutations.create({ parentPath, title: name, name, type: "folder", exactName: true, strictName: true, position: "end" })), true);
  });

  const putFile = (c: Context, path: string) => withReceivedBody(root, c.req.raw, (body) => exclusive(async () => {
    const existing = await entryAt(path);
    const target = await followLink(repository, existing);
    if (existing && !target) throw new FilesError(409, `${path} is a link to something outside the workspace, or to nothing`);
    if (target?.item.entryKind === "directory") throw new FilesError(409, `There is a folder at ${path}`);
    if (target && c.req.query("link") === undefined && await remoteLink(target)) throw new FilesError(409, `${path} links to a file kept elsewhere; add ?link to replace the link itself`);
    const etag = await checkVersion(c, target);
    const text = async () => body.size <= MAX_TEXT_BYTES ? decodeText(await readFile(body.path)) : null;
    if (target) {
      const { path: at, editableSource } = target.item;
      const content = editableSource ? await text() : null;
      if (content === null) refuseOwnData(at);
      const item = await run(c, `Edit ${at}`, () => content === null
        ? mutations.replaceBinary(at, body.path)
        : mutations.updateFileContent({ path: at, body: content, expectedHash: etag?.slice(1, -1) }));
      return written(c, item, false);
    }
    const { parentPath, name, path: at } = await requireParent(path);
    refuseOwnData(at);
    const content = isEditableTextName(name) ? await text() : null;
    const item = await run(c, `Create ${name}`, () => content === null
      ? mutations.addBinary(parentPath, (copy) => {
        if (copy > 1) throw new FilesError(409, `${at} already exists`);
        return name;
      }, body.path)
      : mutations.create({ parentPath, title: name, name, type: "file", body: content, strictName: true, position: "end" }));
    return written(c, item, true);
  }));

  const post = async (c: Context) => {
    const { path } = addressed(c);
    const folder = await followLink(repository, await requireEntry(path));
    if (folder?.item.entryKind !== "directory") throw new FilesError(405, `POST adds a file to a folder, and ${path} is not one; use PUT to replace a file`);
    refuseOwnData(folder.item.path);
    const name = c.req.query("name");
    if (!name) throw new FilesError(400, "Name the new file with ?name=");
    return withReceivedBody(root, c.req.raw, ({ path: source }) => exclusive(async () =>
      written(c, await run(c, `Create ${name}`, () => addFile(repository, mutations, { parentPath: folder.item.path, name, source })), true)));
  };

  const patch = async (c: Context) => {
    const { path: from } = addressed(c);
    const input: unknown = await c.req.json().catch(() => null);
    const wanted = typeof input === "object" && input !== null ? Reflect.get(input, "path") : undefined;
    if (typeof wanted !== "string" || !wanted.replace(/\//g, "")) throw new FilesError(400, 'Send the new path as JSON: {"path": "folder/name"}');
    const to = checkedPath(wanted.replace(/^\//, "").replace(/\/$/, ""));
    await rust.coordinator.ensureFresh();
    return exclusive(async () => {
      const entry = await requireEntry(from);
      if (!entry.item.path) throw new FilesError(400, "The workspace root cannot be moved");
      const source = { path: entry.item.path, parentPath: parentOf(entry.item.path), name: entry.item.name };
      refuseOwnData(source.path);
      await checkVersion(c, await followLink(repository, entry));
      const destination = await requireParent(to);
      refuseOwnData(destination.path);
      if (destination.path === source.path) return written(c, entry.item, false);
      const taken = (path: string) => lstat(join(root, path)).then(() => true, () => false);
      if (await taken(destination.path)) throw new FilesError(409, `${destination.path} already exists`);
      if (destination.path.startsWith(`${source.path}/`)) throw new FilesError(409, `${source.path} cannot move into itself`);
      const rename = async (path: string) => (await mutations.rename(path, destination.name, "name")).item;
      const move = async (path: string) => (await mutations.move({ path, parentPath: destination.parentPath, position: "end" })).item;
      const item = await run(c, `Move ${source.name}`, async () => {
        if (source.parentPath === destination.parentPath) return rename(source.path);
        if (source.name === destination.name) return move(source.path);
        // Ori moves and renames in two steps, so one of the two names in between has to be free.
        if (!await taken(inFolder(destination.parentPath, source.name))) return rename((await move(source.path)).path);
        if (!await taken(inFolder(source.parentPath, destination.name))) return move((await rename(source.path)).path);
        throw new FilesError(409, `${source.name} cannot move to ${destination.path} in one step; rename it first`);
      });
      c.header("Location", fileAddress(item.path, item.entryKind === "directory"));
      return written(c, item, false);
    });
  };

  const remove = async (c: Context) => {
    const { path } = addressed(c);
    await rust.coordinator.ensureFresh();
    return exclusive(async () => {
      const entry = await requireEntry(path);
      if (!entry.item.path) throw new FilesError(400, "The workspace root cannot be deleted");
      refuseOwnData(entry.item.path);
      await checkVersion(c, await followLink(repository, entry));
      const { failures } = await run(c, `Delete ${entry.item.title ?? entry.item.name}`, () => trash.remove([entry.item.path]));
      if (failures[0]) throw new FilesError(409, failures[0].error);
      return c.body(null, 204);
    });
  };

  return new Hono()
    .onError((error, c) => {
      if (error instanceof FilesError) return c.text(error.message, error.status);
      if (error instanceof OriRepositoryError) return c.text(error.message, error.status === 409 && c.req.header("If-Match") !== undefined ? 412 : error.status);
      const code = Reflect.get(error, "code");
      if (error.name === "AbortError") return c.text("The upload was cut short, so nothing was written", 400);
      if (code === "EACCES") return c.text("Permission denied", 403);
      if (code === "ENAMETOOLONG") return c.text("The name is too long", 400);
      throw error;
    })
    .use("*", async (c, next) => {
      // A request a page can send without a preflight reaches here from any site.
      const origin = c.req.header("Origin");
      if (!["GET", "HEAD", "OPTIONS"].includes(c.req.method) && origin && !origin.startsWith("ori://") && !isTrustedOrigin(origin, c.req.header("Host"))) {
        return c.text("Another site's page may not change files", 403);
      }
      return next();
    })
    .get("*", read)
    .put("*", (c) => {
      const { path, slash } = addressed(c);
      return slash ? putFolder(c, path) : putFile(c, path);
    })
    .post("*", post)
    .patch("*", patch)
    .delete("*", remove);
}
