import { expect, test } from "bun:test";
import { mergeQueryOrder, placeQueryOrder } from "./query-order";
import { migrateQueryOrder } from "../server/query-order-migration";

test("one order owns exact slots, ignores stale slots, and deduplicates own matches", () => {
  const entries = ["view/a.md", "view/b.md", "view/c.md"];
  const order = ["/two", "b.md", "/missing", "a.md", "b.md"];
  expect(mergeQueryOrder(entries, ["one", "two", "view/a.md"], order).map((slot) => slot.path))
    .toEqual(["view/c.md", "one", "two", "view/b.md", "view/a.md"]);
  expect(placeQueryOrder({ entryPaths: entries, resultPaths: ["one", "two"], order }, ["one"], "two", "above"))
    .toEqual(["c.md", "/one", "/two", "b.md", "/missing", "a.md"]);
});

test("unplaced items lead the list", () => {
  const entries = ["view/a.md", "view/b.md"];
  expect(mergeQueryOrder(entries, ["one", "two"], ["b.md", "a.md"]).map((slot) => slot.path))
    .toEqual(["one", "two", "view/b.md", "view/a.md"]);
  expect(mergeQueryOrder(entries, ["one", "two", "three"], ["b.md", "/two", "a.md"]).map((slot) => slot.path))
    .toEqual(["one", "three", "view/b.md", "two", "view/a.md"]);
});

test("migration refills legacy entry slots before writing exact keys", () => {
  expect(migrateQueryOrder(["view/b.md", "view/c.md", "view/a.md"], ["one", "view/a.md", "two", "view/b.md"], "view"))
    .toEqual(["/one", "b.md", "c.md", "/two", "a.md"]);
});
