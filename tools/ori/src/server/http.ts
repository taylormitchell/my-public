import { Hono } from "hono";
import { cors } from "hono/cors";
import { ORI_CLIENT_HEADER } from "../shared/changes";
import { API_PATH, createOriApplication, type OriServerOptions } from "./app";
import { followLink, isTrustedOrigin, sendWorkspaceFile } from "./files-api";

export function createOriServer(options: OriServerOptions): Hono {
  const serverOptions = { ...options, backgroundLiveDetails: true };
  const { app, dependencies: { repository } } = createOriApplication(serverOptions);
  const rawPath = (requestPath: string) => decodeURIComponent(requestPath.slice(requestPath.indexOf("/fs/raw/") + "/fs/raw/".length));
  const preflight = cors({
    origin: (origin) => isTrustedOrigin(origin) ? origin : undefined,
    allowMethods: ["GET", "HEAD", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
    allowHeaders: ["Content-Type", ORI_CLIENT_HEADER, "If-Match", "If-None-Match", "Range"],
  });
  return new Hono().use(`${API_PATH}/*`, async (c, next) => {
    if (c.req.method === "OPTIONS") return preflight(c, next);
    await next();
    // Set on the response itself, since `cors` would wrap it (see `sendFile`).
    const { headers } = c.res;
    const origin = c.req.header("Origin");
    if (origin && isTrustedOrigin(origin)) headers.set("Access-Control-Allow-Origin", origin);
    headers.set("Access-Control-Expose-Headers", "ETag, Location, Content-Range, Accept-Ranges");
    if (!/\borigin\b/i.test(headers.get("Vary") ?? "")) headers.append("Vary", "Origin");
  }).route(
    API_PATH,
    app.get("/openapi.json", async (c) => {
      const { generateOriOpenApiDocument } = await import("./openapi");
      return c.json(await generateOriOpenApiDocument(serverOptions));
    }).get("/fs/raw/*", async (c) => {
      // `/files/*` replaces this; the native apps and pages that work out their own path still use it.
      const target = await followLink(repository, await repository.getStorageToRead(rawPath(c.req.path)));
      if (target?.item.entryKind !== "file") return c.text(`Not a file: ${rawPath(c.req.path)}`, 404);
      return sendWorkspaceFile(c, target);
    }),
  );
}
