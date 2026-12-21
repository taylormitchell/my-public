import { expect, test } from "bun:test";
import { disclosureFromService, disclosurePatch, disclosurePlacement, disclosureRowKey } from "./disclosure";

test("shared disclosure round-trips placement keys and sends only changed preferences", () => {
  const placement = { hostKind: "directory" as const, hostPath: "notes", path: "notes/assets" };
  const key = disclosureRowKey(placement);
  expect(key).toBe("directory:notes:entry:notes/assets");
  expect(disclosurePlacement(key)).toEqual(placement);

  const previous = disclosureFromService({
    version: 1,
    entries: [{ ...placement, expanded: true }],
    collapsedMetadata: ["todo/a"],
    expandedMetadata: ["todo/c"],
  });
  const next = {
    ...previous,
    expandedRows: {},
    collapsedHeadings: { [key]: true },
    collapsedMetadata: { "todo/b": true as const, "todo/c": true as const },
    expandedMetadata: { "todo/a": true as const },
  };
  expect(disclosurePatch(previous, next)).toEqual({
    entries: [{ ...placement, expanded: false, folded: true }],
    metadata: [{ path: "todo/a", expanded: true }, { path: "todo/c", expanded: false }, { path: "todo/b", expanded: false }],
  });
});
