import { expect, test } from "bun:test";
import { canonicalSessionUri, openCodeSessionUri, parseSessionRef, parseSessionUri } from "./uri";

test("every OpenCode session URI form names the same session, and the older ones its service", () => {
  for (const uri of ["opencode://session/ses_example", "opencode://session/ses_example?service=my-pc", "opencode://my-pc/session/ses_example", "opencode-session://my-pc/ses_example"]) {
    expect(parseSessionUri(uri)).toBe("ses_example");
  }
  expect(parseSessionRef("opencode://session/ses_example")).toEqual({ sessionId: "ses_example" });
  expect(parseSessionRef("opencode://session/ses_example?service=my-pc")).toEqual({ sessionId: "ses_example", service: "my-pc" });
  expect(parseSessionRef("opencode://my-pc/session/ses_example")).toEqual({ sessionId: "ses_example", service: "my-pc" });
  expect(canonicalSessionUri("opencode://session/ses_example")).toBe("opencode://session/ses_example");
  expect(canonicalSessionUri("opencode://my-pc/session/ses_example")).toBe(openCodeSessionUri("ses_example", "my-pc"));
  expect(openCodeSessionUri("ses_example", "my-pc")).toBe("opencode://session/ses_example?service=my-pc");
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
    "opencode://session/ses_example?service=My PC",
    "opencode://session/ses_example?service=my-pc&foo=bar",
    "opencode://session/ses_example?service=",
    "opencode-session://my-pc/ses_example#part",
    "https://example.com/ses_example",
  ]) expect(parseSessionUri(uri)).toBeNull();
});
