import { describe, expect, test } from "bun:test";
import { agentLink } from "./agent-actions";
import type { SessionLink } from "./types";

const opencode: SessionLink = {
  uri: "opencode://session/ses_1",
  target: { kind: "opencode-session", sessionId: "ses_1" },
  session: { availability: "available", state: "idle", activity: "Idle", directory: null, serverId: "my-pc", serverUrl: null, webUrl: null, updatedAt: null },
};

describe("an agent's link", () => {
  test("an OpenCode session is its own link", () => {
    expect(agentLink(opencode)).toBe("opencode://session/ses_1");
  });
});
