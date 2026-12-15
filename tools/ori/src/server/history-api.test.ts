import { tmpdir } from "node:os";
import { expect, test } from "bun:test";
import { lstat, mkdir, mkdtemp, readFile, readlink, realpath, rename, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { z } from "zod";
import { createOriApplication } from "./app";
import {
  OriHistoryLatestSchema,
  OriHistoryResultSchema,
  OriItemSchema,
  OriItemListSchema,
  OriFileShiftManyResultSchema,
  OriFileConvertToTodosResultSchema,
  OriMoveAndLinkResultSchema,
  OriMoveItemsResultSchema,
  OriRemoveResultSchema,
  OriTrashDeleteResultSchema,
  OriTrashListResultSchema,
  OriTrashPasteCutResultSchema,
  OriTrashPasteCutManyResultSchema,
  OriTrashPreviewSchema,
  OriTrashRestoreResultSchema,
  OriTodoSchema,
  OriTodoLogEntrySchema,
  OriTodoLogListResultSchema,
  OriTodoScheduleManyResultSchema,
  OriTodoUpdateManyResultSchema,
} from "./contracts";
import { ORI_CLIENT_HEADER } from "../shared/changes";
import { ErrorStringSchema } from "./shared";
import { parseDirectoryMetadata, serializeDirectoryMetadata } from "./directory-metadata";
import { textItemEditorText } from "../shared/directory";
import { readWorkspaceJson, writeWorkspaceJson } from "./workspace-state";

test("moving a query child with a result reference preserves order through undo and redo", async () => {
  const root = await mkdtemp(join(tmpdir(), "ori-history-parent-reference-"));
  const application = createOriApplication({ root });
  const post = (path: string, body?: unknown) => application.app.request(path, {
    method: "POST",
    headers: { "content-type": "application/json", [ORI_CLIENT_HEADER]: "parent-reference" },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  try {
    await mkdir(join(root, "query", "item"), { recursive: true });
    await mkdir(join(root, "destination"));
    await writeFile(join(root, "query", ".ori.json"), JSON.stringify({
      type: "query", title: "Query", query: "type:todo", order: ["item", "/query/item"],
    }));
    const order = async () => parseDirectoryMetadata(await readFile(join(root, "query", ".ori.json"))).order;
    expect((await post("/history/open")).status).toBe(200);
    expect((await post("/move", { path: "query/item", parentPath: "destination" })).status).toBe(200);
    expect(await order()).toEqual(["/destination/item"]);
    const latest = OriHistoryLatestSchema.parse(await (await post("/history/latest")).json());
    const undone = OriHistoryResultSchema.parse(await (await post("/history/undo", { receiptId: latest.receipt!.id })).json());
    expect(undone.conflicts).toEqual([]);
    expect(await order()).toEqual(["item", "/query/item"]);
    expect((await application.dependencies.repository.getItem("query/item"))?.path).toBe("query/item");
    const redone = OriHistoryResultSchema.parse(await (await post("/history/redo", { receiptId: undone.nextReceipt!.id })).json());
    expect(redone.conflicts).toEqual([]);
    expect(await order()).toEqual(["/destination/item"]);
    expect((await application.dependencies.repository.getItem("destination/item"))?.path).toBe("destination/item");
  } finally {
    await application.dispose();
    await rm(root, { recursive: true, force: true });
  }
});

test("a drop that moves a query's own entry and links a result is one undo step", async () => {
  const root = await mkdtemp(join(tmpdir(), "ori-history-move-and-link-"));
  const application = createOriApplication({ root });
  const post = (path: string, body?: unknown) => application.app.request(path, {
    method: "POST",
    headers: { "content-type": "application/json", [ORI_CLIENT_HEADER]: "move-and-link" },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  const listed = async (path: string) => z.object({ entries: z.array(z.object({ path: z.string(), entryKind: z.string(), targetPath: z.string().nullable() })) })
    .parse(await (await post("/list", { path })).json()).entries;
  try {
    await mkdir(join(root, "query"), { recursive: true });
    await writeFile(join(root, "query", ".ori.json"), JSON.stringify({ type: "query", title: "Query", query: "type:todo", order: ["own.md"] }));
    await writeFile(join(root, "query", "own.md"), "Own note\n");
    await mkdir(join(root, "todo", "trip"), { recursive: true });
    await writeFile(join(root, "todo", "trip", ".ori.json"), JSON.stringify({ type: "todo", title: "Trip", status: "ready" }));
    await mkdir(join(root, "destination"));
    expect((await post("/history/open")).status).toBe(200);

    const response = await post("/move-and-link", {
      parentPath: "destination",
      items: [{ kind: "move", path: "query/own.md" }, { kind: "entry", path: "todo/trip", targetPath: "todo/trip", paste: "link" }],
      position: "end",
    });
    expect(response.status).toBe(200);
    const result = OriMoveAndLinkResultSchema.parse(await response.json());
    expect(result.moved.map((entry) => [entry.oldPath, entry.item.path])).toEqual([["query/own.md", "destination/own.md"]]);
    expect(result.linked.map((item) => item.path)).toEqual(["destination/trip"]);
    expect((await listed("destination")).map((entry) => [entry.path, entry.entryKind, entry.targetPath])).toEqual([
      ["destination/own.md", "file", null],
      ["destination/trip", "symlink", "todo/trip"],
    ]);
    expect(await readlink(join(root, "destination", "trip"))).toBe("../todo/trip");
    expect((await listed("query")).map((entry) => entry.path)).not.toContain("query/own.md");

    const latest = OriHistoryLatestSchema.parse(await (await post("/history/latest")).json());
    expect(latest.receipt?.label).toBe("Move and link");
    const undone = OriHistoryResultSchema.parse(await (await post("/history/undo", { receiptId: latest.receipt!.id })).json());
    expect(undone.conflicts).toEqual([]);
    expect(await readFile(join(root, "query", "own.md"), "utf8")).toBe("Own note\n");
    expect(await listed("destination")).toEqual([]);
    expect((await lstat(join(root, "todo", "trip"))).isDirectory()).toBe(true);

    const redone = OriHistoryResultSchema.parse(await (await post("/history/redo", { receiptId: undone.nextReceipt!.id })).json());
    expect(redone.conflicts).toEqual([]);
    expect((await listed("destination")).map((entry) => entry.path)).toEqual(["destination/own.md", "destination/trip"]);
  } finally {
    await application.dispose();
    await rm(root, { recursive: true, force: true });
  }
});

test("item display is stored beside order, travels with its entry, and undoes exactly", async () => {
  const root = await mkdtemp(join(tmpdir(), "ori-history-display-"));
  const application = createOriApplication({ root });
  const post = (path: string, body?: unknown) => application.app.request(path, {
    method: "POST",
    headers: { "content-type": "application/json", [ORI_CLIENT_HEADER]: "display" },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  const metadata = async (directory: string) => parseDirectoryMetadata(await readFile(join(root, directory, ".ori.json")).catch(() => "{}"));
  const latest = async () => OriHistoryLatestSchema.parse(await (await post("/history/latest")).json()).receipt!;
  const undo = async (receiptId: string) => OriHistoryResultSchema.parse(await (await post("/history/undo", { receiptId })).json());
  const undoLatest = async () => undo((await latest()).id);
  try {
    await mkdir(join(root, "notes"));
    await mkdir(join(root, "other"));
    await writeFile(join(root, "notes", "plan.md"), "# Plan\n");
    await writeFile(join(root, "notes", "readme.md"), "# Readme\n");
    await writeFile(join(root, "notes", "para.txt"), "Text\n");
    await writeFile(join(root, "notes", "photo.png"), "");
    await writeFile(join(root, "notes", ".ori.json"), JSON.stringify({ order: ["para.txt", "plan.md", "readme.md", "photo.png"], custom: "kept" }));
    expect((await post("/history/open")).status).toBe(200);

    expect((await post("/display/set", { paths: ["notes/para.txt"], display: "content" })).status).toBe(200);
    expect((await metadata("notes")).display).toEqual({ items: { "para.txt": "content" } });
    expect((await post("/display/set", { paths: ["notes/plan.md"], display: "content" })).status).toBe(200);
    expect((await metadata("notes")).display).toEqual({ items: { "para.txt": "content", "plan.md": "content" } });
    expect((await metadata("notes")).custom).toBe("kept");
    const listed = z.object({ display: z.object({ items: z.record(z.string()) }) }).parse(await (await post("/list", { path: "notes" })).json());
    expect(listed.display.items["plan.md"]).toBe("content");
    const refused = await post("/display/set", { paths: ["other"], display: "content" });
    expect(refused.status).toBe(400);

    expect((await post("/rename", { path: "notes/plan.md", title: "goal.md", field: "name" })).status).toBe(200);
    expect((await metadata("notes")).display).toEqual({ items: { "para.txt": "content", "goal.md": "content" } });
    expect((await post("/move", { path: "notes/goal.md", parentPath: "other" })).status).toBe(200);
    expect((await metadata("notes")).display).toEqual({ items: { "para.txt": "content" } });
    expect((await metadata("other")).display).toEqual({ items: { "goal.md": "content" } });
    expect((await undoLatest()).conflicts).toEqual([]);
    expect((await metadata("notes")).display).toEqual({ items: { "para.txt": "content", "goal.md": "content" } });
    expect((await metadata("other")).display).toBeUndefined();

    expect((await post("/copy", { path: "notes/goal.md", parentPath: "other" })).status).toBe(200);
    expect((await metadata("other")).display).toEqual({ items: { "goal.md": "content" } });
    expect((await undoLatest()).conflicts).toEqual([]);

    expect((await post("/remove", { paths: ["notes/goal.md"] })).status).toBe(200);
    expect((await metadata("notes")).display).toEqual({ items: { "para.txt": "content" } });
    expect((await undoLatest()).conflicts).toEqual([]);
    expect((await metadata("notes")).display).toEqual({ items: { "para.txt": "content", "goal.md": "content" } });

    expect((await post("/display/set-default", { path: "notes", display: "content" })).status).toBe(200);
    expect((await metadata("notes")).display).toEqual({ default: "content", items: { "para.txt": "content" } });
    const flippedDefault = await latest();
    expect((await post("/display/set", { paths: ["notes/readme.md"], display: "file" })).status).toBe(200);
    expect((await metadata("notes")).display).toEqual({ default: "content", items: { "para.txt": "content", "readme.md": "file" } });
    expect((await undoLatest()).conflicts).toEqual([]);
    expect((await undo(flippedDefault.id)).conflicts).toEqual([]);
    expect((await metadata("notes")).display).toEqual({ items: { "para.txt": "content", "goal.md": "content" } });

    expect((await post("/display/set", { paths: ["notes/readme.md"], display: "content" })).status).toBe(200);
    const flipped = await latest();
    const flippedDisplay = (await metadata("notes")).display;
    await application.app.request("/display/set", {
      method: "POST",
      headers: { "content-type": "application/json", [ORI_CLIENT_HEADER]: "another-client" },
      body: JSON.stringify({ paths: ["notes/photo.png"], display: "content" }),
    });
    const elsewhere = (await metadata("notes")).display;
    expect(elsewhere).not.toEqual(flippedDisplay);
    const refusedUndo = await undo(flipped.id);
    expect(refusedUndo.conflicts.map((conflict) => conflict.reason)).toContain("Item display changed elsewhere");
    expect((await metadata("notes")).display).toEqual(elsewhere);
    expect((await metadata("notes")).display).toEqual(elsewhere);

    await writeFile(join(root, "notes", ".ori.json"), JSON.stringify({ order: ["para.txt"], display: { default: 7, items: { "goal.md": "wrong", "para.txt": "content" } } }));
    const sandboxed = z.object({ display: z.object({ default: z.string().optional(), items: z.record(z.string()) }), entries: z.array(z.unknown()) }).parse(await (await post("/list", { path: "notes" })).json());
    expect(sandboxed.display).toEqual({ items: { "para.txt": "content" } });
    expect(sandboxed.entries).toHaveLength(4);
    await writeFile(join(root, "notes", ".ori.json"), JSON.stringify({ display: "nonsense" }));
    expect((await post("/list", { path: "notes" })).status).toBe(200);
    expect((await post("/display/set", { paths: ["notes/photo.png"], display: "content" })).status).toBe(200);
    expect((await metadata("notes")).display).toEqual({ items: { "photo.png": "content" } });
  } finally {
    await application.dispose();
    await rm(root, { recursive: true, force: true });
  }
});

test("API history composes creation, atomic file edits, moves, and partial field conflicts", async () => {
  const root = await mkdtemp(join(tmpdir(), "ori-history-api-"));
  const application = createOriApplication({ root });
  const clientId = "history-api-test-client";
  const headers = { "content-type": "application/json", [ORI_CLIENT_HEADER]: clientId };
  const postFor = (requestClientId: string, path: string, body?: unknown) => application.app.request(path, {
    method: "POST",
    headers: { ...headers, [ORI_CLIENT_HEADER]: requestClientId },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  const post = (path: string, body?: unknown) => postFor(clientId, path, body);
  const latest = async () => OriHistoryLatestSchema.parse(await (await post("/history/latest")).json());
  const undo = async (receiptId: string) => OriHistoryResultSchema.parse(await (await post("/history/undo", { receiptId })).json());
  const redo = async (receiptId: string) => OriHistoryResultSchema.parse(await (await post("/history/redo", { receiptId })).json());

  try {
    expect((await post("/history/open")).status).toBe(200);
    await writeWorkspaceJson(root, ".ori/settings.json", {
      integrations: { opencode: { servers: ["my-pc"], custom: "before" }, extension: { field: "before" } },
    });
    const previousIntegrations = z.record(z.unknown()).parse((await readWorkspaceJson(root, ".ori/settings.json")));
    const previousIntegrationSettings = z.record(z.unknown()).parse(previousIntegrations.integrations);
    const previousOpenCode = z.record(z.unknown()).parse(previousIntegrationSettings.opencode);
    expect((await post("/settings/update", { patch: { opencodeServers: ["my-server"] } })).status).toBe(200);
    const serverSettingsReceipt = (await latest()).receipt!;
    const currentSettings = z.record(z.unknown()).parse(await readWorkspaceJson(root, ".ori/settings.json"));
    const currentIntegrations = z.record(z.unknown()).parse(currentSettings.integrations);
    const currentOpenCode = z.record(z.unknown()).parse(currentIntegrations.opencode);
    await writeWorkspaceJson(root, ".ori/settings.json", {
      ...currentSettings,
      integrations: { ...currentIntegrations, opencode: { ...currentOpenCode, custom: "external" } },
    });
    expect((await undo(serverSettingsReceipt.id)).conflicts).toEqual([]);
    const restoredSettings = z.record(z.unknown()).parse(await readWorkspaceJson(root, ".ori/settings.json"));
    const restoredIntegrations = z.record(z.unknown()).parse(restoredSettings.integrations);
    const restoredOpenCode = z.record(z.unknown()).parse(restoredIntegrations.opencode);
    expect(restoredOpenCode.servers).toEqual(previousOpenCode.servers);
    expect(restoredOpenCode.custom).toBe("external");
    const previousHidden = (await application.dependencies.readSettings()).hidden;
    expect((await post("/settings/update", { patch: { hidden: "type:todo" } })).status).toBe(200);
    const settingsReceipt = (await latest()).receipt!;
    const undoSettings = await undo(settingsReceipt.id);
    expect(undoSettings.conflicts).toEqual([]);
    expect((await application.dependencies.readSettings()).hidden).toBe(previousHidden);
    const orderedTodo = OriTodoSchema.parse(await (await post("/todo/create", { title: "Ordered parent" })).json());
    const typedChild = OriItemSchema.parse(await (await post("/file/create", { parentPath: orderedTodo.path, name: "child.md", body: "child" })).json());
    const typedChildReceipt = (await latest()).receipt!;
    const undoTypedChild = await undo(typedChildReceipt.id);
    expect(undoTypedChild.conflicts).toEqual([]);
    expect(await application.dependencies.repository.getStorage(typedChild.path)).toBeNull();
    const typedMetadataPath = `${orderedTodo.path}/.ori.json`;
    const typedMetadata = await readFile(join(root, typedMetadataPath), "utf8");
    expect((await post("/fs/write", { path: typedMetadataPath, content: typedMetadata.replace('"status": "ready"', '"status": "active"') })).status).toBe(200);
    const typedMetadataReceipt = (await latest()).receipt!;
    expect((await undo(typedMetadataReceipt.id)).conflicts).toEqual([]);
    expect(await readFile(join(root, typedMetadataPath), "utf8")).toBe(typedMetadata);
    const rawOrderNames = ["raw-order-a.md", "raw-order-b.md", "raw-order-c.md"];
    for (const name of rawOrderNames) await post("/file/create", { parentPath: orderedTodo.path, name, body: name });
    const beforeRawOrder = (await application.dependencies.repository.listChildren(orderedTodo.path)).map((item) => item.name);
    const rawOrderMetadata = parseDirectoryMetadata(await readFile(join(root, typedMetadataPath), "utf8"));
    rawOrderMetadata.order = [...beforeRawOrder].reverse();
    expect((await post("/fs/write", { path: typedMetadataPath, content: serializeDirectoryMetadata(rawOrderMetadata) })).status).toBe(200);
    const rawOrderReceipt = (await latest()).receipt!;
    expect((await application.dependencies.repository.listChildren(orderedTodo.path)).map((item) => item.name)).toEqual([...beforeRawOrder].reverse());
    const rawOrderUndo = await undo(rawOrderReceipt.id);
    expect(rawOrderUndo.conflicts).toEqual([]);
    expect((await application.dependencies.repository.listChildren(orderedTodo.path)).map((item) => item.name)).toEqual(beforeRawOrder);
    await post("/todo/update", { path: orderedTodo.path, patch: { status: "active" } });
    const statusReceipt = (await latest()).receipt!;
    const statusUndo = await undo(statusReceipt.id);
    expect(statusUndo.retryable).toBe(false);
    expect(statusUndo.applied).toContain(`${orderedTodo.path}:status`);
    expect((await application.dependencies.repository.getItem(orderedTodo.path))?.frontmatter.status).toBe("ready");
    await redo(statusUndo.nextReceipt!.id);
    expect((await application.dependencies.repository.getItem(orderedTodo.path))?.frontmatter.status).toBe("active");
    const createdResponse = await post("/file/create", { name: "plan.txt", body: "created" });
    expect(createdResponse.status).toBe(200);
    const created = OriItemSchema.parse(await createdResponse.json());
    const createReceipt = (await latest()).receipt;
    expect(createReceipt?.label).toBe("Create plan.txt");
    expect(createdResponse.headers.get("x-ori-history-receipt")).toBe(createReceipt?.id ?? null);

    expect((await post("/fs/write", { path: created.path, content: "edited" })).status).toBe(200);
    const editReceipt = (await latest()).receipt;
    expect(editReceipt).not.toBeNull();
    const undoneEdit = await undo(editReceipt!.id);
    expect(await readFile(join(root, created.path), "utf8")).toBe("created");
    const redoneEditId = undoneEdit.nextReceipt!.id;

    const undoneCreate = await undo(createReceipt!.id);
    expect(await readFile(join(root, created.path)).then(() => true, () => false)).toBe(false);
    expect((await application.dependencies.trash.list()).entries.some((entry) => entry.originalPath === created.path)).toBe(true);
    await redo(undoneCreate.nextReceipt!.id);
    expect(await readFile(join(root, created.path), "utf8")).toBe("created");
    await redo(redoneEditId);
    expect(await readFile(join(root, created.path), "utf8")).toBe("edited");

    const recreated = OriItemSchema.parse(await (await post("/file/create", { name: "redo-protect.txt", body: "original" })).json());
    const originalCreateReceipt = (await latest()).receipt!;
    const firstUndoCreate = await undo(originalCreateReceipt.id);
    const redoCreate = await redo(firstUndoCreate.nextReceipt!.id);
    await application.dependencies.mutations.updateFileContent({ path: recreated.path, body: "newer content" });
    const secondUndoCreate = await undo(redoCreate.nextReceipt!.id);
    expect(secondUndoCreate.conflicts[0]?.reason).toContain("contents changed");
    expect(await readFile(join(root, recreated.path), "utf8")).toBe("newer content");
    const moveProtected = OriItemSchema.parse(await (await post("/file/create", { name: "move-protected.txt", body: "original" })).json());
    const moveProtectedCreate = (await latest()).receipt!;
    const moveProtectedUndo = await undo(moveProtectedCreate.id);
    const moveProtectedRedo = await redo(moveProtectedUndo.nextReceipt!.id);
    await mkdir(join(root, "redo-move-dest"));
    await application.dependencies.mutations.move({ path: moveProtected.path, parentPath: "redo-move-dest" });
    const undoMovedCreate = await undo(moveProtectedRedo.nextReceipt!.id);
    expect(undoMovedCreate.conflicts[0]?.reason).toContain("moved elsewhere");
    expect(await readFile(join(root, "redo-move-dest/move-protected.txt"), "utf8")).toBe("original");


    await mkdir(join(root, "archive"));
    await post("/settings/update", { patch: { defaultParent: "archive" } });
    expect((await application.dependencies.readSettings()).defaultParent).toBe("archive");
    const archiveRename = await post("/rename", { path: "archive", title: "shelf", field: "name" });
    expect(archiveRename.status).toBe(200);
    const archiveRenameReceipt = (await latest()).receipt!;
    expect((await application.dependencies.readSettings()).defaultParent).toBe("shelf");
    const undoArchiveRename = await undo(archiveRenameReceipt.id);
    expect(undoArchiveRename.conflicts).toEqual([]);
    expect((await application.dependencies.readSettings()).defaultParent).toBe("archive");
    await mkdir(join(root, "conflict-dir"));
    await post("/settings/update", { patch: { defaultParent: "conflict-dir" } });
    await post("/rename", { path: "conflict-dir", title: "conflict-shelf", field: "name" });
    const conflictRenameReceipt = (await latest()).receipt!;
    await post("/settings/update", { patch: { defaultParent: "" } });
    const conflictUndo = await undo(conflictRenameReceipt.id);
    expect(conflictUndo.applied).toContain("conflict-dir");
    expect(conflictUndo.conflicts.some((entry) => entry.effect === "setting defaultParent")).toBe(true);
    expect((await application.dependencies.readSettings()).defaultParent).toBe("");
    expect(await application.dependencies.repository.getStorage("conflict-dir")).not.toBeNull();
    const moveResponse = await post("/move", { path: created.path, parentPath: "archive" });
    expect(moveResponse.status).toBe(200);
    const movedPath = "archive/plan.txt";
    const moveReceipt = (await latest()).receipt!;
    expect((await post("/fs/write", { path: movedPath, content: "moved edit" })).status).toBe(200);
    const movedEditReceipt = (await latest()).receipt!;
    await undo(movedEditReceipt.id);
    expect(await readFile(join(root, movedPath), "utf8")).toBe("edited");
    await application.dependencies.mutations.updateFileContent({ path: movedPath, body: "edited after move" });
    await undo(moveReceipt.id);
    expect(await readFile(join(root, created.path), "utf8")).toBe("edited after move");

    const left = OriItemSchema.parse(await (await post("/file/create", { name: "left.txt", body: "left" })).json());
    const middle = OriItemSchema.parse(await (await post("/file/create", { name: "middle.txt", body: "middle" })).json());
    await post("/file/create", { name: "right.txt", body: "right" });
    const siblingMove = await post("/move", { path: middle.path, parentPath: "archive" });
    expect(siblingMove.status).toBe(200);
    const siblingMoveReceipt = (await latest()).receipt!;
    await application.dependencies.trash.remove(["right.txt"]);
    const restoredMiddle = await undo(siblingMoveReceipt.id);
    expect(restoredMiddle.conflicts).toEqual([]);
    expect(await readFile(join(root, left.path), "utf8")).toBe("left");
    expect(await readFile(join(root, middle.path), "utf8")).toBe("middle");

    await mkdir(join(root, "guard"));
    await post("/file/create", { parentPath: "guard", name: "anchor-a.txt", body: "a" });
    await post("/file/create", { parentPath: "guard", name: "anchor-b.txt", body: "b" });
    const guardMoveResponse = await post("/move", { path: middle.path, parentPath: "guard" });
    expect(guardMoveResponse.status).toBe(200);
    const guardMoveReceipt = (await latest()).receipt!;
    await application.dependencies.mutations.reorder({
      hostKind: "listing",
      hostPath: "guard",
      path: "guard/middle.txt",
      relativeTo: "guard/anchor-a.txt",
      position: "above",
    });
    const reorderedMoveUndo = await undo(guardMoveReceipt.id);
    expect(reorderedMoveUndo.conflicts.some((entry) => entry.reason === "Entry was reordered elsewhere")).toBe(true);
    expect(await readFile(join(root, "guard/middle.txt"), "utf8")).toBe("middle");

    const orderA = OriItemSchema.parse(await (await post("/file/create", { name: "order-a.txt", body: "a", position: "end" })).json());
    const orderB = OriItemSchema.parse(await (await post("/file/create", { name: "order-b.txt", body: "b", position: "end" })).json());
    const orderC = OriItemSchema.parse(await (await post("/file/create", { name: "order-c.txt", body: "c", position: "end" })).json());
    const orderD = OriItemSchema.parse(await (await post("/file/create", { name: "order-d.txt", body: "d", position: "end" })).json());
    await post("/reorder", { hostKind: "listing", hostPath: "", path: orderB.path, relativeTo: orderC.path, position: "below" });
    const reorderReceipt = (await latest()).receipt!;
    await application.dependencies.trash.remove([orderA.path, orderC.path]);
    const undoReorder = await undo(reorderReceipt.id);
    expect(undoReorder.conflicts).toEqual([]);
    const survivingOrder = (await application.dependencies.repository.listChildren(""))
      .map((item) => item.path)
      .filter((path) => [orderB.path, orderD.path].includes(path));
    expect(survivingOrder).toEqual([orderD.path, orderB.path]);

    await post("/file/create", { name: "link-target.md", body: "target" });
    await mkdir(join(root, "link-host"));
    const link = OriItemSchema.parse(await (await post("/symlink/create", { parentPath: "", name: "relative-link", targetPath: "link-target.md" })).json());
    const crossParentSymlinkMove = await post("/move", { path: link.path, parentPath: "link-host" });
    expect(crossParentSymlinkMove.status).toBe(200);
    const symlinkMoveReceipt = (await latest()).receipt!;
    expect((await application.dependencies.repository.getItem("link-host/relative-link"))?.targetPath).toBe("link-target.md");
    expect((await undo(symlinkMoveReceipt.id)).conflicts).toEqual([]);
    expect((await application.dependencies.repository.getItem("relative-link"))?.targetPath).toBe("link-target.md");

    await post("/file/create", { name: "target.md", body: "target" });
    await post("/file/create", { name: "reference.md", body: "[target](target.md)\n" });
    const renameTarget = await post("/rename", { path: "target.md", title: "renamed.md", field: "name" });
    expect(renameTarget.status).toBe(200);
    const referenceRenameReceipt = (await latest()).receipt!;
    expect(await readFile(join(root, "reference.md"), "utf8")).toBe("[target](renamed.md)\n");
    await post("/file/create", { name: "new-reference.md", body: "[new](renamed.md)\n" });
    await application.dependencies.mutations.updateFileContent({ path: "reference.md", body: "[edited](renamed.md)\n" });
    const undoneReferenceRename = await undo(referenceRenameReceipt.id);
    expect(undoneReferenceRename.conflicts.some((entry) => entry.effect === "reference source")).toBe(true);
    expect(await readFile(join(root, "target.md"), "utf8")).toBe("target");
    expect(await readFile(join(root, "reference.md"), "utf8")).toBe("[edited](renamed.md)\n");
    expect(await readFile(join(root, "new-reference.md"), "utf8")).toBe("[new](renamed.md)\n");

    await post("/file/create", { name: "clean-target.md", body: "clean" });
    await post("/file/create", { name: "clean-reference.md", body: "[clean](clean-target.md)\n" });
    await post("/rename", { path: "clean-target.md", title: "clean-renamed.md", field: "name" });
    const cleanRenameReceipt = (await latest()).receipt!;
    expect(await readFile(join(root, "clean-reference.md"), "utf8")).toBe("[clean](clean-renamed.md)\n");
    const cleanRenameUndo = await undo(cleanRenameReceipt.id);
    expect(cleanRenameUndo.conflicts).toEqual([]);
    expect(await readFile(join(root, "clean-target.md"), "utf8")).toBe("clean");
    expect(await readFile(join(root, "clean-reference.md"), "utf8")).toBe("[clean](clean-target.md)\n");

    await post("/file/create", { name: "edit-target.md", body: "target" });
    await post("/file/create", { name: "edit-reference.md", body: "[original](edit-target.md)\n" });
    await post("/fs/write", { path: "edit-reference.md", content: "[edited](edit-target.md)\n" });
    const referenceEditReceipt = (await latest()).receipt!;
    await post("/rename", { path: "edit-target.md", title: "edit-renamed.md", field: "name" });
    const referenceTargetRenameReceipt = (await latest()).receipt!;
    expect((await undo(referenceTargetRenameReceipt.id)).conflicts).toEqual([]);
    expect(await readFile(join(root, "edit-reference.md"), "utf8")).toBe("[edited](edit-target.md)\n");
    expect((await undo(referenceEditReceipt.id)).conflicts).toEqual([]);
    expect(await readFile(join(root, "edit-reference.md"), "utf8")).toBe("[original](edit-target.md)\n");

    await post("/file/create", { name: "publish-target.md", body: "target" });
    await post("/file/create", { name: "publish-reference.md", body: "[target](publish-target.md)\n" });
    await post("/rename", { path: "publish-target.md", title: "publish-renamed.md", field: "name" });
    const publishRenameReceipt = (await latest()).receipt!;
    const publishReferenceUndo = await undo(publishRenameReceipt.id);
    expect(publishReferenceUndo.retryable).toBe(false);
    expect(publishReferenceUndo.conflicts).toEqual([]);
    expect(publishReferenceUndo.nextReceipt).not.toBeNull();
    expect(await readFile(join(root, "publish-reference.md"), "utf8")).toBe("[target](publish-target.md)\n");
    expect((await redo(publishReferenceUndo.nextReceipt!.id)).conflicts).toEqual([]);
    expect(await readFile(join(root, "publish-reference.md"), "utf8")).toBe("[target](publish-renamed.md)\n");

    await post("/file/create", { name: "occupied-target.md", body: "original target" });
    await post("/file/create", { name: "occupied-reference.md", body: "[target](occupied-target.md)\n" });
    await post("/rename", { path: "occupied-target.md", title: "occupied-renamed.md", field: "name" });
    const occupiedRenameReceipt = (await latest()).receipt!;
    await post("/file/create", { name: "occupied-target.md", body: "new occupant" });
    const occupiedRenameUndo = await undo(occupiedRenameReceipt.id);
    expect(occupiedRenameUndo.conflicts.some((entry) => entry.effect === "reference source")).toBe(true);
    expect(await readFile(join(root, "occupied-reference.md"), "utf8")).toBe("[target](occupied-renamed.md)\n");
    expect(await readFile(join(root, "occupied-target.md"), "utf8")).toBe("new occupant");

    await post("/file/create", { name: "dep-target.md", body: "target" });
    await post("/file/create", { name: "dep-a.md", body: "[target](dep-target.md)\n" });
    await post("/file/create", { name: "dep-z.md", body: "[a](dep-a.md)\n" });
    await post("/move", { path: "dep-a.md", parentPath: "archive" });
    const dependentMoveReceipt = (await latest()).receipt!;
    expect(await readFile(join(root, "archive/dep-a.md"), "utf8")).toBe("[target](../dep-target.md)\n");
    expect(await readFile(join(root, "dep-z.md"), "utf8")).toBe("[a](archive/dep-a.md)\n");
    await post("/file/create", { name: "dep-a.md", body: "new occupant" });
    const dependentMoveUndo = await undo(dependentMoveReceipt.id);
    expect(dependentMoveUndo.conflicts.some((entry) => entry.reason?.includes("occupied"))).toBe(true);
    expect(await readFile(join(root, "dep-z.md"), "utf8")).toBe("[a](archive/dep-a.md)\n");
    expect(await readFile(join(root, "dep-a.md"), "utf8")).toBe("new occupant");

    const sourceA = OriItemSchema.parse(await (await post("/file/create", { name: "source-a.txt", body: "A" })).json());
    const sourceB = OriItemSchema.parse(await (await post("/file/create", { name: "source-b.txt", body: "B" })).json());
    const moveWithLinksResponse = await post("/move-and-leave-links", { paths: [sourceA.path, sourceB.path], parentPath: "archive" });
    expect(moveWithLinksResponse.status).toBe(200);
    const moveWithLinks = OriMoveItemsResultSchema.parse(await moveWithLinksResponse.json());
    const moveWithLinksReceipt = (await latest()).receipt!;
    expect((await application.dependencies.repository.getItem(sourceA.path))?.targetPath).toBe(moveWithLinks.results[0]?.item.path);
    const undoMoveWithLinks = await undo(moveWithLinksReceipt.id);
    expect(undoMoveWithLinks.conflicts).toEqual([]);
    expect(await readFile(join(root, sourceA.path), "utf8")).toBe("A");
    expect(await readFile(join(root, sourceB.path), "utf8")).toBe("B");

    const blankTextItem = OriItemListSchema.parse(await (await post("/file/create-many", { texts: [""] })).json()).items[0]!;
    const blankContent = await application.dependencies.repository.getContent(blankTextItem.path);
    expect(blankContent.body?.trim()).toBe("");
    expect((await post("/file/replace-blank", {
      path: blankTextItem.path,
      baseVersion: "stale-version",
      directoryPath: "",
      type: "todo",
      title: "Stale replacement",
      asOf: "2026-10-10",
      timeZone: "UTC",
    })).status).toBe(409);
    expect(await application.dependencies.repository.getStorage(blankTextItem.path)).not.toBeNull();
    const failedReplacement = await post("/file/replace-blank", {
      path: blankTextItem.path,
      baseVersion: blankContent.contentHash,
      directoryPath: "",
      type: "folder",
      name: ".ori",
      asOf: "2026-10-10",
      timeZone: "UTC",
    });
    expect(failedReplacement.status).toBe(400);
    expect(await application.dependencies.repository.getStorage(blankTextItem.path)).not.toBeNull();
    const replacementResponse = await post("/file/replace-blank", {
      path: blankTextItem.path,
      baseVersion: blankContent.contentHash,
      directoryPath: "",
      type: "todo",
      title: "Generated task",
      asOf: "2026-10-10",
      timeZone: "UTC",
    });
    expect(replacementResponse.status).toBe(200);
    const replacementTodo = OriItemSchema.parse(await replacementResponse.json());
    const replaceReceipt = (await latest()).receipt!;
    expect(await application.dependencies.repository.getStorage(blankTextItem.path)).toBeNull();
    const undoReplacement = await undo(replaceReceipt.id);
    expect(undoReplacement.conflicts).toEqual([]);
    expect(await application.dependencies.repository.getStorage(blankTextItem.path)).not.toBeNull();
    expect(await application.dependencies.repository.getStorage(replacementTodo.path)).toBeNull();
    const redoReplacement = await redo(undoReplacement.nextReceipt!.id);
    expect(redoReplacement.conflicts).toEqual([]);
    expect(await application.dependencies.repository.getStorage(blankTextItem.path)).toBeNull();
    expect(await application.dependencies.repository.getStorage(replacementTodo.path)).not.toBeNull();

    const replaceBlankAs = async (choice: Record<string, unknown>) => {
      const textItem = OriItemListSchema.parse(await (await post("/file/create-many", { texts: [""] })).json()).items[0]!;
      const originalIndex = (await application.dependencies.repository.listChildren("")).findIndex((entry) => entry.path === textItem.path);
      const source = await application.dependencies.repository.getContent(textItem.path);
      if (!source.contentHash) throw new Error("Blank text item hash is unavailable");
      const response = await post("/file/replace-blank", {
        path: textItem.path,
        baseVersion: source.contentHash,
        directoryPath: "",
        asOf: "2026-10-10",
        timeZone: "UTC",
        ...choice,
      });
      expect(response.status).toBe(200);
      const item = OriItemSchema.parse(await response.json());
      const receipt = (await latest()).receipt!;
      const replacementIndex = (await application.dependencies.repository.listChildren("")).findIndex((entry) => entry.path === item.path);
      expect(replacementIndex).toBe(originalIndex);
      expect((await undo(receipt.id)).conflicts).toEqual([]);
      expect(await application.dependencies.repository.getStorage(textItem.path)).not.toBeNull();
      expect(await application.dependencies.repository.getStorage(item.path)).toBeNull();
      return item;
    };
    const replacedFile = await replaceBlankAs({ type: "file", name: "replacement.txt" });
    expect(replacedFile.entryKind).toBe("file");
    const replacedNote = await replaceBlankAs({ type: "md", name: "replacement-note" });
    expect(replacedNote.path).toBe("replacement-note.md");
    const replacedFolder = await replaceBlankAs({ type: "folder", name: "Replacement folder" });
    expect(replacedFolder.entryKind).toBe("directory");
    const replacedQuery = await replaceBlankAs({ type: "query", title: "Replacement query" });
    expect(replacedQuery).toMatchObject({ type: "folder", frontmatter: { query: "" } });
    const replacedSymlink = await replaceBlankAs({ type: "symlink", targetPath: "link-target.md" });
    expect(replacedSymlink.targetPath).toBe("link-target.md");
    const replacedSessionLink = await replaceBlankAs({
      type: "provider-link",
      title: "Session link",
      uri: "opencode://session/ses_replacement",
    });
    expect(replacedSessionLink.link?.uri).toBe("opencode://session/ses_replacement");

    await mkdir(join(root, "redo-notes"));
    await post("/file/create", { name: "redo-link-target.txt", body: "original target" });
    const redoLinkTextItem = OriItemListSchema.parse(await (await post("/file/create-many", { parentPath: "redo-notes", texts: [""] })).json()).items[0]!;
    const redoLinkSource = await application.dependencies.repository.getContent(redoLinkTextItem.path);
    if (!redoLinkSource.contentHash) throw new Error("Blank symlink text item hash is unavailable");
    const redoLinkResponse = await post("/file/replace-blank", {
      path: redoLinkTextItem.path,
      baseVersion: redoLinkSource.contentHash,
      directoryPath: "redo-notes",
      asOf: "2026-10-10",
      timeZone: "UTC",
      type: "symlink",
      targetPath: "redo-link-target.txt",
    });
    expect(redoLinkResponse.status).toBe(200);
    const redoLinkItem = OriItemSchema.parse(await redoLinkResponse.json());
    const redoLinkReceipt = (await latest()).receipt!;
    const undoRedoLink = await undo(redoLinkReceipt.id);
    expect(undoRedoLink.conflicts).toEqual([]);
    expect(await application.dependencies.repository.getStorage(redoLinkTextItem.path)).not.toBeNull();
    expect(await application.dependencies.repository.getStorage(redoLinkItem.path)).toBeNull();
    const redoSymlinkResult = await redo(undoRedoLink.nextReceipt!.id);
    expect(redoSymlinkResult.conflicts).toEqual([]);
    expect((await lstat(join(root, redoLinkItem.path))).isSymbolicLink()).toBe(true);
    expect(await readlink(join(root, redoLinkItem.path))).toBe("../redo-link-target.txt");
    expect(await realpath(join(root, redoLinkItem.path))).toBe(join(root, "redo-link-target.txt"));
    expect(await readFile(join(root, "redo-link-target.txt"), "utf8")).toBe("original target");
    expect(await application.dependencies.repository.getStorage(redoLinkTextItem.path)).toBeNull();

    const shiftA = OriItemListSchema.parse(await (await post("/file/create-many", { texts: ["## Heading"] })).json()).items[0]!;
    const shiftB = OriItemListSchema.parse(await (await post("/file/create-many", { texts: ["plain"] })).json()).items[0]!;
    const shiftBlank = OriItemListSchema.parse(await (await post("/file/create-many", { texts: ["   "] })).json()).items[0]!;
    const shiftStale = OriItemListSchema.parse(await (await post("/file/create-many", { texts: ["unchanged"] })).json()).items[0]!;
    const versions = await Promise.all([shiftA, shiftB, shiftBlank, shiftStale].map((item) => application.dependencies.repository.getContent(item.path)));
    const versionFor = (index: number): string => {
      const version = versions[index]?.contentHash;
      if (!version) throw new Error("Text item content hash is unavailable");
      return version;
    };
    const shiftedResponse = await post("/file/shift-many", {
      direction: "indent",
      entries: [
        { path: shiftA.path, expectedHash: versionFor(0) },
        { path: shiftB.path, expectedHash: versionFor(1) },
        { path: shiftBlank.path, expectedHash: versionFor(2) },
        { path: shiftStale.path, expectedHash: "stale-version" },
      ],
    });
    expect(shiftedResponse.status).toBe(200);
    const shifted = OriFileShiftManyResultSchema.parse(await shiftedResponse.json());
    expect(shifted.changedPaths).toEqual([shiftA.path, shiftB.path]);
    expect(shifted.skippedPaths).toEqual([shiftBlank.path]);
    expect(shifted.failures.map((failure) => failure.path)).toEqual([shiftStale.path]);
    const shiftReceipt = (await latest()).receipt!;
    expect(textItemEditorText((await application.dependencies.repository.getContent(shiftA.path)).body ?? "")).toBe("### Heading");
    expect(textItemEditorText((await application.dependencies.repository.getContent(shiftB.path)).body ?? "")).toBe("- plain");
    expect((await undo(shiftReceipt.id)).conflicts).toEqual([]);
    expect(textItemEditorText((await application.dependencies.repository.getContent(shiftA.path)).body ?? "")).toBe("## Heading");
    expect(textItemEditorText((await application.dependencies.repository.getContent(shiftB.path)).body ?? "")).toBe("plain");

    const convertDone = OriItemListSchema.parse(await (await post("/file/create-many", { texts: ["## [x] Finish"] })).json()).items[0]!;
    const convertReady = OriItemListSchema.parse(await (await post("/file/create-many", { texts: ["- Next step"] })).json()).items[0]!;
    const convertBlank = OriItemListSchema.parse(await (await post("/file/create-many", { texts: ["   "] })).json()).items[0]!;
    const convertEntries = await Promise.all([convertDone, convertReady, convertBlank].map(async (item) => {
      const content = await application.dependencies.repository.getContent(item.path);
      if (!content.contentHash) throw new Error("Text item content hash is unavailable");
      return { path: item.path, expectedHash: content.contentHash };
    }));
    const conversionResponse = await post("/file/convert-to-todos", { entries: convertEntries, asOf: "2026-10-10" });
    expect(conversionResponse.status).toBe(200);
    const conversion = OriFileConvertToTodosResultSchema.parse(await conversionResponse.json());
    expect(conversion.converted.map((entry) => entry.path)).toEqual([convertDone.path, convertReady.path]);
    expect(conversion.skippedPaths).toEqual([convertBlank.path]);
    expect(conversion.failures).toEqual([]);
    const conversionReceipt = (await latest()).receipt!;
    expect((await application.dependencies.repository.getItem(conversion.converted[0]!.todoPath))?.frontmatter.status).toBe("done");
    expect((await application.dependencies.repository.getItem(conversion.converted[1]!.todoPath))?.frontmatter.status).toBe("ready");
    expect((await undo(conversionReceipt.id)).conflicts).toEqual([]);
    expect(await application.dependencies.repository.getStorage(convertDone.path)).not.toBeNull();
    expect(await application.dependencies.repository.getStorage(convertReady.path)).not.toBeNull();
    expect(await application.dependencies.repository.getStorage(conversion.converted[0]!.todoPath)).toBeNull();

    expect((await post("/fs/write", { path: created.path, content: "client edit" })).status).toBe(200);
    const externallyChangedReceipt = (await latest()).receipt!;
    const replacement = join(root, "replacement.txt");
    await writeFile(replacement, "outside edit");
    await rename(replacement, join(root, created.path));
    const externalConflict = await undo(externallyChangedReceipt.id);
    expect(externalConflict.applied).toEqual([]);
    expect(externalConflict.conflicts).toHaveLength(1);
    expect(await readFile(join(root, created.path), "utf8")).toBe("outside edit");

    const todoA = OriTodoSchema.parse(await (await post("/todo/create", { title: "First" })).json());
    const todoB = OriTodoSchema.parse(await (await post("/todo/create", { title: "Second" })).json());
    const reviewTodo = OriTodoSchema.parse(await (await post("/todo/create", { title: "Review state", status: "in-progress" })).json());
    const reviewCreateReceipt = (await latest()).receipt;
    const reviewMetadata = await readFile(join(root, reviewTodo.path, ".ori.json"), "utf8");
    const reviewResponse = await post("/todo/update", { path: reviewTodo.path, patch: { status: "review" } });
    expect(reviewResponse.status).toBe(200);
    expect(OriTodoSchema.parse(await reviewResponse.json()).review?.ask).toBe("Review");
    const reviewReceipt = (await latest()).receipt!;
    const reviewUndo = await undo(reviewReceipt.id);
    expect(reviewUndo.applied).toContain(`${reviewTodo.path}:review`);
    expect(reviewUndo.applied).toContain(`${reviewTodo.path}:status`);
    expect((await (await post("/todo/get", { path: reviewTodo.path })).json()).review).toBeNull();
    const redoneReview = await redo(reviewUndo.nextReceipt!.id);
    expect((await (await post("/todo/get", { path: reviewTodo.path })).json()).review.ask).toBe("Review");
    const assignmentResponse = await post("/todo/assign", { path: reviewTodo.path, assignee: "opencode://session/ses_reviewsession" });
    expect(assignmentResponse.status).toBe(200);
    const assignmentReceipt = (await latest()).receipt!;
    const systemLog = OriTodoLogListResultSchema.parse(await (await post("/todo/logs/list", { path: reviewTodo.path })).json()).entries[0]!;
    const undoneAssignment = await undo(assignmentReceipt.id);
    expect(undoneAssignment.residualEffects).toContain("The assignment log entry remains after undo");
    expect(undoneAssignment.applied.some((effect) => effect === "comment")).toBe(false);
    expect(await application.dependencies.repository.getStorage(systemLog.path)).not.toBeNull();
    const userLog = OriTodoLogEntrySchema.parse(await (await post("/todo/logs/append", { path: reviewTodo.path, body: "User note" })).json());
    const userLogReceipt = (await latest()).receipt!;
    expect((await undo(userLogReceipt.id)).applied).toContain("comment");
    expect(await application.dependencies.repository.getStorage(userLog.path)).toBeNull();
    expect(await application.dependencies.repository.getStorage(systemLog.path)).not.toBeNull();
    await undo(redoneReview.nextReceipt!.id);
    expect(await readFile(join(root, reviewTodo.path, ".ori.json"), "utf8")).toBe(reviewMetadata);
    const undoneTodoCreation = await undo(reviewCreateReceipt!.id);
    expect(undoneTodoCreation.conflicts).toEqual([]);
    expect((await application.dependencies.trash.list()).entries.some((entry) => entry.originalPath === reviewTodo.path)).toBe(true);
    const completionResponse = await post("/todo/complete-many", {
      paths: [todoA.path, todoB.path],
      completed: true,
      asOf: "2026-10-10",
    });
    expect(completionResponse.status).toBe(200);
    const completionReceipt = (await latest()).receipt!;
    await application.dependencies.mutations.updateTodo(todoA.path, { status: "ready" });
    const partial = await undo(completionReceipt.id);
    expect(partial.applied).toEqual([`${todoB.path}:completedAt`, `${todoB.path}:status`]);
    expect(partial.conflicts.map(({ effect }) => effect)).toEqual([`${todoA.path}:completedAt`, `${todoA.path}:status`]);
    expect(partial.retryable).toBe(false);
    expect(await readFile(join(root, created.path), "utf8")).toBe("outside edit");

    const foreign = await postFor("another-client", "/history/undo", { receiptId: completionReceipt.id });
    expect(foreign.status).toBe(404);

    const removable = OriItemSchema.parse(await (await post("/file/create", { name: "history-remove.txt", body: "restore me" })).json());
    const removed = OriRemoveResultSchema.parse(await (await post("/remove", { paths: [removable.path] })).json());
    const removeReceipt = (await latest()).receipt!;
    const undoRemoval = await undo(removeReceipt.id);
    expect(undoRemoval.conflicts).toEqual([]);
    expect(await readFile(join(root, removable.path), "utf8")).toBe("restore me");
    expect((await application.dependencies.trash.list()).entries.map((entry) => entry.id)).not.toContain(removed.records[0]!.id);

    const removalResponse = await post("/remove", { paths: [created.path] });
    expect(removalResponse.status).toBe(200);
    const removal = OriRemoveResultSchema.parse(await removalResponse.json());
    const trashId = removal.records[0]!.id;
    const listing = OriTrashListResultSchema.parse(await (await post("/trash/list")).json());
    expect(listing.entries.some((entry) => entry.id === trashId)).toBe(true);
    expect(OriTrashPreviewSchema.parse(await (await post("/trash/preview", { id: trashId })).json()).kind).toBe("text");
    const restored = OriTrashRestoreResultSchema.parse(await (await post("/trash/restore", { ids: [trashId] })).json());
    expect(restored.results[0]?.path).toBe(created.path);
    expect(await readFile(join(root, created.path), "utf8")).toBe("outside edit");

    const permanentRemoval = OriRemoveResultSchema.parse(await (await post("/remove", { paths: [created.path] })).json());
    const permanentId = permanentRemoval.records[0]!.id;
    const deleted = OriTrashDeleteResultSchema.parse(await (await post("/trash/delete-permanently", { ids: [permanentId] })).json());
    expect(deleted.results[0]?.id).toBe(permanentId);
    const removalReceipt = (await latest()).receipt!;
    const deleteConflict = await undo(removalReceipt.id);
    expect(deleteConflict.conflicts[0]?.reason).toContain("permanently deleted");

    const cutItem = OriItemSchema.parse(await (await post("/file/create", { name: "cut.txt", body: "cut identity" })).json());
    const cutResult = OriRemoveResultSchema.parse(await (await post("/remove", { paths: [cutItem.path], command: "Cut" })).json());
    const cutId = cutResult.records[0]!.id;
    const cutReceipt = (await latest()).receipt!;
    const pasteResult = await post("/trash/paste-cut", { id: cutId, placement: { parentPath: "archive" } });
    expect(pasteResult.status).toBe(200);
    const pasted = OriTrashPasteCutResultSchema.parse(await pasteResult.json());
    const pasteReceipt = (await latest()).receipt!;
    const undoPaste = await undo(pasteReceipt.id);
    expect((await application.dependencies.trash.list()).entries.map((entry) => entry.id)).toContain(cutId);
    const undoCut = await undo(cutReceipt.id);
    expect(await readFile(join(root, cutItem.path), "utf8")).toBe("cut identity");
    const redoCut = await redo(undoCut.nextReceipt!.id);
    expect((await application.dependencies.trash.list()).entries.map((entry) => entry.id)).toContain(cutId);
    await redo(undoPaste.nextReceipt!.id);
    expect(await readFile(join(root, pasted.path), "utf8")).toBe("cut identity");
    expect(await readFile(join(root, cutItem.path)).then(() => true, () => false)).toBe(false);
    expect((await application.dependencies.trash.list()).entries.map((entry) => entry.id)).not.toContain(cutId);
    expect(redoCut.applied.length).toBeGreaterThan(0);

    const multiCutA = OriItemSchema.parse(await (await post("/file/create", { name: "multi-cut-a.txt", body: "A" })).json());
    const multiCutB = OriItemSchema.parse(await (await post("/file/create", { name: "multi-cut-b.txt", body: "B" })).json());
    const multiCut = OriRemoveResultSchema.parse(await (await post("/remove", { paths: [multiCutA.path, multiCutB.path], command: "Cut" })).json());
    await post("/file/create", { parentPath: "archive", name: "multi-cut-b.txt", body: "existing" });
    const pasteMany = OriTrashPasteCutManyResultSchema.parse(await (await post("/trash/paste-cut-many", {
      entries: [
        { id: permanentId },
        { id: multiCut.records[1]!.id },
        { id: multiCut.records[0]!.id },
      ],
      placement: { parentPath: "archive" },
    })).json());
    expect(pasteMany.results.map((entry) => entry.id)).toEqual([multiCut.records[1]!.id, multiCut.records[0]!.id]);
    expect(pasteMany.failures.map((failure) => failure.id)).toEqual([permanentId]);
    expect(pasteMany.results.map((entry) => entry.path)).toEqual(["archive/multi-cut-b-2.txt", "archive/multi-cut-a.txt"]);
    const pastedPaths = new Set(pasteMany.results.map((entry) => entry.path));
    expect((await application.dependencies.repository.listChildren("archive")).map((entry) => entry.path).filter((path) => pastedPaths.has(path))).toEqual(pasteMany.results.map((entry) => entry.path));
    const pasteManyReceipt = (await latest()).receipt!;
    const undoPasteMany = await undo(pasteManyReceipt.id);
    expect(undoPasteMany.conflicts).toEqual([]);
    const multiTrashIds = (await application.dependencies.trash.list()).entries.map((entry) => entry.id);
    expect(multiTrashIds).toContain(multiCut.records[0]!.id);
    expect(multiTrashIds).toContain(multiCut.records[1]!.id);

    const headingOne = OriItemListSchema.parse(await (await post("/file/create-many", { texts: ["# One"] })).json()).items[0]!;
    const headingTwo = OriItemListSchema.parse(await (await post("/file/create-many", { texts: ["# Two"] })).json()).items[0]!;
    const headingPaste = OriItemListSchema.parse(await (await post("/paste", {
      parentPath: "archive",
      items: [
        { kind: "heading-link", directoryPath: "", entryPath: headingOne.path, text: "One" },
        { kind: "heading-link", directoryPath: "", entryPath: headingTwo.path, text: "Two" },
      ],
    })).json());
    expect(headingPaste.items).toHaveLength(2);
    expect(headingPaste.items.map((item) => item.link?.target?.kind)).toEqual(["ori-heading", "ori-heading"]);
    const headingPasteReceipt = (await latest()).receipt!;
    expect((await undo(headingPasteReceipt.id)).conflicts).toEqual([]);
    for (const item of headingPaste.items) expect(await application.dependencies.repository.getStorage(item.path)).toBeNull();
    expect(await application.dependencies.repository.getStorage(headingOne.path)).not.toBeNull();

    const scheduledA = OriTodoSchema.parse(await (await post("/todo/create", { title: "Schedule A" })).json());
    const scheduledB = OriTodoSchema.parse(await (await post("/todo/create", { title: "Schedule B" })).json());
    const scheduleMany = await post("/todo/schedule-many", { paths: [scheduledA.path, scheduledB.path], action: "tomorrow", asOf: "2026-10-10" });
    expect(scheduleMany.status).toBe(200);
    const scheduledResults = OriTodoScheduleManyResultSchema.parse(await scheduleMany.json());
    expect(scheduledResults.results.map((result) => result.todo.schedule?.by)).toEqual(["2026-10-11", "2026-10-11"]);
    const scheduleReceipt = (await latest()).receipt!;
    const undoScheduleMany = await undo(scheduleReceipt.id);
    expect(undoScheduleMany.conflicts).toEqual([]);
    expect((await (await post("/todo/get", { path: scheduledA.path })).json()).schedule).toBeNull();
    const laterMany = await post("/todo/schedule-many", { paths: [scheduledA.path, "missing-schedule-target", scheduledB.path], action: "later", asOf: "2026-10-10" });
    expect(laterMany.status).toBe(200);
    const laterResults = OriTodoScheduleManyResultSchema.parse(await laterMany.json());
    expect(laterResults.results.map((result) => result.days)).toEqual([2, 2]);
    expect(laterResults.failures.map((failure) => failure.path)).toEqual(["missing-schedule-target"]);
    const laterReceipt = (await latest()).receipt!;
    expect((await undo(laterReceipt.id)).conflicts).toEqual([]);
    expect((await (await post("/todo/get", { path: scheduledB.path })).json()).schedule).toBeNull();
    await post("/todo/schedule-many", { paths: [scheduledA.path, scheduledB.path], action: "today", asOf: "2026-10-10" });
    const clearMany = await post("/todo/update-many", { paths: [scheduledA.path, scheduledB.path], patch: { schedule: null } });
    expect(clearMany.status).toBe(200);
    expect(OriTodoUpdateManyResultSchema.parse(await clearMany.json()).results.map((todo) => todo.schedule)).toEqual([null, null]);
    expect((await undo((await latest()).receipt!.id)).conflicts).toEqual([]);
    expect((await (await post("/todo/get", { path: scheduledB.path })).json()).schedule).toEqual({ from: "2026-10-10", by: "2026-10-10" });

    const manualQuery = OriItemSchema.parse(await (await post("/query/create", { parentPath: "", title: "Manual order", fields: { query: "type:file" } })).json());
    const queryMetadataPath = `${manualQuery.path}/.ori.json`;
    const queryMetadata = parseDirectoryMetadata(await readFile(join(root, queryMetadataPath), "utf8"));
    queryMetadata.order = [`/${created.path}`];
    await application.dependencies.mutations.updateFileContent({ path: queryMetadataPath, body: serializeDirectoryMetadata(queryMetadata) });
    expect((await post("/query/order/clear", { path: manualQuery.path })).status).toBe(200);
    const clearOrderReceipt = (await latest()).receipt!;
    expect(parseDirectoryMetadata(await readFile(join(root, queryMetadataPath), "utf8")).order).toEqual([]);
    expect((await undo(clearOrderReceipt.id)).conflicts).toEqual([]);
    expect(parseDirectoryMetadata(await readFile(join(root, queryMetadataPath), "utf8")).order).toEqual([`/${created.path}`]);
  } finally {
    await application.dispose();
    await rm(root, { recursive: true, force: true });
  }
}, 30_000);
