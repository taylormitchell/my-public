import { expect, test } from "bun:test";
import { sameSelectionHost, selectionIsRun, selectedRowsInOrder, selectionPaths, type SelectionRow } from "./interaction";
import { createOriStore } from "./store";
import { createOriClient } from "../sdk/client";

const host = { kind: "directory", path: "notes" } as const;
const rows: SelectionRow[] = [
  { key: "a", host, placementPath: "notes/a.md", contentPath: "notes/a.md" },
  { key: "todo", host, placementPath: "todo/trip", contentPath: "todo/trip" },
  { key: "link", host, placementPath: "notes/trip-link", contentPath: "todo/trip" },
  { key: "b", host, placementPath: "notes/b.md", contentPath: "notes/b.md" },
  { key: "other-host", host: { kind: "query", path: "views/due" }, placementPath: "todo/other", contentPath: "todo/other" },
];

test("selection order follows the host display order and runs reject scattered picks", () => {
  expect(selectedRowsInOrder(rows, ["b", "a"], host).map((row) => row.key)).toEqual(["a", "b"]);
  expect(selectionIsRun(rows, ["a", "b"], host)).toBe(false);
  expect(selectionIsRun(rows, ["todo", "link"], host)).toBe(true);
});

test("a query's own entries and its results are one host, in or out of a section", () => {
  const own = { kind: "directory", path: "views/today" } as const;
  const results = { kind: "query", path: "views/today" } as const;
  const listed: SelectionRow[] = [
    { key: "own-1", host: own, placementPath: "views/today/a", contentPath: "todo/a" },
    { key: "result", host: results, placementPath: "drawer/r", contentPath: "drawer/r" },
    { key: "own-2", host: own, placementPath: "views/today/b", contentPath: "todo/b" },
    { key: "elsewhere", host: { kind: "query", path: "views/due" }, placementPath: "todo/c", contentPath: "todo/c" },
  ];
  expect(sameSelectionHost(own, results)).toBe(true);
  expect(sameSelectionHost(results, { kind: "section", path: "views/today", scope: "views/today/h" })).toBe(true);
  expect(sameSelectionHost(results, { kind: "query", path: "views/due" })).toBe(false);
  expect(sameSelectionHost(results, { kind: "trash", path: "views/today" })).toBe(false);
  const store = createOriStore(createOriClient({ baseUrl: "http://unused.invalid/api" }));
  store.getState().setRowSelection(own, ["own-1"], "own-1");
  expect(store.getState().extendRowSelection(listed[2]!, listed)).toBe(true);
  expect(store.getState().selectionRowKeys).toEqual(["own-1", "result", "own-2"]);
  expect(selectionIsRun(listed, ["own-1", "result", "own-2"], own)).toBe(true);
  expect(selectedRowsInOrder(listed, ["own-2", "result"], results).map((row) => row.key)).toEqual(["result", "own-2"]);
});


test("selection content targets deduplicate while placement targets do not", () => {
  const selected = selectedRowsInOrder(rows, ["link", "todo"], host);
  expect(selectionPaths(selected, "content")).toEqual(["todo/trip"]);
  expect(selectionPaths(selected, "placement")).toEqual(["todo/trip", "notes/trip-link"]);
});

test("deselecting a range anchor keeps it on a remaining selected row", () => {
  const store = createOriStore(createOriClient({ baseUrl: "http://unused.invalid/api" }));
  store.getState().setRowSelection(host, ["a", "todo"], "a");
  store.getState().toggleSelectionRow(rows[0]!);
  expect(store.getState().selectionPickAnchor).toBe("todo");
  store.getState().extendRowSelection(rows[3]!, rows);
  expect(store.getState().selectionRowKeys).toEqual(["todo", "link", "b"]);
});

test("a removed anchor is replaced by a surviving selected row", () => {
  const store = createOriStore(createOriClient({ baseUrl: "http://unused.invalid/api" }));
  store.getState().setRowSelection(host, ["a", "todo"], "a");
  store.getState().reconcileRowSelection(rows.slice(1));
  expect(store.getState().selectionRowKeys).toEqual(["todo"]);
  expect(store.getState().selectionPickAnchor).toBe("todo");
  store.getState().clearRowSelection();
  expect(store.getState().selectionPickAnchor).toBeNull();
});
