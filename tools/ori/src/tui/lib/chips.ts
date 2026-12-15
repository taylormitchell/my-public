import type { Chip } from "../../client/rows";
import { ICONS, unreadSummary, type IconTheme } from "./icons";
import { COLORS } from "./theme";

export type ChipPart = { text: string; color: (typeof COLORS)[keyof typeof COLORS]; shrink: boolean };

/** A row's chips from `ori-view` as the TUI draws them (PRE-04): one line of text after the title, cut to the width. Chips that only act (a URL, an away link, the agent) have nothing to read and stay out. */
export function chipParts(chips: Chip[] | undefined, theme: IconTheme): ChipPart[] {
  return (chips ?? []).flatMap((chip): ChipPart[] => {
    const repeat = chip.repeat ? " ↻" : "";
    switch (chip.kind) {
      case "reply": return [{ text: unreadSummary(chip.text), color: COLORS.amber, shrink: false }];
      case "overdue": return [{ text: `! ${chip.text}${repeat}`, color: COLORS.red, shrink: false }];
      case "schedule": return [{ text: `${chip.text}${repeat}`, color: COLORS.dim, shrink: false }];
      case "error": return [{ text: chip.text, color: COLORS.red, shrink: true }];
      case "review": return [{ text: chip.title ?? chip.text, color: COLORS.dim, shrink: true }];
      case "blocked": return [{ text: chip.text, color: COLORS.dim, shrink: true }];
      case "waiting": return [{ text: `waiting on ${chip.text}`, color: COLORS.dim, shrink: true }];
      // A terminal row has no hover, so only standing status chips show; actions stay in the web and phone.
      case "status": return chip.standing ? [{ text: chip.text, color: chip.tone === "bad" ? COLORS.red : chip.tone === "warn" ? COLORS.amber : chip.tone === "good" ? COLORS.moss : COLORS.dim, shrink: true }] : [];
      case "symlink": return [{ text: `${ICONS[theme].symlink} ${chip.text}`, color: COLORS.dim, shrink: true }];
      case "result": return [{ text: `${ICONS[theme].query} ${chip.text}`, color: COLORS.dim, shrink: true }];
      default: return [];
    }
  });
}

/** The chips as one string, for searching and measuring a row. */
export function chipsText(chips: Chip[] | undefined, theme: IconTheme): string {
  return chipParts(chips, theme).map((part) => `  ${part.text}`).join("");
}
