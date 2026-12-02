import { expect, test } from "bun:test";
import { headingLinkUri, openCodeSessionUri, parseLinkFile, parseLinkFileText } from "./link";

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
    session: null,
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

test("parses OpenCode session links", () => {
  expect(parseLinkFile("opencode-session://my-pc/ses_example")).toEqual({
    uri: "opencode://session/ses_example",
    target: {
      kind: "opencode-session",
      sessionId: "ses_example",
    },
    session: null,
  });
});

test("every OpenCode session URI form has the same identity", () => {
  const current = parseLinkFile("opencode://session/ses_example");
  expect(current).toEqual(parseLinkFile("opencode://session/ses_example"));
  expect(current).toEqual(parseLinkFile("opencode-session://my-pc/ses_example"));
  expect(current?.uri).toBe(openCodeSessionUri("ses_example"));
});

test("rejects malformed OpenCode identities in either scheme", () => {
  for (const uri of [
    "opencode://my-pc/ses_example",
    "opencode://session/notasession",
    "opencode://session/ses_example/extra",
    "opencode-session://my-pc/session/ses_example",
    "opencode://user@my-pc/session/ses_example",
    "opencode://my-pc:4098/session/ses_example",
    "opencode://session/ses_example?foo=bar",
    "opencode-session://my-pc/ses_example#part",
  ]) expect(parseLinkFile(uri)).toBeNull();
});

test("reads a link file as text/uri-list", () => {
  expect(parseLinkFileText("# saved from the web\r\n\r\nhttps://example.com/a\r\nhttps://example.com/b\r\n")?.uri).toBe("https://example.com/a");
  expect(parseLinkFileText("https://example.com/#section\n")?.uri).toBe("https://example.com/#section");
  expect(parseLinkFileText("# only a comment\n")).toBeNull();
});
