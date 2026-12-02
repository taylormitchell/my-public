import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import { lstat, mkdir, mkdtemp, readlink, rm, writeFile } from "node:fs/promises";
import { expect, test } from "bun:test";
import { createOriApplication } from "./app";

type Item = { path: string; name: string; type: string; entryKind: string; targetPath: string | null };
type Entry = Item & { target: Item | null };

async function workspace() {
  const root = await mkdtemp(join(tmpdir(), "ori-root-link-"));
  await mkdir(join(root, ".ori"));
  await mkdir(join(root, "notes"));
  await mkdir(join(root, "archive"));
  await writeFile(join(root, "notes", "idea.md"), "idea\n");
  await writeFile(join(root, "welcome.md"), "welcome\n");
  const application = createOriApplication({ root });
  const post = async <T>(path: string, body: unknown): Promise<T> => {
    const response = await application.app.request(path, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    });
    const json = await response.json();
    if (response.status !== 200) throw new Error(`${path} ${response.status}: ${JSON.stringify(json)}`);
    return json as T;
  };
  const list = (path: string) => post<{ entries: Entry[] }>("/list", { path }).then((listing) => listing.entries);
  return { root, application, post, list, async dispose() { await application.dispose(); await rm(root, { recursive: true, force: true }); } };
}

test("a link to the root is created, named after the workspace, and resolves to the root", async () => {
  const { root, post, list, dispose } = await workspace();
  try {
    const created = await post<Item>("/symlink/create", { parentPath: "notes", targetPath: "" });
    expect(created).toMatchObject({ path: `notes/${basename(root)}`, entryKind: "symlink", targetPath: "" });
    expect(await readlink(join(root, created.path))).toBe("..");

    const entry = (await list("notes")).find((candidate) => candidate.path === created.path)!;
    expect(entry.targetPath).toBe("");
    expect(entry.target).toMatchObject({ path: "", entryKind: "directory", type: "folder" });

    const rootEntries = (await list(entry.target!.path)).map((candidate) => candidate.path);
    expect(rootEntries).toEqual(expect.arrayContaining(["notes", "archive", "welcome.md"]));
    expect((await list("notes")).map((candidate) => candidate.path)).toContain(created.path);
  } finally {
    await dispose();
  }
});

test("a link to the root can sit in the root itself, and every route names it after the workspace", async () => {
  const { root, post, list, dispose } = await workspace();
  try {
    const inRoot = await post<Item>("/symlink/create", { parentPath: "", targetPath: "" });
    expect(inRoot.path).toBe(basename(root));
    expect(await readlink(join(root, inRoot.path))).toBe(".");
    expect((await list("")).find((entry) => entry.path === inRoot.path)?.target?.path).toBe("");

    const pasted = await post<{ items: Item[] }>("/paste", { parentPath: "archive", items: [{ kind: "entry", path: "", targetPath: "", paste: "link" }] });
    expect(pasted.items[0]).toMatchObject({ path: `archive/${basename(root)}`, targetPath: "" });

    const chosen = await post<Item>("/symlink/create", { parentPath: "archive", targetPath: "", name: "home" });
    expect(chosen).toMatchObject({ path: "archive/home", targetPath: "" });

    const copy = await post("/paste", { parentPath: "archive", items: [{ kind: "entry", path: "", paste: "copy" }] }).catch((error: Error) => error);
    expect(copy).toBeInstanceOf(Error);
  } finally {
    await dispose();
  }
});

test("indexing, search, and queries treat a root link as an entry and never follow it", async () => {
  const { post, dispose } = await workspace();
  try {
    await post("/symlink/create", { parentPath: "notes", targetPath: "", name: "everything" });
    await post("/index/refresh", {});
    const all = await post<{ items: Item[] }>("/query/evaluate", { expression: "" });
    const paths = all.items.map((item) => item.path);
    expect(paths.filter((path) => path.startsWith("notes/everything/"))).toEqual([]);
    expect(paths).not.toContain("");
    expect(paths).toEqual(expect.arrayContaining(["notes", "notes/idea.md", "archive", "welcome.md"]));
    expect(new Set(paths).size).toBe(paths.length);
    const found = (await post<{ items: Item[] }>("/search", { query: "idea" })).items.map((item) => item.path);
    expect(found).toEqual(["notes/idea.md"]);
    const link = (await post<{ items: Item[] }>("/search", { query: "everything" })).items;
    expect(link).toEqual([expect.objectContaining({ path: "notes/everything", entryKind: "symlink", targetPath: "" })]);
  } finally {
    await dispose();
  }
});

test("moving or removing a root link moves or removes only the link, and the root itself stays put", async () => {
  const { root, post, dispose } = await workspace();
  try {
    const link = await post<Item>("/symlink/create", { parentPath: "notes", targetPath: "", name: "home" });
    const moved = await post<{ item: Item } | Item>("/move", { path: link.path, parentPath: "archive" });
    const movedPath = "item" in moved ? moved.item.path : moved.path;
    expect(movedPath).toBe("archive/home");
    expect(await readlink(join(root, "archive", "home"))).toBe("..");
    const removed = await post<{ results: Array<{ path: string }> }>("/remove", { paths: ["archive/home"] });
    expect(removed.results.map((entry) => entry.path)).toEqual(["archive/home"]);
    expect(await lstat(join(root, "notes", "idea.md"))).toBeTruthy();
    const rootRemoval = await post<{ results: unknown[]; failures: unknown[] }>("/remove", { paths: [""] }).catch((error: Error) => error);
    expect(rootRemoval instanceof Error || rootRemoval.results.length === 0).toBe(true);
    const rootMove = await post("/move", { path: "", parentPath: "archive" }).catch((error: Error) => error);
    expect(rootMove).toBeInstanceOf(Error);
  } finally {
    await dispose();
  }
});
