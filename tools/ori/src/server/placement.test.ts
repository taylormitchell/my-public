import { tmpdir } from "node:os";
import { expect, test } from "bun:test";
import { mkdir, mkdtemp, rm } from "node:fs/promises";
import { join } from "node:path";
import { createOriApplication } from "./app";

async function workspace() {
  const root = await mkdtemp(join(tmpdir(), "ori-placement-"));
  await mkdir(join(root, ".ori"));
  await mkdir(join(root, "page"));
  const application = createOriApplication({ root });
  const post = async (path: string, body: unknown) => {
    const response = await application.app.request(path, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    });
    return { status: response.status, body: await response.json() as Record<string, unknown> };
  };
  const order = async () => ((await post("/list", { path: "page" })).body.entries as Array<{ rawText: string | null; title: string | null; name: string }>)
    .map((entry) => entry.rawText ?? entry.title ?? entry.name);
  const dispose = async () => {
    await application.dispose();
    await rm(root, { recursive: true, force: true });
  };
  return { post, order, dispose };
}

test("API creations and moves go to the top of the parent unless placed", async () => {
  const { post, order, dispose } = await workspace();
  try {
    await post("/file/create-many", { parentPath: "page", texts: ["## Now", "## Later"], position: "end" });
    await post("/todo/create", { parentPath: "page", title: "Defaulted" });
    await post("/todo/create", { parentPath: "page", title: "At the end", position: "end" });
    await post("/directory/create", { parentPath: "page", title: "Folder" });
    expect(await order()).toEqual(["Folder", "Defaulted", "## Now", "## Later", "At the end"]);

    const anchored = await post("/todo/create", { parentPath: "page", title: "Anchored", relativeTo: "page/defaulted" });
    expect(anchored.status).toBe(200);
    expect(await order()).toEqual(["Folder", "Defaulted", "Anchored", "## Now", "## Later", "At the end"]);

    await post("/move", { path: "page/at-the-end", parentPath: "page" });
    expect((await order())[0]).toBe("At the end");

    const missingAnchor = await post("/todo/create", { parentPath: "page", title: "Lost", position: "below" });
    expect(missingAnchor.status).toBe(400);
    expect(String(missingAnchor.body.error)).toContain("needs relativeTo");
  } finally {
    await dispose();
  }
});

test("a heading places an entry at the top of its section", async () => {
  const { post, order, dispose } = await workspace();
  try {
    await post("/file/create-many", { parentPath: "page", texts: ["## Now", "first now", "## Later", "first later"], position: "end" });
    await post("/todo/create", { parentPath: "page", title: "By text", heading: "Later" });
    await post("/todo/create", { parentPath: "page", title: "By marker", heading: "## now" });
    expect(await order()).toEqual(["## Now", "By marker", "first now", "## Later", "By text", "first later"]);

    await post("/move", { path: "page/by-text", parentPath: "page", heading: "Now" });
    expect(await order()).toEqual(["## Now", "By text", "By marker", "first now", "## Later", "first later"]);

    const missing = await post("/todo/create", { parentPath: "page", title: "Nowhere", heading: "Someday" });
    expect(missing.status).toBe(400);
    expect(String(missing.body.error)).toContain("Headings: Now, Later");
    const conflicting = await post("/todo/create", { parentPath: "page", title: "Both", heading: "Now", position: "end" });
    expect(conflicting.status).toBe(400);
  } finally {
    await dispose();
  }
});
