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
}).strict();

export type OriSettingsPatch = z.infer<typeof OriSettingsPatchSchema>;
