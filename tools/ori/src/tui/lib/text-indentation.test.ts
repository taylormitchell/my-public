import { expect, test } from "bun:test";
import {
  dedentTextLine,
  dedentTextSelection,
  indentTextSelection,
} from "./text-indentation";

test("indents every partially selected line and preserves the selection", () => {
  const value = "before\n  first plain\n- second bullet\nafter";
  const start = value.indexOf("first") + 2;
  const end = value.indexOf("bullet") + 3;

  expect(indentTextSelection(value, start, end)).toEqual({
    value: "before\n  - first plain\n  - second bullet\nafter",
    start: start + 2,
    end: end + 4,
  });
});

test("dedents headings, bullets, and leading whitespace", () => {
  expect(dedentTextLine("## Heading")?.value).toBe("# Heading");
  expect(dedentTextLine("# Heading")?.value).toBe("Heading");
  expect(dedentTextLine("  - bullet")?.value).toBe("- bullet");
  expect(dedentTextLine("- bullet")?.value).toBe("bullet");
  expect(dedentTextLine("  plain")?.value).toBe("plain");
  expect(dedentTextLine("plain")).toBeNull();
});

test("dedents every partially selected line and preserves the selection", () => {
  const value = "before\n  - first bullet\n## Heading\nafter";
  const start = value.indexOf("first") + 2;
  const end = value.indexOf("Heading") + 3;

  expect(dedentTextSelection(value, start, end)).toEqual({
    value: "before\n- first bullet\n# Heading\nafter",
    start: start - 2,
    end: end - 3,
  });
});
