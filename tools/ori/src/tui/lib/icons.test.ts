import { describe, expect, test } from "bun:test";
import { itemLink, type OriItem } from "../../client/types";
import { itemState } from "../../client/view";
import { statusIcon } from "../../shared/todo";
import { itemGlyph, itemIconColor } from "./icons";
import { COLORS } from "./theme";
import { rowSearchText } from "./list-navigation";
import { linkRowMetadata, type OriRow } from "./types";

const DETAIL_STATES: Record<string, string> = { permission: "attention", blocked: "attention" };

function todo(frontmatter: Record<string, unknown>, session?: { state: string; availability?: string; reply?: { at: number; state: string; activity: string } }): OriItem {
  const state = session?.state === "replied" ? session.reply?.state ?? "idle" : session?.state ?? "idle";
  return {
    path: "todo/t", name: "t", type: "todo", entryKind: "directory", targetPath: null, title: "T", frontmatter: { status: "ready", ...frontmatter }, link: null,
    assignee: session ? {
      uri: "opencode://session/ses_t", title: "S", target: { kind: "opencode-session", sessionId: "ses_t" },
      session: { availability: session.availability ?? "available", state: session.state, activity: null, directory: null, serverId: "test", serverUrl: null, webUrl: null, updatedAt: null, ...(session.reply ? { reply: session.reply } : {}) },
      details: {
        provider: "opencode", uri: "opencode://session/ses_t", title: "S", state: DETAIL_STATES[state] ?? state, ...(session.reply ? { stateLabel: session.reply.activity } : {}), updatedAt: null, error: null, source: "opencode/test", data: { sessionId: "ses_t", serverId: "test" },
        ...(session.state === "replied" ? { unread: { at: session.reply?.at ?? 0, label: "Replied" } } : {}),
        ...(session.availability && session.availability !== "available" ? { unavailable: "unreachable" } : {}),
      },
    } as OriItem["assignee"] : null,
    hasChildren: false, editableSource: true,
  };
}

const blocked = { reason: "Waiting on CI" };
const review = { ask: "Approve the push" };

describe("a todo's glyph follows TDO-02", () => {
  test("blocked shows ahead of a review ask, and every live agent state but idle shows ahead of both", () => {
    expect(itemGlyph(todo({ review }), "unicode")).toBe("◉");
    expect(itemGlyph(todo({ blocked, review }), "unicode")).toBe("⊘");
    expect(itemGlyph(todo({ blocked, review }, { state: "idle" }), "unicode")).toBe("⊘");
    expect(itemGlyph(todo({ blocked, review }, { state: "question" }), "unicode")).toBe("?");
    expect(itemGlyph(todo({ blocked, review }, { state: "permission" }), "unicode")).toBe("!");
    expect(itemGlyph(todo({ blocked, review }, { state: "working" }), "unicode")).toBe("●");
    expect(itemGlyph(todo({ blocked, review }, { state: "watching" }), "unicode")).toBe("◎");
    expect(itemGlyph(todo({ review }, { state: "failed" }), "unicode")).toBe("×");
  });

  test("an unread reply leaves the glyph to the state the session returns to once it is read, and shows as a summary of its own", () => {
    expect(itemGlyph(todo({ blocked, review }, { state: "replied" }), "unicode")).toBe("⊘");
    expect(itemGlyph(todo({ blocked, review }, { state: "replied", reply: { at: 20, state: "watching", activity: "Watching gh pr checks --watch" } }), "unicode")).toBe("◎");
    expect((itemState(todo({ blocked, review }, { state: "replied" })).reply ? itemLink(todo({ blocked, review }, { state: "replied" })) : null)?.details.data?.sessionId).toBe("ses_t");
    expect(itemState(todo({ status: "done" }, { state: "replied" })).reply).toBe(false);
    expect(itemState(todo({}, { state: "replied", availability: "unavailable" })).reply).toBe(false);
    expect(itemState(todo({}, { state: "idle" })).reply).toBe(false);
  });

  test("a TUI row shows an unread reply after its title and the state behind it in its session summary", () => {
    const replied = todo({ blocked }, { state: "replied", reply: { at: 20, state: "watching", activity: "Watching gh pr checks --watch" } });
    expect(rowSearchText({ kind: "item", item: replied, expanded: false, chips: [{ kind: "reply", text: "Replied", standing: true }] } as OriRow)).toStartWith("◎ T  ↩ Replied");
    expect(linkRowMetadata(replied)).toBe("◎ Watching gh pr checks --watch · opencode/test");
    expect(rowSearchText({ kind: "item", item: todo({}, { state: "idle" }), expanded: false } as OriRow)).not.toContain("Replied");
  });

  test("a done todo and an unreachable session show the todo's own state", () => {
    expect(itemGlyph(todo({ status: "done" }, { state: "permission" }), "unicode")).toBe(statusIcon("done"));
    expect(itemGlyph(todo({ status: "done" }, { state: "replied" }), "unicode")).toBe(statusIcon("done"));
    expect(itemGlyph(todo({ review }, { state: "replied", availability: "unavailable" }), "unicode")).toBe("◉");
  });

  test("an agent that needs the owner is amber, a review ask cyan, and blocked keeps the plain color", () => {
    expect(itemIconColor(todo({ blocked }, { state: "question" }))).toBe(COLORS.amber);
    expect(itemIconColor(todo({ blocked }, { state: "question" }))).toBe(COLORS.amber);
    expect(itemIconColor(todo({ blocked }, { state: "replied" }))).toBe(COLORS.moss);
    expect(itemIconColor(todo({ review }))).toBe(COLORS.cyan);
    expect(itemIconColor(todo({ blocked, review }))).toBe(COLORS.moss);
    expect(itemIconColor(todo({ status: "done" }, { state: "permission" }))).toBe(COLORS.moss);
  });
});
