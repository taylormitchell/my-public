import { expect, test } from "bun:test";
import { clipboardPlainText, remapClipboard, type OriClipboard } from "./clipboard";

test("clipboard distinguishes copies, references, cuts and text and remaps item identities", () => {
  const clipboard: OriClipboard = {
    entries: [
      { kind: "entry", path: "notes/plan.md", paste: "copy" },
      { kind: "entry", path: "todo/trip", paste: "link", targetPath: "todo/trip" },
      { kind: "cut-entry", path: "notes/cut.md", trashPath: ".ori/trash/one", recordId: "one" },
      { kind: "text", text: "plain text" },
      { kind: "heading-link", directoryPath: "notes", entryPath: "notes/overview.md", text: "Overview" },
    ],
  };
  const remapped = remapClipboard(clipboard, "notes", "journal");
  expect(remapped?.entries).toEqual([
    { kind: "entry", path: "journal/plan.md", paste: "copy" },
    { kind: "entry", path: "todo/trip", paste: "link", targetPath: "todo/trip" },
    { kind: "cut-entry", path: "journal/cut.md", trashPath: ".ori/trash/one", recordId: "one" },
    { kind: "text", text: "plain text" },
    { kind: "heading-link", directoryPath: "journal", entryPath: "journal/overview.md", text: "Overview" },
  ]);
  expect(clipboardPlainText({ entries: [clipboard.entries[4]!] })).toBe("ori:/notes#notes%2Foverview.md");
  expect(clipboardPlainText({ entries: [clipboard.entries[1]!] })).toBe("todo/trip");
});
