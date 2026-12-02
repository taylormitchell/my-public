import { expect, test } from "bun:test";
import {
  inlineItemLinkLabel,
  inlineItemLinkPaths,
  parseInlineItemLinks,
} from "./inline-item-links";
import { renderedDirectoryText } from "../../shared/directory";

test("keeps the exact source and path while deriving a final-component label", () => {
  const value = "See [[root/relative/path]] now";

  expect(parseInlineItemLinks(value)).toEqual([
    { kind: "text", text: "See " },
    {
      kind: "link",
      text: "[[root/relative/path]]",
      path: "root/relative/path",
    },
    { kind: "text", text: " now" },
  ]);
  expect(inlineItemLinkLabel("root/relative/path")).toBe("path");
  expect(inlineItemLinkPaths(value)).toEqual(["root/relative/path"]);
});

test("ignores the valid trailing path separator for display", () => {
  expect(inlineItemLinkLabel("root/relative/path/")).toBe("path");
  expect(inlineItemLinkLabel("path")).toBe("path");
});

test("renders directory text using the visible inline-link labels", () => {
  expect(renderedDirectoryText("See [[root/relative/path]]\nnow")).toBe(
    "See path now",
  );
  expect(renderedDirectoryText("## [[root/relative/heading]]")).toBe(
    "## heading",
  );
});
