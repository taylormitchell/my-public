import { describe, expect, test } from "bun:test";
import {
  lstat,
  mkdir,
  readdir,
  readFile,
  readlink,
  rename,
  rm,
  symlink,
  writeFile,
} from "node:fs/promises";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createOriApplication, createOriDependencies } from "./app";
import { OriDirectorySchema, OriHistoryLatestSchema, OriHistoryResultSchema, OriQueryResultSchema, OriTodoSchema } from "./contracts";
import { ORI_CLIENT_HEADER } from "../shared/changes";
import { parseDirectoryMetadata } from "./directory-metadata";
import { renderedEntryText } from "../shared/directory";

describe("mutations: create", () => {
  test("runs nested move-and-leave-link mutations under one direct service lock", async () => {
    const root = await mkdtemp(join(tmpdir(), "ori-move-leave-link-lock-"));
    const worker = createOriDependencies({ root });
    try {
      await writeFile(join(root, "source.txt"), "source");
      await mkdir(join(root, "archive"));
      const result = await worker.mutations.moveAndLeaveLinks({ paths: ["source.txt"], parentPath: "archive" });
      expect(result.results[0]?.item.path).toBe("archive/source.txt");
      expect((await worker.repository.getItem("source.txt"))?.targetPath).toBe("archive/source.txt");
    } finally {
      await worker.dispose?.();
      await rm(root, { recursive: true, force: true });
    }
  });

  test("uses JSON metadata as the only directory type source", async () => {
    const root = await mkdtemp(join(tmpdir(), "ori-todo-markers-"));
    const worker = createOriDependencies({ root });

    try {
      await mkdir(join(root, "legacy"));
      await writeFile(
        join(root, "legacy", "TODO.md"),
        "---\ntitle: Legacy\nstatus: ready\n---\nlegacy body\n",
      );
      await mkdir(join(root, "canonical"));
      await writeFile(
        join(root, "canonical", "index.md"),
        "---\ntype: todo\ntitle: Canonical\nstatus: ready\n---\ncanonical body\n",
      );
      await mkdir(join(root, "ordinary"));
      await writeFile(join(root, "ordinary", "index.md"), "---\ntype: note\n---\n");
      await mkdir(join(root, "both"));
      await writeFile(
        join(root, "both", "index.md"),
        "---\ntype: todo\ntitle: Index\nstatus: ready\n---\n",
      );
      await writeFile(
        join(root, "both", "TODO.md"),
        "---\ntitle: Legacy\nstatus: ready\n---\n",
      );

      expect((await worker.repository.getItem("legacy"))?.type).toBe("folder");
      expect((await worker.repository.getItem("canonical"))?.type).toBe("folder");
      expect((await worker.repository.getItem("ordinary"))?.type).toBe("folder");
      expect((await worker.repository.getItem("both"))?.type).toBe("folder");
      expect((await worker.repository.getItem("ordinary/index.md"))?.type).toBe("note");
    } finally {
      await worker.dispose?.();
      await rm(root, { recursive: true, force: true });
    }
  });

  test("creates JSON-backed todo directories", async () => {
    const root = await mkdtemp(join(tmpdir(), "ori-todo-create-marker-"));
    const worker = createOriDependencies({ root });
    try {
      await worker.mutations.create({ parentPath: "", title: "Todo", type: "todo" });
      const source = await readFile(join(root, "todo", ".ori.json"), "utf8");
      expect(source).toContain('"type": "todo"');
      expect(source).toContain('"title": "Todo"');
      await expect(lstat(join(root, "todo", "index.md"))).rejects.toThrow();
      await expect(lstat(join(root, "todo", "TODO.md"))).rejects.toThrow();
    } finally {
      await worker.dispose?.();
      await rm(root, { recursive: true, force: true });
    }
  });

  test("recognizes JSON typed directories without requiring identity fields", async () => {
    const root = await mkdtemp(join(tmpdir(), "ori-typed-directory-fields-"));
    const worker = createOriDependencies({ root });
    try {
      await mkdir(join(root, "todo"));
      await writeFile(join(root, "todo", ".ori.json"), '{"type":"todo"}\n');
      await mkdir(join(root, "query"));
      await writeFile(join(root, "query", ".ori.json"), '{"type":"query"}\n');

      expect((await worker.repository.getItem("todo"))?.type).toBe("todo");
      expect(await worker.repository.getItem("query")).toMatchObject({ type: "folder", frontmatter: { query: "" } });
    } finally {
      await worker.dispose?.();
      await rm(root, { recursive: true, force: true });
    }
  });




  test("claims distinct paths across independent services", async () => {
    const root = await mkdtemp(join(tmpdir(), "ori-create-race-"));
    const workers = [
      createOriDependencies({ root }),
      createOriDependencies({ root }),
    ];

    try {
      const generic = await Promise.all([
        workers[0].mutations.create({
          parentPath: "",
          title: "shared.txt",
          type: "file",
          body: "generic-left",
        }),
        workers[1].mutations.create({
          parentPath: "",
          title: "shared.txt",
          type: "file",
          body: "generic-right",
        }),
      ]);
      expect(new Set(generic.map((item) => item.path))).toEqual(
        new Set(["shared.txt", "shared-2.txt"]),
      );
      expect(
        new Set(
          await Promise.all(
            generic.map((item) => readFile(join(root, item.path), "utf8")),
          ),
        ),
      ).toEqual(new Set(["generic-left", "generic-right"]));

      const markdown = await Promise.all([
        workers[0].mutations.create({
          parentPath: "",
          title: "Shared Notes",
          type: "md",
          body: "markdown-left",
        }),
        workers[1].mutations.create({
          parentPath: "",
          title: "Shared Notes",
          type: "md",
          body: "markdown-right",
        }),
      ]);
      expect(new Set(markdown.map((item) => item.path))).toEqual(
        new Set(["Shared Notes.md", "Shared Notes-2.md"]),
      );
      expect(
        new Set(
          await Promise.all(
            markdown.map((item) =>
              readFile(join(root, item.path), "utf8").then((value) =>
                value.includes("markdown-left")
                  ? "markdown-left"
                  : value.includes("markdown-right")
                    ? "markdown-right"
                    : value,
              ),
            ),
          ),
        ),
      ).toEqual(new Set(["markdown-left", "markdown-right"]));
    } finally {
      await Promise.all(workers.map((worker) => worker.dispose?.()));
      await rm(root, { recursive: true, force: true });
    }
  });

  test("does not replace existing files, directories, or symlinks", async () => {
    const root = await mkdtemp(join(tmpdir(), "ori-create-existing-"));
    const worker = createOriDependencies({ root });

    try {
      await writeFile(join(root, "report.txt"), "preserve-file");
      await mkdir(join(root, "folder"));
      await writeFile(join(root, "target.txt"), "symlink-target");
      await symlink("target.txt", join(root, "link"));

      const file = await worker.mutations.create({
        parentPath: "",
        title: "report.txt",
        type: "file",
        body: "replacement-file",
      });
      const folder = await worker.mutations.create({
        parentPath: "",
        title: "folder",
        type: "folder",
      });
      const link = await worker.mutations.create({
        parentPath: "",
        title: "link",
        type: "symlink",
        targetPath: "target.txt",
      });

      expect(file.path).toBe("report-2.txt");
      expect(folder.path).toBe("folder-2");
      expect(link.path).toBe("link-2");
      expect(await readFile(join(root, "report.txt"), "utf8")).toBe(
        "preserve-file",
      );
      expect((await lstat(join(root, "folder"))).isDirectory()).toBe(true);
      expect(await readlink(join(root, "link"))).toBe("target.txt");
      expect(await readlink(join(root, "link-2"))).toBe("target.txt");
    } finally {
      await worker.dispose?.();
      await rm(root, { recursive: true, force: true });
    }
  });

  test("keeps exact names, numbers collisions, and preserves typed paths on rename", async () => {
    const root = await mkdtemp(join(tmpdir(), "ori-exact-names-"));
    const worker = createOriDependencies({ root });
    try {
      const folder = await worker.mutations.create({ parentPath: "", title: "Release.v1", type: "folder" });
      const file = await worker.mutations.create({ parentPath: "", title: "Plan final.txt", type: "file" });
      const markdown = await worker.mutations.create({ parentPath: "", title: "Trip Notes", type: "md" });
      const duplicateFolder = await worker.mutations.create({ parentPath: "", title: "Release.v1", type: "folder" });
      const duplicateFile = await worker.mutations.create({ parentPath: "", title: "Plan final.txt", type: "file" });
      const duplicateMarkdown = await worker.mutations.create({ parentPath: "", title: "Trip Notes", type: "md" });
      expect(folder.path).toBe("Release.v1");
      expect(file.path).toBe("Plan final.txt");
      expect(markdown.path).toBe("Trip Notes.md");
      expect(duplicateFolder.path).toBe("Release.v1-2");
      expect(duplicateFile.path).toBe("Plan final-2.txt");
      expect(duplicateMarkdown.path).toBe("Trip Notes-2.md");

      await mkdir(join(root, "todo"));
      await writeFile(join(root, "todo", ".ori.json"), '{"type":"todo","title":"Old title","status":"ready","id":"stable"}');
      const retitled = await worker.mutations.rename("todo", "New title");
      expect(retitled.item.path).toBe("todo");
      expect(retitled.item.title).toBe("New title");
      expect(JSON.parse(await readFile(join(root, "todo", ".ori.json"), "utf8")).id).toBe("stable");
      await writeFile(join(root, "occupied.txt"), "keep");
      const renamed = await worker.mutations.rename(file.path, "occupied.txt", "name");
      expect(renamed.item.path).toBe("occupied-2.txt");
      expect(await readFile(join(root, "occupied.txt"), "utf8")).toBe("keep");
    } finally {
      await worker.dispose?.();
      await rm(root, { recursive: true, force: true });
    }
  });

  test("labels symlinks to todos with their titles and to queries by their own names", async () => {
    const root = await mkdtemp(join(tmpdir(), "ori-typed-link-labels-"));
    const worker = createOriDependencies({ root });
    try {
      const todo = await worker.mutations.create({ parentPath: "", title: "Call the bank", type: "todo" });
      const query = await worker.mutations.create({ parentPath: "", title: "Due this week", type: "query" });
      const todoLink = await worker.mutations.create({ parentPath: "", title: "bank", type: "symlink", targetPath: todo.path });
      const queryLink = await worker.mutations.create({ parentPath: "", title: "due", type: "symlink", targetPath: query.path });
      expect(renderedEntryText((await worker.repository.getItem(todoLink.path))!, todo)).toContain("Call the bank");
      expect(renderedEntryText((await worker.repository.getItem(queryLink.path))!, query)).toContain("due/");
    } finally {
      await worker.dispose?.();
      await rm(root, { recursive: true, force: true });
    }
  });

});

describe("saved query validation", () => {
  test("rejects malformed expressions and retired fields without changing the query", async () => {
    const root = await mkdtemp(join(tmpdir(), "ori-query-validation-"));
    const worker = createOriDependencies({ root });
    try {
      const query = await worker.mutations.create({
        parentPath: "", title: "Valid query", type: "query", fields: { query: "type:todo", sort: "-createdAt" },
      });

      await expect(worker.mutations.updateListingField({ path: query.path, field: "query", value: "status" }))
        .rejects.toThrow("Malformed query predicate");
      await expect(worker.mutations.updateListingField({ path: query.path, field: "group", value: "tags" }))
        .rejects.toThrow("Retired query field");
      expect((await worker.repository.getItem(query.path))?.frontmatter.query).toBe("type:todo");
      expect((await worker.repository.getItem(query.path))?.frontmatter.sort).toBe("-createdAt");
      await expect(worker.mutations.create({
        parentPath: "", title: "Invalid query", type: "query", fields: { query: "status" },
      })).rejects.toThrow("Malformed query predicate");
      expect(await worker.repository.getItem("invalid-query")).toBeNull();
    } finally {
      await worker.dispose?.();
      await rm(root, { recursive: true, force: true });
    }
  });
});

describe("legacy todo fields", () => {
  test("preserves stored tags and checklists when todo fields change", async () => {
    const root = await mkdtemp(join(tmpdir(), "ori-legacy-todo-fields-"));
    const worker = createOriDependencies({ root });
    try {
      const todo = await worker.mutations.create({ parentPath: "", title: "Legacy task", type: "todo" });
      const metadataPath = join(root, todo.path, ".ori.json");
      await writeFile(metadataPath, JSON.stringify({
        type: "todo",
        id: todo.frontmatter.id,
        title: "Legacy task",
        status: "ready",
        tags: ["legacy"],
        checklist: [{ text: "Keep this", done: true }],
      }));

      await worker.mutations.updateTodo(todo.path, { description: "Still here" });

      expect(JSON.parse(await readFile(metadataPath, "utf8"))).toMatchObject({
        tags: ["legacy"],
        checklist: [{ text: "Keep this", done: true }],
      });
    } finally {
      await worker.dispose?.();
      await rm(root, { recursive: true, force: true });
    }
  });
});

describe("mutations: compensated moves", () => {




  test("preserves successful regular and cross-parent symlink moves", async () => {
    const root = await mkdtemp(join(tmpdir(), "ori-move-success-"));
    const worker = createOriDependencies({ root });

    try {
      await mkdir(join(root, "old"));
      await mkdir(join(root, "new", "deep"), { recursive: true });
      await writeFile(join(root, "target.txt"), "target\n");
      await writeFile(join(root, "old", "item.txt"), "item\n");
      await symlink("../target.txt", join(root, "old", "link"));

      await worker.mutations.move({
        path: "old/item.txt",
        parentPath: "new",
      });
      await worker.mutations.move({
        path: "old/link",
        parentPath: "new/deep",
      });
      expect(await readFile(join(root, "new", "item.txt"), "utf8")).toBe(
        "item\n",
      );
      expect(await readlink(join(root, "new", "deep", "link"))).toBe(
        "../../target.txt",
      );

      const renamed = await worker.mutations.rename(
        "new/item.txt",
        "renamed",
        "name",
      );
      expect(renamed.item.path).toBe("new/renamed");
    } finally {
      await worker.dispose?.();
      await rm(root, { recursive: true, force: true });
    }
  });



  test("rejects ancestor and descendant batch selections before mutation", async () => {
    const root = await mkdtemp(join(tmpdir(), "ori-batch-ancestor-"));
    const worker = createOriDependencies({ root });

    try {
      await mkdir(join(root, "ancestor", "descendant"), { recursive: true });
      await mkdir(join(root, "target"));
      await writeFile(
        join(root, "ancestor", "descendant", "item.txt"),
        "unchanged\n",
      );
      const originalMetadata = await readOptionalBytes(
        join(root, "ancestor", ".ori.json"),
      );

      await expect(
        worker.mutations.moveItems({
          paths: ["ancestor", "ancestor/descendant"],
          parentPath: "target",
        }),
      ).rejects.toThrow(
        "Move selection cannot include both an item and its descendant",
      );
      expect(
        await readFile(
          join(root, "ancestor", "descendant", "item.txt"),
          "utf8",
        ),
      ).toBe("unchanged\n");
      expect(
        await readOptionalBytes(join(root, "ancestor", ".ori.json")),
      ).toEqual(originalMetadata);
      await expect(lstat(join(root, "target", "ancestor"))).rejects.toThrow();
      await expect(
        lstat(join(root, "target", "descendant")),
      ).rejects.toThrow();
    } finally {
      await worker.dispose?.();
      await rm(root, { recursive: true, force: true });
    }
  });

  test("moves a selected range in input order", async () => {
    const root = await mkdtemp(join(tmpdir(), "ori-batch-success-"));
    const worker = createOriDependencies({ root });

    try {
      await writeFile(join(root, "anchor.txt"), "anchor\n");
      await mkdir(join(root, "old"));
      await writeFile(join(root, "old", "first.txt"), "first\n");
      await writeFile(join(root, "old", "second.txt"), "second\n");

      const moved = await worker.mutations.moveItems({
        paths: ["old/first.txt", "old/second.txt"],
        parentPath: "",
        relativeTo: "anchor.txt",
        position: "below",
      });
      expect(moved.map(({ oldPath, item }) => [oldPath, item.path])).toEqual([
        ["old/first.txt", "first.txt"],
        ["old/second.txt", "second.txt"],
      ]);
      expect(
        (await worker.repository.listChildren(""))
          .map((item) => item.path)
          .filter((path) =>
            ["anchor.txt", "first.txt", "second.txt", "old"].includes(path),
          ),
      ).toEqual(["anchor.txt", "first.txt", "second.txt", "old"]);
    } finally {
      await worker.dispose?.();
      await rm(root, { recursive: true, force: true });
    }
  });

});

describe("mutations: reorder", () => {
  test("reorders a query with a saved group across its one list", async () => {
    const root = await mkdtemp(join(tmpdir(), "ori-query-reorder-groups-"));
    const worker = createOriDependencies({ root });
    try {
      const ready = await worker.mutations.create({ parentPath: "", title: "Ready", type: "todo" });
      const backlog = await worker.mutations.create({ parentPath: "", title: "Backlog", type: "todo", fields: { status: "backlog" } });
      const query = await worker.mutations.create({ parentPath: "", title: "Grouped", type: "query", fields: { query: "type:todo", sort: "title", group: "status" } });

      await worker.mutations.reorder({
        hostKind: "query", hostPath: query.path, path: backlog.path,
        relativeTo: ready.path, position: "below",
      });
      expect((await worker.repository.getItem(query.path))?.frontmatter.order).toEqual([`/${ready.path}`, `/${backlog.path}`]);
    } finally {
      await worker.dispose?.();
      await rm(root, { recursive: true, force: true });
    }
  });

});

async function readOptionalBytes(path: string): Promise<Buffer | null> {
  try {
    return await readFile(path);
  } catch (error) {
    if (error instanceof Error && "code" in error && error.code === "ENOENT") {
      return null;
    }
    throw error;
  }
}

describe("a query on any folder or todo", () => {
  const withApplication = async (run: (context: {
    root: string;
    application: ReturnType<typeof createOriApplication>;
    post: (path: string, body?: unknown) => Response | Promise<Response>;
    undoLatest: () => Promise<void>;
  }) => Promise<void>) => {
    const root = await mkdtemp(join(tmpdir(), "ori-any-query-"));
    const application = createOriApplication({ root });
    const post = (path: string, body?: unknown) => application.app.request(path, {
      method: "POST",
      headers: { "content-type": "application/json", [ORI_CLIENT_HEADER]: "any-query" },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    const undoLatest = async () => {
      const latest = OriHistoryLatestSchema.parse(await (await post("/history/latest")).json());
      const undone = OriHistoryResultSchema.parse(await (await post("/history/undo", { receiptId: latest.receipt!.id })).json());
      expect(undone.conflicts).toEqual([]);
    };
    try {
      await post("/history/open");
      await run({ root, application, post, undoLatest });
    } finally {
      await application.dispose();
      await rm(root, { recursive: true, force: true });
    }
  };

  test("a todo with a query lists its results and makes subtodos that are physical children", async () => {
    await withApplication(async ({ application, post, undoLatest }) => {
      const asOf = "2026-10-10";
      const trip = OriTodoSchema.parse(await (await post("/todo/create", { title: "Trip", asOf })).json());
      const overdue = OriTodoSchema.parse(await (await post("/todo/create", { title: "Overdue", asOf })).json());
      await application.dependencies.mutations.updateTodo(overdue.path, { schedule: { by: "2026-10-01" } }, { asOf });
      expect((await (await post("/listing/update", { path: trip.path, field: "query", value: "type:todo due<=today" })).json()).type).toBe("todo");

      const read = async () => OriQueryResultSchema.parse(await (await post("/query/get", { path: trip.path, asOf })).json());
      expect((await read()).items.map((item) => item.path)).toEqual([overdue.path]);

      const view = { queryPath: trip.path };
      const subtodo = OriTodoSchema.parse(await (await post("/todo/create", { title: "Book flights", parentPath: trip.path, view, asOf })).json());
      expect(subtodo.path).toBe(`${trip.path}/book-flights`);
      expect(subtodo.schedule).toBeNull();
      const afterAdd = await read();
      expect(afterAdd.children.map((child) => child.path)).toEqual([subtodo.path]);
      expect(afterAdd.items.map((item) => item.path)).toEqual([overdue.path]);
      expect((await application.dependencies.repository.getItem(overdue.path))?.path).toBe(overdue.path);

      await undoLatest();
      expect(await application.dependencies.repository.getStorage(subtodo.path)).toBeNull();

      const plan = OriTodoSchema.parse(await (await post("/todo/create", { title: "Plan", asOf })).json());
      await post("/listing/update", { path: plan.path, field: "query", value: "type:todo" });
      expect((await application.dependencies.repository.getItem(plan.path))?.frontmatter.query).toBe("type:todo");
      await undoLatest();
      expect((await application.dependencies.repository.getItem(plan.path))?.frontmatter.query).toBeUndefined();
    });
  });

  test("a plain folder saves a sort and group, lists unplaced children by the sort, and Undo restores them", async () => {
    await withApplication(async ({ application, post, undoLatest }) => {
      const folder = await application.dependencies.mutations.create({ parentPath: "", title: "Docs", type: "folder" });
      for (const name of ["banana", "apple", "cherry"]) await mkdir(join(application.dependencies.repository.workspaceRoot(), folder.path, name));
      const read = async () => OriDirectorySchema.parse(await (await post("/list", { path: folder.path })).json());
      const names = async () => (await read()).entries.map((entry) => entry.name);
      const unsorted = await names();

      expect((await post("/listing/update", { path: folder.path, field: "sort", value: "-name" })).status).toBe(200);
      expect(await names()).toEqual(["cherry", "banana", "apple"]);
      const saved = (await application.dependencies.repository.getItem(folder.path))!;
      expect(saved.type).toBe("folder");
      expect(saved.frontmatter).toEqual({ sort: "-name" });

      await undoLatest();
      expect(await names()).toEqual(unsorted);
      expect((await application.dependencies.repository.getItem(folder.path))!.frontmatter).toEqual({});

      await post("/listing/update", { path: folder.path, field: "group", value: "type" });
      expect((await application.dependencies.repository.getItem(folder.path))!.frontmatter).toEqual({ group: "type" });
      await undoLatest();
      expect((await application.dependencies.repository.getItem(folder.path))!.frontmatter).toEqual({});
    });
  });
});
