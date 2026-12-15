import { z } from "zod";

/** One setting a settings form shows: a core display setting or one a plugin declares (docs/PLUGINS.md). */
export type SettingField = { label: string; description?: string } & (
  | { kind: "toggle"; default: boolean }
  | { kind: "choice"; default: string; options: Array<{ value: string; label: string }> }
  | { kind: "text"; default: string }
);

/** The workspace's display settings, `display` in `.ori/settings.json` (MOD-15); `ori-view`'s `DisplaySettings` reads them. A value Ori does not know reads as its default. */
/** How a chip shows when the `chips` display setting names its kind or link provider (PRE-04). */
export const ChipPresenceSchema = z.enum(["standing", "quiet", "hidden"]);

export const DisplaySettingsSchema = z.object({
  unread: z.enum(["dot", "label", "hidden"]).catch("dot"),
  urlWithAssignee: z.boolean().catch(true),
  chips: z.record(z.unknown()).catch({}).transform((chips) =>
    Object.fromEntries(Object.entries(chips).flatMap(([key, presence]) => {
      const parsed = ChipPresenceSchema.safeParse(presence);
      return parsed.success ? [[key, parsed.data]] : [];
    }))),
});
export type DisplaySettings = z.infer<typeof DisplaySettingsSchema>;

/** The chip kinds the `chips` display setting lists, with their labels; a link provider's id sets that provider's status chips. An unread update has its own setting. */
export const CHIP_KINDS: Array<[string, string]> = [
  ["error", "Error"],
  ["review", "Review ask"],
  ["decisions", "Open decisions"],
  ["overdue", "Overdue schedule"],
  ["schedule", "Schedule"],
  ["blocked", "Blocked reason"],
  ["waiting", "Waiting on"],
  ["url", "URL"],
  ["away", "Link"],
  ["agent", "Agent"],
  ["status", "Plugin status"],
  ["symlink", "Symlink"],
  ["result", "Query result's parent"],
];

export const DISPLAY_SETTINGS: Record<Exclude<keyof DisplaySettings, "chips">, SettingField> = {
  unread: {
    kind: "choice",
    label: "Unread updates",
    description: "How a row shows something new from its link or assignee, such as an agent's reply.",
    default: "dot",
    options: [{ value: "dot", label: "Dot" }, { value: "label", label: "Label" }, { value: "hidden", label: "Hidden" }],
  },
  urlWithAssignee: {
    kind: "toggle",
    label: "URL chip on assigned todos",
    description: "Show a todo's URL chip when it also has an assignee.",
    default: true,
  },
};
