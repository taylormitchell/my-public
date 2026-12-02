import { join } from "node:path";
import { tmpdir } from "node:os";
import { expect, test } from "bun:test";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { createOriApplication } from "./app";
import { OriDirectorySchema } from "./contracts";

test("link clip accepts a text/plain JSON body and places the link at the top", async () => {
  const root = await mkdtemp(join(tmpdir(), "ori-link-clip-"));
  const application = createOriApplication({ root });
  const worker = application.dependencies;
  try {
    const today = await worker.mutations.create({ parentPath: "", title: "today", type: "folder" });
    await worker.mutations.create({ parentPath: today.path, title: "Existing", type: "todo" });
    const response = await application.app.request("/link/clip", {
      method: "POST", headers: { "content-type": "text/plain;charset=UTF-8" },
      body: JSON.stringify({ parentPath: today.path, url: "https://github.com/acme/widgets/pull/1", title: "Fix a/b thing · acme/widgets#1" }),
    });
    expect(response.status).toBe(200);
    const item = await response.json() as { path: string };
    expect(item.path).toBe(`${today.path}/Fix a b thing · acme widgets#1.uri`);
    expect(await readFile(join(root, item.path), "utf8")).toBe("https://github.com/acme/widgets/pull/1\n");
    const listing = await application.app.request("/list", {
      method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ path: today.path }),
    });
    expect(OriDirectorySchema.parse(await listing.json()).entries[0]?.path).toBe(item.path);

    const invalid = await application.app.request("/link/clip", { method: "POST", body: JSON.stringify({ url: "nope" }) });
    expect(invalid.status).toBe(400);

    const page = await application.app.request(`/link/clip?${new URLSearchParams({ parentPath: today.path, url: "https://github.com/acme/client/pull/2", title: "A GitHub PR" })}`);
    expect(page.status).toBe(200);
    expect(await page.text()).toContain("window.close()");
    const after = await application.app.request("/list", {
      method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ path: today.path }),
    });
    expect(OriDirectorySchema.parse(await after.json()).entries[0]?.path).toBe(`${today.path}/A GitHub PR.uri`);
  } finally {
    await application.dispose();
    await rm(root, { recursive: true, force: true });
  }
});
