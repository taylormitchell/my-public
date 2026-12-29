import { test, expect } from "bun:test";
import { lstat, mkdtemp, mkdir, readdir, readFile, readlink, rename, rm, symlink, utimes, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createOriApplication } from "./app";
import { headingLinkUri } from "./link";
import { COMMENTS_MANIFEST, convertComments } from "./migrate-comments";
import { convertQueryFolders } from "./migrate-query-folders";
import { convertStandardFiles, STANDARD_FILES_MANIFEST } from "./migrate-standard-files";
import { WorkspaceMigrations } from "./migrations";
import { writeWorkspaceJson } from "./workspace-state";

test("workspace migrations preview, resume, serialize, and guard newer data", async () => {
  const root = await mkdtemp(join(tmpdir(), "ori-migrations-"));
  const app = createOriApplication({ root });
  try {
    await mkdir(join(root, ".ori"), { recursive: true });
    let interrupted = true;
    const migrations = new WorkspaceMigrations(root, [{
      name: "Fixture upgrade", description: "Convert a fixture record",
      async run(root, apply) {
        const file = Bun.file(join(root, "converted.txt"));
        if (await file.exists()) return 0;
        if (apply) {
          await Bun.write(file, "converted");
          if (interrupted) { interrupted = false; throw new Error("interrupted"); }
        }
        return 1;
      },
    }]);
    expect((await migrations.status()).pending[0]?.affected).toBeNull();
    expect((await migrations.run(false)).changed).toBe(1);
    await expect(migrations.run(true)).rejects.toThrow("interrupted");
    expect(await migrations.version()).toBe(0);
    await Promise.all([migrations.run(true), migrations.run(true)]);
    expect(await migrations.version()).toBe(1);
    expect((await migrations.run(true)).changed).toBe(0);
    expect(await readFile(join(root, "converted.txt"), "utf8")).toBe("converted");
    await writeWorkspaceJson(root, ".ori/schema.json", { schemaVersion: 999 });
    const read = await app.app.request("/migrations/status");
    expect(read.status).toBe(200);
    const write = await app.app.request("/todo/create", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ title: "Must not be written" }) });
    expect(write.status).toBe(409);
    expect(await write.text()).toContain("Update Ori");
  } finally {
    await app.dispose();
    await rm(root, { recursive: true, force: true });
  }
});

test("at the schema where todos move out, the server writes files and no old-format todo", async () => {
  const root = await mkdtemp(join(tmpdir(), "ori-todos-moved-"));
  await mkdir(join(root, ".ori"));
  await writeWorkspaceJson(root, ".ori/schema.json", { schemaVersion: 4 });
  const application = createOriApplication({ root });
  const request = (path: string, method: string, body: string, type = "application/json") =>
    application.app.request(path, { method, headers: { "content-type": type, "x-ori-client": "test" }, body });
  const post = (path: string, body: unknown) => request(path, "POST", JSON.stringify(body));
  try {
    const made = await post("/todo/create", { title: "milk" });
    const { path } = await made.json() as { path: string };
    const metadata = `${path}/.ori/meta.json`;
    const stored = await readFile(join(root, metadata), "utf8");
    await writeWorkspaceJson(root, ".ori/schema.json", { schemaVersion: 5 });

    for (const [route, body] of [
      ["/todo/assign", { path, assignee: "https://agent.test/1" }],
      ["/todo/logs/append", { path, body: "more" }],
      ["/todo/block-time", { path, start: "2026-12-29T15:00:00Z", end: "2026-12-29T16:00:00Z" }],
    ] as const) {
      const refused = await post(route, body);
      expect([route, refused.status, await refused.text()]).toEqual([route, 409, expect.stringContaining("Todos have moved to the Todo app")]);
    }
    expect((await post("/fs/write", { path: metadata, content: stored })).ok).toBe(false);
    for (const target of ["a.json", ".ori/views/v/.ori/meta.json", ".ori/views/v.ori.json"]) {
      await mkdir(join(root, ".ori/views/v/.ori"), { recursive: true });
      await request(`/api/files/${target}`, "PUT", '{"type":"todo"}');
    }
    expect((await request("/api/files/a.json", "PATCH", '{"path":".ori.json"}')).ok).toBe(false);
    expect(await Bun.file(join(root, ".ori/views/v/.ori/meta.json")).exists()).toBe(false);
    expect(await readFile(join(root, metadata), "utf8")).toBe(stored);
    expect(await readdir(join(root, path, ".ori"))).toEqual(["meta.json"]);
    expect((await post("/directory/create", { parentPath: "", title: "Plain" })).status).toBe(200);
    expect((await post("/migrations/run", { apply: true })).status).toBe(200);
    expect(await new WorkspaceMigrations(root).version()).toBe(5);
  } finally {
    await application.dispose();
    await rm(root, { recursive: true, force: true });
  }
});

const HEADING = "11111111-1111-4111-8111-111111111111.block";
const TEXT = "22222222-2222-4222-8222-222222222222.block";
const BLANK = "33333333-3333-4333-8333-333333333333.block";
const SAME = "44444444-4444-4444-8444-444444444444.block";
const OWN = "55555555-5555-4555-8555-555555555555.block";

async function legacyWorkspace(): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), "ori-standard-files-"));
  await mkdir(join(root, ".ori"));
  await mkdir(join(root, "notes"));
  await mkdir(join(root, "views/open"), { recursive: true });
  await mkdir(join(root, "ignored"));
  await writeWorkspaceJson(root, ".ori/schema.json", { schemaVersion: 1 });
  await writeWorkspaceJson(root, ".ori/settings.json", { ignore: ["ignored/"], favourites: ["notes/saved.link"] });
  await writeWorkspaceJson(root, ".ori/view-state.json", { version: 1, entries: [{ hostKind: "directory", hostPath: "notes", path: `notes/${HEADING}`, folded: true }] });
  await writeFile(join(root, "notes", HEADING), "# Plan the week\n");
  await writeFile(join(root, "notes", TEXT), "Plan the week\n");
  await writeFile(join(root, "notes", BLANK), "\n");
  await writeFile(join(root, "notes", SAME), "- [ ] Plan the week\n");
  await writeFile(join(root, "notes/readme.md"), `See [[notes/${TEXT}]].\n`);
  await writeFile(join(root, "notes/saved.link"), "https://example.com/\n");
  await writeFile(join(root, "notes/to-plan.link"), `# kept\n${headingLinkUri({ directoryPath: "notes", entryPath: `notes/${HEADING}` })}\n`);
  await writeWorkspaceJson(root, "notes/.ori.json", { custom: "kept", order: [HEADING, BLANK, TEXT, "to-plan.link", "readme.md", SAME, "saved.link"], display: { items: { [SAME]: "file" } } });
  await writeFile(join(root, "views/open", OWN), "Between results\n");
  await writeWorkspaceJson(root, "views/open/.ori.json", { type: "query", title: "Open", query: "type:todo", order: [OWN, `/notes/${TEXT}`, "/todo/one"] });
  await writeFile(join(root, "ignored", OWN), "Fixture\n");
  return root;
}

const metadataOf = async (root: string, directory: string) => JSON.parse(await readFile(join(root, directory, ".ori.json"), "utf8"));

test("the standard files step converts every old file and reruns to nothing", async () => {
  const root = await legacyWorkspace();
  try {
    const migrations = new WorkspaceMigrations(root);
    const preview = await migrations.status(true);
    expect(preview).toMatchObject({ schemaVersion: 1, currentVersion: 4, pending: [{ version: 2, name: "Standard files", affected: 9 }] });
    expect(await readdir(join(root, "notes"))).toContain(HEADING);

    await Promise.all([migrations.run(true), migrations.run(true)]);
    expect(await migrations.version()).toBe(2);
    expect((await readdir(join(root, "notes"))).sort()).toEqual([".ori.json", "plan-the-week-2.md", "plan-the-week-3.md", "plan-the-week.md", "readme.md", "saved.uri", "to-plan.uri", "untitled.md"]);
    expect(await readFile(join(root, "notes/plan-the-week.md"), "utf8")).toBe("# Plan the week\n");
    expect(await readFile(join(root, "notes/untitled.md"), "utf8")).toBe("\n");
    expect(await metadataOf(root, "notes")).toEqual({
      custom: "kept",
      order: ["plan-the-week.md", "untitled.md", "plan-the-week-2.md", "to-plan.uri", "readme.md", "plan-the-week-3.md", "saved.uri"],
      display: { items: { "plan-the-week.md": "content", "untitled.md": "content", "plan-the-week-2.md": "content" } },
    });
    expect((await metadataOf(root, "views/open")).order).toEqual(["between-results.md", "/notes/plan-the-week-2.md", "/todo/one"]);
    expect(await readFile(join(root, "notes/readme.md"), "utf8")).toBe("See [[notes/plan-the-week-2.md]].\n");
    expect(await readFile(join(root, "notes/to-plan.uri"), "utf8")).toBe(`# kept\n${headingLinkUri({ directoryPath: "notes", entryPath: "notes/plan-the-week.md" })}\n`);
    expect(JSON.parse(await readFile(join(root, ".ori/view-state.json"), "utf8")).entries[0].path).toBe("notes/plan-the-week.md");
    expect(JSON.parse(await readFile(join(root, ".ori/settings.json"), "utf8")).favourites).toEqual(["notes/saved.uri"]);
    expect(await readdir(join(root, "ignored"))).toEqual([OWN]);
    expect(await convertStandardFiles(root, true)).toBe(0);
    expect(await convertStandardFiles(root, false)).toBe(0);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("an interrupted conversion finishes on rerun", async () => {
  const root = await legacyWorkspace();
  try {
    const before = await convertStandardFiles(root, false);
    expect(before).toBe(9);
    await writeWorkspaceJson(root, STANDARD_FILES_MANIFEST, { renames: { [`notes/${HEADING}`]: "notes/plan-the-week.md" } });
    await rename(join(root, "notes", HEADING), join(root, "notes/plan-the-week.md"));
    await convertStandardFiles(root, true);
    expect((await metadataOf(root, "notes")).order.slice(0, 3)).toEqual(["plan-the-week.md", "untitled.md", "plan-the-week-2.md"]);
    expect((await metadataOf(root, "notes")).display.items["plan-the-week.md"]).toBe("content");
    expect(await convertStandardFiles(root, true)).toBe(0);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("new text is Markdown in content mode, new links are .uri files, and old files are plain files", async () => {
  const root = await mkdtemp(join(tmpdir(), "ori-standard-writes-"));
  await mkdir(join(root, ".ori"));
  await mkdir(join(root, "notes"));
  await writeWorkspaceJson(root, ".ori/schema.json", { schemaVersion: 2 });
  const application = createOriApplication({ root });
  const request = (path: string, body: unknown) => application.app.request(path, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
  const post = async (path: string, body: unknown) => {
    const response = await request(path, body);
    expect(response.status).toBe(200);
    return response.json() as Promise<any>;
  };
  const entries = async () => (await post("/list", { path: "notes" })).entries as Array<{ name: string; type: string; rawText: string | null }>;
  try {
    await post("/file/create-many", { parentPath: "notes", texts: ["# Plan", "Call the bank today please now okay then", "Call the bank today please now okay then too", "日本語のメモ", "", ""], position: "end" });
    await post("/file/create", { parentPath: "notes", name: "Notes.md", body: "# One\n\nTwo\n", position: "end" });
    await post("/file/create-many", { parentPath: "notes", texts: ["notes"], position: "end" });
    const created = await entries();
    expect(created.map((entry) => entry.name)).toEqual(["plan.md", "call-the-bank-today-please-now.md", "call-the-bank-today-please-now-2.md", "日本語のメモ.md", "untitled.md", "untitled-2.md", "Notes.md", "notes-2.md"]);
    expect(created.map((entry) => entry.rawText)).toEqual(["# Plan", "Call the bank today please now okay then", "Call the bank today please now okay then too", "日本語のメモ", "", "", null, "notes"]);
    expect(created.every((entry) => entry.type === "md")).toBe(true);
    expect((await metadataOf(root, "notes")).display.items["Notes.md"]).toBeUndefined();
    expect((await metadataOf(root, "notes")).display.items["plan.md"]).toBe("content");
    expect(await readFile(join(root, "notes/untitled.md"), "utf8")).toBe("\n");

    await writeFile(join(root, "notes", TEXT), "Restored from trash\n");
    await writeFile(join(root, "notes/restored.link"), "https://example.com/\n");
    const leftovers = (await post("/list", { path: "notes" })).entries as Array<{ name: string; type: string; rawText: string | null; link: unknown }>;
    expect(leftovers.filter((entry) => !entry.name.endsWith(".md")).map(({ name, type, rawText, link }) => ({ name, type, rawText, link }))).toEqual([
      { name: TEXT, type: "block", rawText: null, link: null },
      { name: "restored.link", type: "file", rawText: null, link: null },
    ]);

    await post("/link/clip", { parentPath: "notes", url: "https://example.com/", title: "A page" });
    expect(await readFile(join(root, "notes/A page.uri"), "utf8")).toBe("https://example.com/\n");
    expect((await post("/get", { path: "notes/A page.uri" })).type).toBe("link");
    await post("/paste", { parentPath: "notes", items: [{ kind: "heading-link", directoryPath: "notes", entryPath: "notes/plan.md", text: "Plan" }, { kind: "text", text: "Pasted line" }], position: "end" });
    expect((await post("/get", { path: "notes/plan.uri" })).link.target).toEqual({ kind: "ori-heading", directoryPath: "notes", entryPath: "notes/plan.md" });
    expect((await metadataOf(root, "notes")).display.items["pasted-line.md"]).toBe("content");

    await post("/display/set", { paths: ["notes/plan.md"], display: "file" });
    expect((await entries()).find((entry) => entry.name === "plan.md")?.rawText).toBeNull();
    await post("/display/set", { paths: ["notes/plan.md"], display: "content" });
    expect((await entries()).find((entry) => entry.name === "plan.md")?.rawText).toBe("# Plan");

    const shifted = await post("/fs/read", { path: "notes/pasted-line.md" });
    expect((await post("/file/shift-many", { entries: [{ path: "notes/pasted-line.md", expectedHash: shifted.contentHash }], direction: "indent" })).changedPaths).toEqual(["notes/pasted-line.md"]);
    expect(await readFile(join(root, "notes/pasted-line.md"), "utf8")).toBe("- Pasted line\n");
    await post("/rename", { path: "notes/pasted-line.md", title: "kept.md", field: "name" });
    expect((await metadataOf(root, "notes")).display.items["kept.md"]).toBe("content");

    await post("/document/patch", { path: "notes", changes: [{ oldText: "# Plan", newText: "# Plan\nFrom a document" }] });
    expect(await readFile(join(root, "notes/from-a-document.md"), "utf8")).toBe("From a document\n");
    expect((await metadataOf(root, "notes")).display.items["from-a-document.md"]).toBe("content");
  } finally {
    await application.dispose();
    await rm(root, { recursive: true, force: true });
  }
});

test("a directory with no metadata keeps its old text shown as content", async () => {
  const root = await mkdtemp(join(tmpdir(), "ori-standard-bare-"));
  try {
    await mkdir(join(root, "bare"));
    await writeFile(join(root, "bare", HEADING), "# Plan the week\n");
    await writeFile(join(root, "bare", TEXT), "Plan the week\n");
    expect(await convertStandardFiles(root, true)).toBe(3);
    expect(await metadataOf(root, "bare")).toEqual({ display: { items: { "plan-the-week.md": "content", "plan-the-week-2.md": "content" } } });
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

const FIRST = "2026-11-01T10-00-00-000Z-aaaaaaaa.md";
const SECOND = "2026-11-02T10-00-00-000Z-bbbbbbbb.md";
const BARE = "2026-07-08T13-11-41Z.md";
const COMMENT_TEXT: Record<string, string> = {
  [FIRST]: "---\ncreatedAt: 2026-11-01T10:00:00.000Z\nsummary: First\nauthor: opencode://session/ses_one\n---\n\nSee [sibling](../../sibling.md).\n",
  [SECOND]: "---\ncreatedAt: 2026-11-02T10:00:00.000Z\nfuture: kept\n---\n\nLater\n",
  [BARE]: "No frontmatter at all\r\n",
};

async function commentsWorkspace(): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), "ori-comments-"));
  const writeLogs = async (directory: string, names: string[]) => {
    await mkdir(join(root, directory, "log"), { recursive: true });
    for (const name of names) await writeFile(join(root, directory, "log", name), COMMENT_TEXT[name]!);
  };
  await mkdir(join(root, ".ori"));
  await writeWorkspaceJson(root, ".ori/schema.json", { schemaVersion: 2 });
  await writeFile(join(root, ".ori.json"), JSON.stringify({ order: ["todo-a", "log"] }, null, 2) + "\n");
  await writeFile(join(root, "sibling.md"), "# Sibling\n");
  await writeLogs("", [BARE]);
  await writeLogs("todo-a", [FIRST, SECOND, BARE]);
  await writeWorkspaceJson(root, "todo-a/.ori.json", { type: "todo", id: "a", custom: "kept", order: ["notes.md", "log", "/todo-a/log/" + FIRST] });
  await writeLogs("todo-b", [FIRST]);
  await writeWorkspaceJson(root, "todo-b/.ori.json", { type: "todo", id: "b", order: ["log"] });
  await writeWorkspaceJson(root, "todo-b/log/.ori.json", { order: [SECOND, FIRST], display: { items: { [FIRST]: "file" } } });
  await writeLogs("todo-c", [SECOND]);
  await writeLogs("todo-d", [FIRST]);
  await writeWorkspaceJson(root, "todo-d/.ori.json", { type: "todo", id: "d", order: ["log"] });
  await writeWorkspaceJson(root, "todo-d/log/.ori.json", { title: "A real folder", order: [FIRST] });
  await mkdir(join(root, "repo/.git"), { recursive: true });
  await writeWorkspaceJson(root, "repo/.ori.json", { type: "todo", id: "nested" });
  await writeLogs("repo", [FIRST]);
  await writeLogs("ignored", [FIRST]);
  await writeWorkspaceJson(root, ".ori/settings.json", { ignore: ["ignored/"], favourites: [`todo-a/log/${FIRST}`, "sibling.md"] });
  await writeWorkspaceJson(root, ".ori/view-state.json", { version: 1, entries: [{ hostKind: "directory", hostPath: "todo-a", path: `todo-a/log/${SECOND}`, folded: true }] });
  await mkdir(join(root, "refs"));
  await writeFile(join(root, "refs/pointer.uri"), `# comment\n${headingLinkUri({ directoryPath: "todo-a/log", entryPath: `todo-a/log/${FIRST}` })}\n`);
  await writeFile(join(root, "refs/notes.md"), `A [link](../todo-a/log/${FIRST}) and [[todo-a/log/${SECOND}]], not [other](../sibling.md).\n`);
  await symlink(`../todo-a/log/${FIRST}`, join(root, "refs/linked.md"));
  await symlink("../sibling.md", join(root, "refs/sibling-link.md"));
  return root;
}

const read = (root: string, path: string) => readFile(join(root, path), "utf8");
const listed = async (root: string, path: string) => (await readdir(join(root, path))).sort();

test("the comments step moves metadata and comments byte for byte and rewrites references", async () => {
  const root = await commentsWorkspace();
  try {
    const preview = await convertComments(root, false);
    expect(preview).toEqual({
      metadataFiles: 4,
      commentFiles: 7,
      logFoldersRemoved: 4,
      logFoldersKept: ["todo-d/log"],
      referencesRewritten: 10,
      settingsWritten: false,
    });
    expect(await lstat(join(root, ".ori/migrations")).catch(() => null)).toBeNull();
    expect(await listed(root, "todo-a/log")).toEqual([BARE, FIRST, SECOND]);

    expect(await convertComments(root, true)).toEqual(preview);

    expect(await listed(root, "todo-a")).toEqual([".ori"]);
    expect(await listed(root, "todo-a/.ori")).toEqual(["comments", "meta.json"]);
    expect(await listed(root, "todo-a/.ori/comments")).toEqual([BARE, FIRST, SECOND]);
    expect(await read(root, `todo-a/.ori/comments/${SECOND}`)).toBe(COMMENT_TEXT[SECOND]!);
    expect(await read(root, `todo-a/.ori/comments/${BARE}`)).toBe(COMMENT_TEXT[BARE]!);
    expect(await read(root, `.ori/comments/${BARE}`)).toBe(COMMENT_TEXT[BARE]!);
    expect(await read(root, `todo-a/.ori/comments/${FIRST}`)).toBe(COMMENT_TEXT[FIRST]!.replace("](../../sibling.md)", "](../../../sibling.md)"));
    expect(await read(root, `todo-c/.ori/comments/${SECOND}`)).toBe(COMMENT_TEXT[SECOND]!);
    expect(await listed(root, "todo-c")).toEqual([".ori"]);

    expect(JSON.parse(await read(root, "todo-a/.ori/meta.json"))).toEqual({ type: "todo", id: "a", custom: "kept", order: ["notes.md", `/todo-a/.ori/comments/${FIRST}`] });
    expect(await read(root, "todo-b/.ori/meta.json")).toBe('{\n  "type": "todo",\n  "id": "b",\n  "order": []\n}\n');
    expect(JSON.parse(await read(root, ".ori/meta.json"))).toEqual({ order: ["todo-a"] });
    expect(await listed(root, "todo-b")).toEqual([".ori"]);
    expect(await listed(root, "")).not.toContain("log");

    expect(await listed(root, "todo-d")).toEqual([".ori", "log"]);
    expect(await listed(root, "todo-d/log")).toEqual([".ori.json"]);
    expect(JSON.parse(await read(root, "todo-d/.ori/meta.json")).order).toEqual(["log"]);

    expect(await listed(root, "repo")).toEqual([".git", ".ori.json", "log"]);
    expect(await listed(root, "ignored")).toEqual(["log"]);
    expect(await listed(root, "ignored/log")).toEqual([FIRST]);

    expect(await read(root, "refs/pointer.uri")).toBe(`# comment\n${headingLinkUri({ directoryPath: "todo-a", entryPath: `todo-a/.ori/comments/${FIRST}` })}\n`);
    expect(await read(root, "refs/notes.md")).toBe(`A [link](../todo-a/.ori/comments/${FIRST}) and [[todo-a/.ori/comments/${SECOND}]], not [other](../sibling.md).\n`);
    expect(await readlink(join(root, "refs/linked.md"))).toBe(`../todo-a/.ori/comments/${FIRST}`);
    expect(await readlink(join(root, "refs/sibling-link.md"))).toBe("../sibling.md");
    expect(JSON.parse(await read(root, ".ori/view-state.json")).entries[0].path).toBe(`todo-a/.ori/comments/${SECOND}`);
    expect(JSON.parse(await read(root, ".ori/settings.json")).favourites).toEqual([`todo-a/.ori/comments/${FIRST}`, "sibling.md"]);

    expect((await convertComments(root, true)).commentFiles).toBe(0);
    expect(await convertComments(root, false)).toEqual({ metadataFiles: 0, commentFiles: 0, logFoldersRemoved: 0, logFoldersKept: ["todo-d/log"], referencesRewritten: 0, settingsWritten: false });
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("the comments step writes the root marker when settings are missing", async () => {
  const root = await mkdtemp(join(tmpdir(), "ori-comments-marker-"));
  try {
    await mkdir(join(root, "a/log"), { recursive: true });
    await writeFile(join(root, "a/log", FIRST), COMMENT_TEXT[FIRST]!);
    await writeFile(join(root, "a/log/plan.md"), "---\ncreatedAt: 2026-08-09T18:20:31Z\n---\n\nA document\n");
    await writeFile(join(root, "a/log/draft.md"), "No time anywhere\n");
    await utimes(join(root, "a/log/draft.md"), new Date("2026-07-01T12:00:00Z"), new Date("2026-07-01T12:00:00Z"));
    expect((await convertComments(root, false)).settingsWritten).toBe(true);
    await convertComments(root, true);
    expect(await listed(root, "a/.ori/comments")).toEqual(["2026-07-01T12-00-00-000Z-draft.md", "2026-08-09T18-20-31-000Z-plan.md", FIRST]);
    expect(await read(root, "a/.ori/comments/2026-07-01T12-00-00-000Z-draft.md")).toBe("No time anywhere\n");
    expect(await read(root, ".ori/settings.json")).toBe("{}\n");
    expect(await read(root, `a/.ori/comments/${FIRST}`)).toBe(COMMENT_TEXT[FIRST]!.replace("](../../sibling.md)", "](../../../sibling.md)"));
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("an interrupted comments conversion finishes on rerun", async () => {
  const root = await commentsWorkspace();
  try {
    await mkdir(join(root, "todo-c/.ori/comments"), { recursive: true });
    await writeFile(join(root, `todo-c/.ori/comments/${SECOND}`), "Different comment\n");
    await expect(convertComments(root, true)).rejects.toThrow("already exists with different content");
    const manifest = JSON.parse(await read(root, COMMENTS_MANIFEST));
    expect(Object.keys(manifest.comments)).toHaveLength(7);
    expect(manifest.logDirectories).toContain("todo-a");
    const stranded = (await listed(root, "todo-a")).includes("log") || (await listed(root, "")).includes("log");
    expect(stranded).toBe(true);

    await rm(join(root, `todo-c/.ori/comments/${SECOND}`));
    await convertComments(root, true);
    expect(await listed(root, "todo-a/.ori/comments")).toEqual([BARE, FIRST, SECOND]);
    expect(await read(root, `todo-c/.ori/comments/${SECOND}`)).toBe(COMMENT_TEXT[SECOND]!);
    expect(await listed(root, "todo-c")).toEqual([".ori"]);
    expect(await readlink(join(root, "refs/linked.md"))).toBe(`../todo-a/.ori/comments/${FIRST}`);
    expect((await convertComments(root, false)).referencesRewritten).toBe(0);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("a rerun repairs a conversion that stopped after the files moved", async () => {
  const root = await commentsWorkspace();
  try {
    await convertComments(root, true);
    await writeFile(join(root, "refs/pointer.uri"), `${headingLinkUri({ directoryPath: "todo-a/log", entryPath: `todo-a/log/${FIRST}` })}\n`);
    await symlink(`../todo-a/log/${SECOND}`, join(root, "refs/stale-link.md"));
    await writeWorkspaceJson(root, "todo-a/.ori/meta.json", { type: "todo", id: "a", custom: "kept", order: ["notes.md", "log"] });
    expect((await convertComments(root, false)).referencesRewritten).toBe(2);
    await convertComments(root, true);
    expect(await read(root, "refs/pointer.uri")).toBe(`${headingLinkUri({ directoryPath: "todo-a", entryPath: `todo-a/.ori/comments/${FIRST}` })}\n`);
    expect(await readlink(join(root, "refs/stale-link.md"))).toBe(`../todo-a/.ori/comments/${SECOND}`);
    expect(JSON.parse(await read(root, "todo-a/.ori/meta.json")).order).toEqual(["notes.md"]);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("the comments step is held: not pending, counted in the version, and run only on request", async () => {
  const root = await commentsWorkspace();
  const application = createOriApplication({ root });
  try {
    const migrations = new WorkspaceMigrations(root);
    expect(await migrations.status()).toEqual({ schemaVersion: 2, currentVersion: 4, pending: [] });
    expect((await migrations.run(true)).changed).toBe(0);
    expect(await migrations.version()).toBe(2);
    expect(await listed(root, "todo-a")).toContain("log");

    const held = await migrations.status(true, true);
    expect(held.pending).toMatchObject([{ version: 3, name: "Comments", affected: 21 }, { version: 4, name: "Query folders", affected: 0 }]);
    const route = await application.app.request("/migrations/preview", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ includeHeld: true }) });
    expect((await route.json() as typeof held).pending[0]?.name).toBe("Comments");
    const unheld = await application.app.request("/migrations/preview", { method: "POST", headers: { "content-type": "application/json" }, body: "{}" });
    expect((await unheld.json() as typeof held).pending).toEqual([]);
    expect(await migrations.version()).toBe(2);

    await Promise.all([migrations.run(true, true), migrations.run(true, true)]);
    expect(await migrations.version()).toBe(4);
    expect(await migrations.status()).toEqual({ schemaVersion: 4, currentVersion: 4, pending: [] });
    expect(await listed(root, "todo-a/.ori/comments")).toEqual([BARE, FIRST, SECOND]);
    expect((await migrations.run(true, true)).changed).toBe(0);

    await writeWorkspaceJson(root, ".ori/schema.json", { schemaVersion: 5 });
    const write = await application.app.request("/todo/create", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ title: "Must not be written" }) });
    expect(write.status).toBe(409);
  } finally {
    await application.dispose();
    await rm(root, { recursive: true, force: true });
  }
});

test("after the comments step the server reads the workspace as it did before", async () => {
  const root = await commentsWorkspace();
  const LATEST = "2099-01-01T00-00-00-000Z-cccccccc.md";
  await writeFile(join(root, "todo-a/log", LATEST), "---\ncreatedAt: 2099-01-01T00:00:00.000Z\nsummary: Latest\ntag: decision\nabout: notes.md\n---\n");
  await writeFile(join(root, "todo-a/notes.md"), "Notes\n");
  const application = createOriApplication({ root });
  const post = async (path: string, body: unknown) => {
    const response = await application.app.request(path, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
    expect(response.status).toBe(200);
    return response.json() as Promise<any>;
  };
  // A comment's path and its relative links are all that may change.
  const moved = (path: string) => path.replace(/(^|\/)log\//, "$1.ori/comments/");
  const observe = async (after: boolean) => {
    const same = (path: string) => after ? path : moved(path);
    const listing = async (path: string) => {
      const result = await post("/list", { path });
      return result.entries.filter((entry: any) => !result.hiddenPaths.includes(entry.path)).map((entry: any) => [entry.path, entry.type, entry.title]);
    };
    const comments = async (path: string) => (await post("/comments/list", { path, limit: 3 })).entries.map((comment: any) => ({
      ...comment,
      path: same(comment.path),
      body: comment.body.replace("](../../../sibling.md)", "](../../sibling.md)"),
    }));
    const query = async (expression: string) => (await post("/query/evaluate", { expression })).items.map((item: any) => same(item.path)).sort();
    const todo = await post("/get", { path: "todo-a" });
    return {
      listings: [await listing(""), await listing("todo-a"), await listing("todo-d")],
      comments: [await comments(""), await comments("todo-a"), await comments("todo-b"), await comments("todo-d")],
      totals: (await post("/comments/list", { path: "todo-a", limit: 1 })).total,
      queries: [await query("type:comment"), await query("type:comment tag:decision path:todo-a about:notes.md"), await query("type:todo")],
      activity: { activityAt: todo.activityAt, latestComment: todo.latestComment },
    };
  };
  try {
    const before = await observe(false);
    expect(before.comments[1]).toHaveLength(3);
    expect(before.queries[1]).toEqual([`todo-a/.ori/comments/${LATEST}`]);
    expect(before.activity).toEqual({ activityAt: "2099-01-01T00:00:00.000Z", latestComment: { createdAt: "2099-01-01T00:00:00.000Z", summary: "Latest", title: "Latest", author: null } });

    expect((await post("/migrations/run", { apply: true, includeHeld: true })).status).toMatchObject({ schemaVersion: 4, pending: [] });
    expect(await listed(root, "todo-a/.ori/comments")).toEqual([BARE, FIRST, SECOND, LATEST]);
    expect(await observe(true)).toEqual(before);
  } finally {
    await application.dispose();
    await rm(root, { recursive: true, force: true });
  }
});

const LEGACY_QUERY = { type: "query", id: "q-upcoming", title: "Upcoming", description: "", query: "type:todo", sort: "due", group: "status", order: ["note.md", "/todo-a"], custom: "kept" };

async function queryFoldersWorkspace(): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), "ori-query-folders-"));
  await mkdir(join(root, ".ori"));
  await writeWorkspaceJson(root, ".ori/schema.json", { schemaVersion: 3 });
  await writeWorkspaceJson(root, ".ori/settings.json", { ignore: ["ignored/"] });
  await writeWorkspaceJson(root, "todo-a/.ori.json", { type: "todo", id: "a", title: "A", status: "ready", due: "2026-01-01" });
  await mkdir(join(root, "views/upcoming"), { recursive: true });
  await writeFile(join(root, "views/upcoming/note.md"), "Between results\n");
  await writeWorkspaceJson(root, "views/upcoming/.ori.json", LEGACY_QUERY);
  await writeWorkspaceJson(root, "views/due-today/.ori.json", { type: "query", id: "q-today", title: "today", description: "Todos due", query: "type:todo" });
  await writeWorkspaceJson(root, "views/active/.ori.json", { type: "query", id: "q-active", title: "active", description: "  ", query: "" });
  await writeWorkspaceJson(root, "views/new/.ori/meta.json", { type: "query", id: "q-new", title: "New", query: "type:md" });
  await writeWorkspaceJson(root, ".ori/views/mine/.ori.json", { type: "query", id: "q-mine", title: "Mine", query: "type:todo" });
  await writeWorkspaceJson(root, "todo-trip/.ori.json", { type: "todo", id: "trip", title: "Trip", query: "type:todo", description: "" });
  await writeWorkspaceJson(root, "plain/.ori.json", { query: "type:md", title: "Kept title", order: [] });
  await mkdir(join(root, "repo/.git"), { recursive: true });
  await writeWorkspaceJson(root, "repo/q/.ori.json", LEGACY_QUERY);
  await writeWorkspaceJson(root, "ignored/q/.ori.json", LEGACY_QUERY);
  await writeWorkspaceJson(root, ".ori/trash/q/.ori.json", LEGACY_QUERY);
  await mkdir(join(root, "elsewhere"));
  await writeWorkspaceJson(root, "elsewhere/.ori.json", LEGACY_QUERY);
  await symlink("../elsewhere", join(root, "views/linked"));
  return root;
}

const unchanged = ["todo-trip/.ori.json", "plain/.ori.json", "repo/q/.ori.json", "ignored/q/.ori.json", ".ori/trash/q/.ori.json"];

test("the query folders step previews each label that changes and leaves content alone", async () => {
  const root = await queryFoldersWorkspace();
  const log = console.log;
  const logged: string[] = [];
  console.log = (message: string) => { logged.push(message); };
  try {
    const before = await Promise.all(["views/upcoming/.ori.json", ...unchanged].map((path) => read(root, path)));
    const migrations = new WorkspaceMigrations(root);
    expect(await migrations.status()).toEqual({ schemaVersion: 3, currentVersion: 4, pending: [{ version: 4, name: "Query folders", description: expect.any(String), affected: null }] });
    expect((await migrations.status(true)).pending[0]?.affected).toBe(6);
    logged.length = 0;
    expect((await migrations.run(false)).changed).toBe(6);
    expect(logged.filter((line) => line.startsWith("Query folder")).sort()).toEqual([
      'Query folder .ori/views/mine: label "Mine" becomes "mine"',
      'Query folder elsewhere: label "Upcoming" becomes "elsewhere"',
      'Query folder views/due-today: label "today" becomes "due-today"',
      'Query folder views/new: label "New" becomes "new"',
      'Query folder views/upcoming: label "Upcoming" becomes "upcoming"',
    ]);
    expect(await Promise.all(["views/upcoming/.ori.json", ...unchanged].map((path) => read(root, path)))).toEqual(before);
    expect(await migrations.version()).toBe(3);
  } finally {
    console.log = log;
    await rm(root, { recursive: true, force: true });
  }
});

test("the query folders step drops type, id, title, and an empty description, and nothing else", async () => {
  const root = await queryFoldersWorkspace();
  try {
    const before = await Promise.all(unchanged.map((path) => read(root, path)));
    const migrations = new WorkspaceMigrations(root);
    expect((await migrations.run(true)).changed).toBe(6);
    expect(await migrations.version()).toBe(4);
    expect(await migrations.status()).toEqual({ schemaVersion: 4, currentVersion: 4, pending: [] });

    expect(await read(root, "views/upcoming/.ori.json")).toBe(`${JSON.stringify({ query: "type:todo", sort: "due", group: "status", order: ["note.md", "/todo-a"], custom: "kept" }, null, 2)}\n`);
    expect(JSON.parse(await read(root, "views/due-today/.ori.json"))).toEqual({ description: "Todos due", query: "type:todo" });
    expect(JSON.parse(await read(root, "views/active/.ori.json"))).toEqual({ query: "" });
    expect(JSON.parse(await read(root, "views/new/.ori/meta.json"))).toEqual({ query: "type:md" });
    expect(JSON.parse(await read(root, ".ori/views/mine/.ori.json"))).toEqual({ query: "type:todo" });
    expect(await Promise.all(unchanged.map((path) => read(root, path)))).toEqual(before);
    expect(JSON.parse(await read(root, "elsewhere/.ori.json"))).toEqual({ query: "type:todo", sort: "due", group: "status", order: ["note.md", "/todo-a"], custom: "kept" });
    expect(await listed(root, "views/upcoming")).toEqual([".ori.json", "note.md"]);

    const after = await Promise.all(["views/upcoming/.ori.json", "views/new/.ori/meta.json"].map((path) => read(root, path)));
    expect(await convertQueryFolders(root, true)).toBe(0);
    expect(await convertQueryFolders(root, false)).toBe(0);
    expect((await migrations.run(true)).changed).toBe(0);
    expect(await Promise.all(["views/upcoming/.ori.json", "views/new/.ori/meta.json"].map((path) => read(root, path)))).toEqual(after);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("an interrupted query folders conversion finishes on rerun", async () => {
  const root = await queryFoldersWorkspace();
  try {
    await writeWorkspaceJson(root, "views/upcoming/.ori.json", { query: "type:todo", sort: "due", group: "status", order: ["note.md", "/todo-a"], custom: "kept" });
    await mkdir(join(root, "views/broken"));
    await writeFile(join(root, "views/broken/.ori.json"), "{ not json");
    const migrations = new WorkspaceMigrations(root);
    await expect(migrations.run(true)).rejects.toThrow("Invalid directory metadata: views/broken/.ori.json");
    expect(await migrations.version()).toBe(3);
    expect(JSON.parse(await read(root, "views/due-today/.ori.json")).type).toBe("query");

    await writeWorkspaceJson(root, "views/broken/.ori.json", { type: "query", title: "Broken", query: "" });
    await writeWorkspaceJson(root, "views/due-today/.ori.json", { description: "Todos due", query: "type:todo" });
    expect((await migrations.run(true)).changed).toBe(5);
    expect(await migrations.version()).toBe(4);
    expect(JSON.parse(await read(root, "views/broken/.ori.json"))).toEqual({ query: "" });
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("after the query folders step a query folder lists the same results, order, sort, and group", async () => {
  const root = await queryFoldersWorkspace();
  const application = createOriApplication({ root });
  const post = async (path: string, body: unknown) => {
    const response = await application.app.request(path, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
    expect(response.status).toBe(200);
    return response.json() as Promise<any>;
  };
  const observe = async (path: string) => {
    const result = await post("/query/get", { path });
    return { expression: result.expression, sort: result.sort, group: result.group, children: result.children.map((entry: any) => entry.path), items: result.items.map((item: any) => item.path), order: result.display };
  };
  try {
    const before = [await observe("views/upcoming"), await observe("views/due-today"), await observe("todo-trip")];
    expect(before[0]).toMatchObject({ expression: "type:todo", sort: "due", group: "status", children: ["views/upcoming/note.md"] });
    expect(before[0]?.items).toContain("todo-a");
    expect(await post("/get", { path: "views/upcoming" })).toMatchObject({ title: null, type: "folder" });
    await post("/migrations/run", { apply: true });
    expect([await observe("views/upcoming"), await observe("views/due-today"), await observe("todo-trip")]).toEqual(before);
    expect(await post("/get", { path: "views/upcoming" })).toMatchObject({ title: null, type: "folder" });
    expect(await post("/get", { path: "todo-trip" })).toMatchObject({ title: "Trip", type: "todo" });
  } finally {
    await application.dispose();
    await rm(root, { recursive: true, force: true });
  }
});
