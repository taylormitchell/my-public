import { join } from "node:path";
import createWorkbenchApi from "./api";
import { stageStatic } from "./stage";

const port = Number(process.env.PORT ?? 8456);
const API_PREFIX = "/api/workbench";
let files = await stageStatic();
const api = await createWorkbenchApi();

/** Local dev: the same page and handler app-server serves, on one origin; reloading the page restages the static files. */
Bun.serve({
  port,
  hostname: "127.0.0.1",
  idleTimeout: 60,
  async fetch(request) {
    const url = new URL(request.url);
    if (url.pathname.startsWith(`${API_PREFIX}/`)) {
      url.pathname = `/api${url.pathname.slice(API_PREFIX.length)}`;
      return api.fetch(new Request(url, request));
    }
    if (url.pathname === "/") files = await stageStatic();
    const file = Bun.file(join(files, url.pathname === "/" ? "index.html" : url.pathname));
    if (url.pathname.includes("..") || !(await file.exists())) return new Response("not found", { status: 404 });
    return new Response(file, { headers: { "cache-control": "no-cache" } });
  },
});
console.log(`design workbench on http://127.0.0.1:${port}`);
