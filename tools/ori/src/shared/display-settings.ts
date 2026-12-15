import { z } from "zod";

/** One setting a settings form shows: a core display setting or one a plugin declares (docs/PLUGINS.md). */
export type SettingField = { label: string; description?: string } & (
  | { kind: "toggle"; default: boolean }
  | { kind: "choice"; default: string; options: Array<{ value: string; label: string }> }
  | { kind: "text"; default: string }
);

/** The workspace's display settings, `display` in `.ori/settings.json` (MOD-15); `ori-view`'s `DisplaySettings` reads them. A value Ori does not know reads as its default. */
export const DisplaySettingsSchema = z.object({
  unread: z.enum(["dot", "label", "hidden"]).catch("dot"),
  urlWithAssignee: z.boolean().catch(true),
});
export type DisplaySettings = z.infer<typeof DisplaySettingsSchema>;

export const DISPLAY_SETTINGS: Record<keyof DisplaySettings, SettingField> = {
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
