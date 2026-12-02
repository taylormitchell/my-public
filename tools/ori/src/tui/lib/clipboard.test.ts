import { describe, expect, test } from "bun:test";
import { clipboardText, type OriClipboard } from "./clipboard";

describe("clipboardText", () => {
  test("renders entry paths as absolute within the clipboard scope", () => {
    const clipboard: OriClipboard = {
      entries: [
        { kind: "entry", path: "todo/example", paste: "copy" },
        { kind: "entry", path: ".", paste: "link" },
        { kind: "text", text: "Rendered text" },
      ],
    };

    expect(clipboardText(clipboard, "/workspace")).toBe(
      "/workspace/todo/example\n/workspace\nRendered text",
    );
  });
});
