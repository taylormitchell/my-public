import { expect, test } from "bun:test";
import { sameSelectionHost } from "../../client/interaction";
import type { ItemRow } from "../../client/rows";
import type { OriItem } from "../../client/types";
import { selectionRowsFor } from "./selection";

const item = (path: string) => ({ path } as OriItem);
const own: ItemRow = { kind: "item", key: "views/today/a", directoryPath: "views/today", entryPath: "views/today/a", item: item("todo/a"), symlink: true, expandable: false, expanded: false, depth: 0 };
const result: ItemRow = { kind: "item", key: "query:views/today:item:drawer/r", directoryPath: null, entryPath: "drawer/r", item: item("drawer/r"), symlink: false, expandable: false, expanded: false, depth: 0 };

test("a query's own entries and results share one selection host, zoomed or not", () => {
  for (const zoomStack of [[], [{ directoryPath: "views/today", entryPath: "views/today/h", level: 2, text: "H" }]]) {
    const [first, second] = selectionRowsFor([own, result], { zoomStack });
    expect(sameSelectionHost(first!.host, second!.host)).toBe(true);
  }
});
