import { expect, test } from "bun:test";
import { existsSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { ZodTypeAny } from "zod";
import { z } from "zod";
import * as contracts from "../contracts";
import { SHARED_TABLE_ROUTES } from "../routes";
import { OriViewStateSchema } from "../view-state";
import { RustEngine } from "./engine";
import { nativeLibraryPath } from "./native-library";

const available = existsSync(nativeLibraryPath());

// The Rust route table (`core/ori-host/src/routes.rs`) is the one the iOS app serves from; the server's Rust routes must be a subset of it.
test.skipIf(!available)("every route the server answers from the Rust engine is in the shared route table", async () => {
  const engine = RustEngine.open(mkdtempSync(join(tmpdir(), "ori-routes-")));
  const shared = new Set(await engine.call<string[]>("routes"));
  expect([...SHARED_TABLE_ROUTES].filter((route) => !shared.has(route))).toEqual([]);
});

const schemas: Record<string, ZodTypeAny> = {
  "/list": contracts.OriDirectorySchema,
  "/get": contracts.OriItemSchema,
  "/search": contracts.OriItemListSchema,
  "/query/evaluate": contracts.OriItemListSchema,
  "/query/get": contracts.OriQueryResultSchema,
  "/todo/statuses": contracts.OriTodoStatusesSchema,
  "/index/status": contracts.OriIndexStatusSchema,
  "/index/refresh": contracts.OriIndexStatusSchema,
  "/index/rebuild": contracts.OriIndexStatusSchema,
  "/changes/poll": contracts.OriChangesPollResultSchema,
  "/config": contracts.OriBaseConfigSchema,
  "/view-state": OriViewStateSchema,
  "/history/open": contracts.OriHistorySessionSchema,
  "/history/close": contracts.OriHistorySessionSchema,
  "/history/latest": contracts.OriHistoryLatestSchema,
  "/history/undo": contracts.OriHistoryResultSchema,
  "/history/redo": contracts.OriHistoryResultSchema,
  "/history/release": contracts.OriHistorySessionSchema,
  "/todo/create": contracts.OriTodoSchema,
  "/todo/update": contracts.OriTodoSchema,
  "/todo/update-many": contracts.OriTodoUpdateManyResultSchema,
  "/todo/complete": contracts.OriTodoCompleteResultSchema,
  "/todo/complete-many": contracts.OriCompleteTodosResultSchema,
  "/todo/schedule-later": contracts.OriTodoScheduleLaterResultSchema,
  "/todo/schedule-many": contracts.OriTodoScheduleManyResultSchema,
  "/comments/add": contracts.OriCommentSchema,
  "/comments/update": contracts.OriCommentSchema,
  "/file/create": contracts.OriItemSchema,
  "/file/create-many": contracts.OriItemListSchema,
  "/directory/create": contracts.OriItemSchema,
  "/symlink/create": contracts.OriItemSchema,
  "/query/create": contracts.OriItemSchema,
  "/move": contracts.OriMoveItemResultSchema,
  "/move-many": contracts.OriMoveItemsResultSchema,
  "/copy": contracts.OriItemSchema,
  "/paste": contracts.OriItemListSchema,
  "/rename": contracts.OriRenameItemResultSchema,
  "/remove": contracts.OriRemoveResultSchema,
  "/reorder": contracts.OriItemSchema,
  "/reorder-many": contracts.OriReorderItemsResultSchema,
  "/display/set": z.object({ paths: z.array(z.string()) }),
  "/display/set-default": z.object({ path: z.string() }),
  "/trash/list": contracts.OriTrashListResultSchema,
  "/trash/restore": contracts.OriTrashRestoreResultSchema,
  "/trash/delete-permanently": contracts.OriTrashDeleteResultSchema,
  "/trash/paste-cut": contracts.OriTrashPasteCutResultSchema,
  "/trash/paste-cut-many": contracts.OriTrashPasteCutManyResultSchema,
  "/fs/write": contracts.OriItemSchema,
  "/fs/read": contracts.OriItemContentSchema,
  "/todo/get": contracts.OriTodoSchema,
  "/comments/list": contracts.OriCommentListResultSchema,
  "/comments/get": contracts.OriCommentSchema,
  "/settings/update": contracts.OriBaseConfigSchema,
  "/view-state/update": OriViewStateSchema,
  "/opened": contracts.OriOpenedResultSchema,
  "/listing/update": contracts.OriItemSchema,
  "/field-order/set": contracts.OriItemSchema,
  "/query/remove": contracts.OriItemSchema,
  "/query/order/clear": contracts.OriItemSchema,
  "/move-and-leave-links": contracts.OriMoveItemsResultSchema,
  "/move-and-link": contracts.OriMoveAndLinkResultSchema,
  "/file/shift-many": contracts.OriFileShiftManyResultSchema,
  "/facets": contracts.OriFacetsResultSchema,
  "/trash/preview": contracts.OriTrashPreviewSchema,
  "/document/read": contracts.OriDocumentSchema,
  "/document/write": contracts.OriDocumentSchema,
  "/document/patch": contracts.OriDocumentSchema,
  "/file/replace-blank": contracts.OriItemSchema,
  "/file/convert-to-todos": contracts.OriFileConvertToTodosResultSchema,
  "/view/drop": contracts.OriViewDropResultSchema,
  "/view/remove": contracts.OriViewRemoveResultSchema,
  "/view/move": contracts.OriViewMoveResultSchema,
  "/decision/create": contracts.OriItemSchema,
  "/decision/update": contracts.OriItemSchema,
};

// One sample request per route, over a scratch workspace; each answer must parse with the schema the server's route documents.
test.skipIf(!available)("every route in the shared table answers with the contract's schema", async () => {
  const engine = RustEngine.open(mkdtempSync(join(tmpdir(), "ori-contract-")));
  const shared = await engine.call<string[]>("routes");
  const seen = new Set<string>();
  const post = async (route: string, body: object = {}) => {
    const answer = await engine.call<unknown>("route", { path: route, body, client: "test" });
    expect(answer, `${route} is served`).not.toBeNull();
    const parsed = schemas[route]!.safeParse(answer);
    expect(parsed.success ? null : JSON.stringify(parsed.error.issues.slice(0, 3)), route).toBeNull();
    seen.add(route);
    return answer as any;
  };
  const when = { asOf: "2026-11-27", timeZone: "America/Toronto" };

  const inbox = (await post("/directory/create", { parentPath: "", title: "Inbox" })).path as string;
  const other = (await post("/directory/create", { parentPath: "", title: "Other" })).path as string;
  const todo = (await post("/todo/create", { parentPath: inbox, title: "Buy milk", ...when })).path as string;
  const second = (await post("/todo/create", { parentPath: inbox, title: "Second", ...when })).path as string;
  const note = (await post("/file/create", { parentPath: inbox, name: "note.md", body: "hello\n" })).path as string;
  const [text] = (await post("/file/create-many", { parentPath: inbox, texts: ["a text item"] })).items;
  await post("/symlink/create", { parentPath: other, targetPath: inbox });
  const query = (await post("/query/create", { parentPath: other, title: "Open todos", fields: { query: "type:todo" } })).path as string;
  const comment = await post("/comments/add", { path: todo, body: "A comment\n", summary: "Note" });
  await post("/comments/update", { path: comment.path, body: "Edited" });
  await post("/comments/list", { path: todo, limit: 5 });
  await post("/comments/get", { path: comment.path });
  await post("/todo/update", { path: todo, patch: { next: "later" }, ...when });
  const typed = await post("/todo/update", { path: second, patch: { schedule: { from: "fri", by: "12 dec 2026" } }, ...when });
  expect(typed.schedule).toEqual({ from: "2026-12-04", by: "2026-12-12" });
  await post("/todo/get", { path: todo });
  await post("/todo/update-many", { paths: [todo, second], patch: { status: "ready" }, ...when });
  await post("/todo/complete", { path: todo, completed: true, ...when });
  await post("/todo/complete-many", { paths: [todo, second], completed: false, ...when });
  await post("/todo/schedule-later", { path: second, ...when });
  await post("/todo/schedule-many", { paths: [todo], action: "tomorrow", ...when });
  await post("/history/open");
  const latest = await post("/history/latest");
  const undone = await post("/history/undo", { receiptId: latest.receipt.id });
  await post("/history/redo", { receiptId: undone.nextReceipt.id });
  await post("/history/release", { receiptIds: [latest.receipt.id] });
  await post("/history/close");
  await post("/list", { path: inbox, includeHidden: true, ...when });
  await post("/get", { path: todo });
  await post("/opened", { path: note, device: "test" });
  expect((await post("/query/evaluate", { expression: "type:document openedAt>=2026-01-01", ...when })).items.map((item: { path: string }) => item.path)).toEqual([note]);
  await post("/search", { query: "milk", limit: 5 });
  await post("/query/evaluate", { expression: "type:todo", ...when });
  await post("/query/get", { path: query, ...when });
  await post("/todo/statuses");
  await post("/index/status");
  await post("/index/refresh");
  await post("/index/rebuild");
  await post("/changes/poll", { after: 0 });
  await post("/config");
  await post("/settings/update", { patch: { favourites: [inbox] } });
  await post("/view-state/update", { entries: [{ hostKind: "directory", hostPath: inbox, path: todo, expanded: true }], metadata: [{ path: todo, expanded: false }] });
  await post("/listing/update", { path: inbox, field: "sort", value: "-title" });
  await post("/field-order/set", { path: todo, names: ["status", "owner"] });
  await post("/query/order/clear", { path: query });
  await post("/query/remove", { path: query });
  await post("/view-state");
  const moved = await post("/move", { path: note, parentPath: other });
  await post("/move-many", { paths: [moved.item.path], parentPath: inbox });
  await post("/copy", { path: second, parentPath: other });
  await post("/paste", { parentPath: other, items: [{ kind: "text", text: "pasted" }] });
  await post("/rename", { path: second, title: "Renamed" });
  await post("/reorder", { hostKind: "listing", hostPath: inbox, path: todo, position: "top" });
  await post("/reorder-many", { hostKind: "listing", hostPath: inbox, paths: [todo, text.path], position: "end" });
  await post("/display/set", { paths: [text.path], display: "file" });
  await post("/display/set-default", { path: inbox, display: "content" });
  await post("/fs/write", { path: `${inbox}/note.md`, content: "edited\n" });
  await post("/fs/read", { path: `${inbox}/note.md` });
  await post("/facets", when);
  const left = (await post("/file/create", { parentPath: inbox, name: "left.md", body: "x\n" })).path as string;
  await post("/move-and-leave-links", { paths: [left], parentPath: other });
  const right = (await post("/file/create", { parentPath: inbox, name: "right.md", body: "y\n" })).path as string;
  await post("/move-and-link", { parentPath: other, items: [{ kind: "move", path: right }, { paste: "link", path: inbox }] });
  const [shiftable] = (await post("/file/create-many", { parentPath: inbox, texts: ["shift me"] })).items;
  const read = await post("/fs/read", { path: shiftable.path });
  await post("/file/shift-many", { entries: [{ path: shiftable.path, expectedHash: read.contentHash }], direction: "indent" });
  const document = await post("/document/read", { path: other });
  expect(document.content).toContain(`<symlink path="${other}/${inbox}" target="${inbox}" />`);
  const written = await post("/document/write", { path: other, content: `new text\n${document.content}\n<todo title="From a document" status="active" />` });
  expect(written.content.split("\n")[0]).toBe("new text");
  expect(written.content).toContain('title="From a document" status="active"');
  const patched = await post("/document/patch", { path: other, changes: [{ oldText: "new text", newText: "patched text" }] });
  expect(patched.content.split("\n")[0]).toBe("patched text");
  const [blank] = (await post("/file/create-many", { parentPath: inbox, texts: [""] })).items;
  const blankRead = await post("/fs/read", { path: blank.path });
  const replaced = await post("/file/replace-blank", { path: blank.path, baseVersion: blankRead.contentHash, directoryPath: inbox, type: "folder", name: "Replaced", ...when });
  expect(replaced.path).toBe(`${inbox}/Replaced`);
  const [task] = (await post("/file/create-many", { parentPath: inbox, texts: ["- [x] buy bread"] })).items;
  const taskRead = await post("/fs/read", { path: task.path });
  const converted = await post("/file/convert-to-todos", { entries: [{ path: task.path, expectedHash: taskRead.contentHash }], ...when });
  expect(converted.converted).toHaveLength(1);
  const dropped = await post("/view/drop", { paths: [todo, todo], group: { field: "status", key: "active" }, hostKind: "listing", hostPath: inbox, position: "end", ...when });
  expect(dropped.paths).toEqual([todo]);
  expect((await post("/get", { path: todo })).frontmatter.status).toBe("active");
  const active = (await post("/query/create", { parentPath: other, title: "Active", fields: { query: "type:todo status:active" } })).path as string;
  expect((await post("/view/remove", { rows: [{ unmatch: { path: todo, query: active } }], ...when })).message).toBe("Set Buy milk to Ready");
  expect((await post("/get", { path: todo })).frontmatter.status).toBe("ready");
  const week = (await post("/query/create", { parentPath: other, title: "This week", fields: { query: "type:todo due<=today+7d" } })).path as string;
  await post("/todo/update", { path: todo, patch: { schedule: { from: "2026-11-27", by: "2026-11-27" } }, ...when });
  await post("/view/remove", { rows: [{ unmatch: { path: todo, query: week } }], ...when });
  expect((await post("/view/move", { rows: [{ link: todo }], parentPath: other, ...when })).message).toMatch(/^Linked .* in /);
  expect((await post("/get", { path: todo })).frontmatter.schedule).toMatchObject({ from: "2026-12-05", by: "2026-12-05" });
  const asked = await post("/decision/create", { parentPath: todo, title: "Pick one", questions: [{ title: "Which?", options: ["A", "B"] }] });
  expect((await post("/decision/update", { path: asked.path, change: { action: "accept-recommendations" } })).decision.questions[0].options[0].chosen).toBe(true);
  const removal = await post("/remove", { paths: [todo] });
  await post("/trash/preview", { id: removal.records[0].id });
  await post("/trash/list");
  await post("/trash/restore", { ids: [removal.records[0].id] });
  const cut = await post("/remove", { paths: [text.path], command: "Cut" });
  await post("/trash/paste-cut", { id: cut.records[0].id, placement: { parentPath: other } });
  const cutMany = await post("/remove", { paths: [note], command: "Cut" });
  await post("/trash/paste-cut-many", { entries: [{ id: cutMany.records[0].id }], placement: { parentPath: inbox } });
  const trashed = (await post("/remove", { paths: [note] })).records[0].id;
  await post("/trash/delete-permanently", { ids: [trashed] });
  expect(shared.filter((route) => !seen.has(route))).toEqual([]);
});
