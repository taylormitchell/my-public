import { posix } from "node:path";
import { z } from "zod";

export const WorkspaceItemPathSchema = z.string()
  .refine((value) => value === "" || (
    !value.startsWith("/") && !value.includes("\\") && !value.includes("\0") &&
    posix.normalize(value) === value && value.split("/").every((part) => part !== "" && part !== "." && part !== "..")
  ),
  "Expected an exact root-relative item path");

export const FavouritePathsSchema = z.array(WorkspaceItemPathSchema.refine((value) => value !== "", "Expected a non-root item path"));

/** Paths Ori never lists, opens, or indexes (behavior WSP-09). */
export const OriIgnorePatternsSchema = z.array(z.string().trim().min(1));

export const OriIgnoreSettingsSchema = z.object({
  ignore: OriIgnorePatternsSchema.default([]),
  gitignore: z.boolean().default(true),
});

export const OriSettingsPatchSchema = z.object({
  hidden: z.string().optional(),
  filter: z.string().optional(),
  defaultParent: WorkspaceItemPathSchema.optional(),
  todoParent: WorkspaceItemPathSchema.optional(),
  viewParent: WorkspaceItemPathSchema.optional(),
  notesParent: WorkspaceItemPathSchema.optional(),
  favourites: FavouritePathsSchema.optional(),
  opencodeServers: z.array(z.string().trim().min(1)).optional(),
  ignore: OriIgnorePatternsSchema.optional(),
  gitignore: z.boolean().optional(),
  /** Sets the display settings it names (MOD-15). */
  display: z.object({ unread: z.enum(["dot", "label", "hidden"]).optional(), urlWithAssignee: z.boolean().optional(), chips: z.record(z.string().trim().min(1), z.enum(["standing", "quiet", "hidden"])).optional() }).strict().optional(),
  /** Sets the plugin settings it names, by plugin id; the others stay. */
  integrations: z.record(z.record(z.unknown())).optional(),
}).strict();

export type OriSettingsPatch = z.infer<typeof OriSettingsPatchSchema>;
