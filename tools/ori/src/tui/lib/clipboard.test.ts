import { describe, expect, test } from "bun:test";
import { clipboardPlainText, type OriClipboard } from "../../client/clipboard";

describe("clipboardPlainText", () => {
  test("renders entry paths repo-relative, the root as .", () => {
    const clipboard: OriClipboard = {
      entries: [
        { kind: "entry", path: "todo/example", paste: "copy" },
        { kind: "entry", path: "", paste: "link" },
        { kind: "text", text: "Rendered text" },
      ],
    };

    expect(clipboardPlainText(clipboard)).toBe("todo/example\n.\nRendered text");
  });
});
