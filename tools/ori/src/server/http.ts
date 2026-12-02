import { Hono } from "hono";
import { cors } from "hono/cors";
import { readFile } from "node:fs/promises";
import { connectOpenCodeServer } from "../opencode/connection";
import { ORI_CLIENT_HEADER } from "../shared/changes";
import { API_PATH, createOriApplication, type OriServerOptions } from "./app";
import { isLinkFilePath, remoteLinkOfFile } from "./link";
import { rawMediaType } from "./media-types";
import { readRemoteFile, remoteImageUrl } from "./remote-file";

/** Answers with all of `bytes`, or with the part a Range header asks for, which audio and video players need to seek. */
function bytesResponse(bytes: Buffer<ArrayBuffer>, range: string | undefined, headers: Record<string, string>): Response {
  const match = /^bytes=(\d*)-(\d*)$/.exec(range ?? "");
  if (!match || (!match[1] && !match[2])) return new Response(bytes, { headers: { ...headers, "Accept-Ranges": "bytes" } });
  const start = match[1] ? Number(match[1]) : Math.max(0, bytes.byteLength - Number(match[2]));
  const end = match[1] && match[2] ? Math.min(Number(match[2]), bytes.byteLength - 1) : bytes.byteLength - 1;
  if (start > end) return new Response(null, { status: 416, headers: { "Content-Range": `bytes */${bytes.byteLength}` } });
  return new Response(bytes.subarray(start, end + 1), {
    status: 206,
    headers: { ...headers, "Accept-Ranges": "bytes", "Content-Range": `bytes ${start}-${end}/${bytes.byteLength}` },
  });
}

export function createOriServer(options: OriServerOptions): Hono {
  const serverOptions = { openCode: connectOpenCodeServer, ...options, backgroundLiveDetails: true };
  const { app, dependencies: { repository } } = createOriApplication(serverOptions);
  const rawPath = (requestPath: string) => decodeURIComponent(requestPath.slice(requestPath.indexOf("/fs/raw/") + "/fs/raw/".length));
  const rawTarget = async (requestPath: string) => {
    const storage = await repository.getStorage(rawPath(requestPath)).catch(() => null);
    const target = storage?.item.entryKind === "symlink" && storage.item.targetPath ? await repository.getStorage(storage.item.targetPath) : storage;
    return target && target.item.entryKind === "file" ? target : null;
  };
  return new Hono().use(`${API_PATH}/*`, cors({
    origin: (origin) => /^https:\/\/(?:[a-z0-9-]+\.)*taylors\.tech$/i.test(origin)
      || /^http:\/\/(?:localhost|127\.0\.0\.1)(?::\d+)?$/.test(origin) ? origin : undefined,
    allowMethods: ["GET", "HEAD", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
    allowHeaders: ["Content-Type", ORI_CLIENT_HEADER],
  })).route(
    API_PATH,
    app.get("/openapi.json", async (c) => {
      const { generateOriOpenApiDocument } = await import("./openapi");
      return c.json(await generateOriOpenApiDocument(serverOptions));
    }).get("/fs/raw/*", async (c) => {
      // Serves workspace files as they are, so an HTML file opened in the web client runs with the files beside it.
      const target = await rawTarget(c.req.path);
      if (!target) return c.text(`Not a file: ${rawPath(c.req.path)}`, 404);
      // A link file to a Dropbox file answers with that file's bytes, so a page reads it like the files beside it; `?link` answers with the link itself.
      const link = isLinkFilePath(target.item.name) && c.req.query("link") === undefined
        ? remoteLinkOfFile(await readFile(target.absolutePath, "utf8"))
        : null;
      if (link?.kind === "sqlite") return c.text(`${target.item.name} links to a live database, which is not downloaded. Run SQL on it with the database.sql operation (ori sql).`, 400);
      const remotePath = link?.path;
      if (remotePath) {
        const resized = await remoteImageUrl(remotePath, Number(c.req.query("width")));
        if (resized) return new Response(null, { status: 302, headers: { Location: resized, "Cache-Control": "private, max-age=86400" } });
        const remote = await readRemoteFile(remotePath);
        if (!remote) return c.text(`Not in Dropbox: ${remotePath}`, 404);
        const etag = `"${remote.rev}"`;
        if (c.req.header("If-None-Match") === etag) return new Response(null, { status: 304, headers: { ETag: etag } });
        return bytesResponse(remote.bytes, c.req.header("Range"), {
          "Content-Type": rawMediaType(remotePath),
          "X-Content-Type-Options": "nosniff",
          "Cache-Control": "no-cache",
          ETag: etag,
        });
      }
      return new Response(await readFile(target.absolutePath), {
        headers: {
          "Content-Type": rawMediaType(target.item.name),
          "X-Content-Type-Options": "nosniff",
          "Cache-Control": "no-cache",
        },
      });
    }),
  );
}
