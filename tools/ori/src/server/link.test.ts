import { expect, test } from "bun:test";
import { headingLinkUri, parseLinkFile, parseLinkFileText } from "./link";

test("round-trips a heading link at the workspace root", () => {
  const uri = headingLinkUri({
    directoryPath: "",
    entryPath: "11111111-1111-4111-8111-111111111111.md",
  });

  expect(uri).toBe("ori:/#11111111-1111-4111-8111-111111111111.md");
  expect(parseLinkFile(`${uri}\n`)).toEqual({
    uri,
    target: {
      kind: "ori-heading",
      directoryPath: "",
      entryPath: "11111111-1111-4111-8111-111111111111.md",
    },
  });
});

test("round-trips encoded heading paths", () => {
  const uri = headingLinkUri({
    directoryPath: "notes/my notes",
    entryPath: "notes/my notes/heading one.md",
  });

  expect(parseLinkFile(uri)?.target).toEqual({
    kind: "ori-heading",
    directoryPath: "notes/my notes",
    entryPath: "notes/my notes/heading one.md",
  });
});

test("does not accept a link to a non-heading file", () => {
  expect(parseLinkFile("ori:/notes#notes/note.txt")).toBeNull();
  expect(parseLinkFile("ori:/notes#other/heading.md")).toBeNull();
});

test("any other URI is a link with no target", () => {
  expect(parseLinkFile("https://example.com/a")).toEqual({ uri: "https://example.com/a", target: null });
  expect(parseLinkFile("opencode://session/ses_example")).toEqual({ uri: "opencode://session/ses_example", target: null });
});

test("reads a link file as text/uri-list", () => {
  expect(parseLinkFileText("# saved from the web\r\n\r\nhttps://example.com/a\r\nhttps://example.com/b\r\n")?.uri).toBe("https://example.com/a");
  expect(parseLinkFileText("https://example.com/#section\n")?.uri).toBe("https://example.com/#section");
  expect(parseLinkFileText("# only a comment\n")).toBeNull();
});
