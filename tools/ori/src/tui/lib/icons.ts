import { statusIcon } from "../../shared/todo";
import type { OriItem, TodoVisualState } from "../../client/types";
import type { AgentGlyphState, LinkMark } from "../../client/todo-state";
import { itemState } from "../../client/view";
import type { DraftType } from "../../client/drafts";
import { COLORS } from "./theme";

export type IconTheme = "unicode" | "nerd" | "nerd-yazi";
type ItemIcon = "folder" | "folderOpen" | "file" | "link" | "query" | "symlink";

export const ICONS: Record<IconTheme, Record<ItemIcon, string>> = {
  unicode: {
    folder: "▸",
    folderOpen: "▾",
    file: "▯",
    link: "↗",
    query: "⌕",
    symlink: "↗",
  },
  nerd: {
    folder: "",
    folderOpen: "",
    file: "",
    link: "",
    query: "",
    symlink: "",
  },
  "nerd-yazi": {
    folder: "",
    folderOpen: "",
    file: "",
    link: "",
    query: "",
    symlink: "",
  },
};

const TODO_GLYPHS: Record<TodoVisualState, string> = {
  backlog: statusIcon("backlog"),
  ready: statusIcon("ready"),
  active: statusIcon("active"),
  review: "◉",
  done: statusIcon("done"),
  closed: statusIcon("closed"),
  blocked: "⊘",
  scheduled: "◷",
};

export const AGENT_GLYPHS: Record<AgentGlyphState, string> = {
  permission: "!",
  question: "?",
  working: "●",
  watching: "◎",
  failed: "×",
};

/** A link provider's marks, drawn in place of its agent state's glyph (docs/PLUGINS.md). */
export const MARK_GLYPHS: Record<LinkMark, string> = {
  merge: "⋔",
  queue: "≡",
  review: "⊙",
};

/** The standing marker of an unread update, such as an agent's reply, after the row's title (AGT-02, PRE-04): a dot, or the chip's label after a reply arrow. */
export function unreadSummary(label: string): string {
  return label ? `↩ ${label}` : "•";
}

/** A speech bubble for comments that every terminal draws one cell wide. */
export const COMMENT_GLYPH = "❝";

/** A link provider's signal on a link file, drawn as the agent states that share it. */
const LINK_SIGNAL_GLYPHS: Record<string, string> = { working: AGENT_GLYPHS.working, attention: AGENT_GLYPHS.permission, failed: AGENT_GLYPHS.failed };

export function itemGlyph(
  item: OriItem,
  theme: IconTheme,
  options: { expanded?: boolean } = {},
): string {
  if (item.type === "error") return "!";
  const todo = itemState(item).todo;
  if (todo) return todo.agent ? (todo.mark ? MARK_GLYPHS[todo.mark] : AGENT_GLYPHS[todo.agent]) : TODO_GLYPHS[todo.display];
  if (item.type === "comment") return COMMENT_GLYPH;
  if (item.type === "folder") {
    return ICONS[theme][options.expanded ? "folderOpen" : "folder"];
  }
  if (item.type === "symlink") return ICONS[theme].symlink;
  if (item.type === "link") return item.linkDetails ? LINK_SIGNAL_GLYPHS[itemState(item).signal ?? ""] ?? ICONS[theme].link : ICONS[theme].link;
  return ICONS[theme].file;
}

export function fileGlyph(theme: IconTheme): string {
  return ICONS[theme].file;
}

/** The glyph and color a committed row of a creation's type has (EDT-09). */
export function draftGlyph(type: Exclude<DraftType, "text">, theme: IconTheme): { glyph: string; color: ReturnType<typeof itemIconColor> } {
  if (type === "todo") return { glyph: TODO_GLYPHS.ready, color: COLORS.moss };
  if (type === "folder" || type === "query") return { glyph: ICONS[theme].folder, color: COLORS.amber };
  if (type === "provider-link") return { glyph: ICONS[theme].link, color: COLORS.blue };
  return { glyph: ICONS[theme][type === "symlink" ? "symlink" : "file"], color: COLORS.dim };
}

export function symlinkGlyph(theme: IconTheme): string {
  return ICONS[theme].symlink;
}

export function itemIconColor(item: OriItem) {
  if (item.type === "error") return COLORS.red;
  if (item.type === "todo") {
    const todo = itemState(item).todo;
    const agent = todo?.agent;
    if (agent === "permission" || agent === "question") return COLORS.amber;
    if (agent === "failed") return COLORS.red;
    if (!agent && todo?.display === "review") return COLORS.cyan;
    return COLORS.moss;
  }
  if (item.type === "folder") return COLORS.amber;
  if (item.type === "link") {
    const signal = item.linkDetails ? itemState(item).signal : null;
    return signal === "attention" ? COLORS.amber : signal === "failed" ? COLORS.red : COLORS.blue;
  }
  return COLORS.dim;
}

export function resolveIconTheme(value: string | undefined): IconTheme {
  if (!value || value === "unicode") return "unicode";
  if (value === "nerd" || value === "nerd-yazi") return value;
  throw new Error(
    `Invalid icon theme: ${value}. Expected unicode, nerd, or nerd-yazi.`,
  );
}
