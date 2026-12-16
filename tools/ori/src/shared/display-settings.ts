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
