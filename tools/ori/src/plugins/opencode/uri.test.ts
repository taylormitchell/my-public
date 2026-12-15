import { expect, test } from "bun:test";
import { canonicalSessionUri, openCodeSessionUri, parseSessionUri } from "./uri";

test("every OpenCode session URI form has the same identity", () => {
  for (const uri of ["opencode://session/ses_example", "opencode://my-pc/session/ses_example", "opencode-session://my-pc/ses_example"]) {
    expect(parseSessionUri(uri)).toBe("ses_example");
    expect(canonicalSessionUri(uri)).toBe(openCodeSessionUri("ses_example"));
  }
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
    "https://example.com/ses_example",
  ]) expect(parseSessionUri(uri)).toBeNull();
});
