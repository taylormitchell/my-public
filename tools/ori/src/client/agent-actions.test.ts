import { describe, expect, test } from "bun:test";
import { agentActionIds } from "./agent-actions";

describe("an agent's actions", () => {
  test("its main action is Open link, then messaging and marking read", () => {
    expect(agentActionIds()).toEqual(["link.open", "item.message-assignee", "link.mark-read", "link.details", "session.copy-link"]);
  });
});
