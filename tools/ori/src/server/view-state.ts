import { z } from "zod";
import { OriRepositoryError } from "./repository-error";
import { WorkspaceItemPathSchema } from "./settings-schema";
import { readWorkspaceJson, withWorkspaceStateWrite, writeWorkspaceJson } from "./workspace-state";

export const ORI_VIEW_STATE_PATH = ".ori/view-state.json";

export const OriDisclosureEntrySchema = z.object({
  hostKind: z.enum(["directory", "query"]),
  hostPath: WorkspaceItemPathSchema,
  path: WorkspaceItemPathSchema,
  expanded: z.boolean().default(false),
  folded: z.boolean().default(false),
});

export const OriViewStateSchema = z.object({
  version: z.literal(1).default(1),
  entries: z.array(OriDisclosureEntrySchema).default([]),
  collapsedMetadata: z.array(WorkspaceItemPathSchema).default([]),
  expandedMetadata: z.array(WorkspaceItemPathSchema).default([]),
}).refine((state) => state.entries.every((entry) => !(entry.expanded && entry.folded)), "A disclosure cannot be expanded and folded at once");

export const OriMetadataDisclosureSchema = z.object({
  path: WorkspaceItemPathSchema,
  expanded: z.boolean(),
});

export const OriViewStateUpdateSchema = z.object({
  entries: z.array(OriDisclosureEntrySchema.partial({ expanded: true, folded: true })).optional(),
  metadata: z.array(OriMetadataDisclosureSchema).optional(),
}).strict();

export type OriViewState = z.infer<typeof OriViewStateSchema>;
export type OriViewStateUpdate = z.infer<typeof OriViewStateUpdateSchema>;

export async function readViewState(root: string): Promise<OriViewState> {
  try {
    return OriViewStateSchema.parse(await readWorkspaceJson(root, ORI_VIEW_STATE_PATH));
  } catch {
    return OriViewStateSchema.parse({});
  }
}

export async function updateViewState(root: string, patch: OriViewStateUpdate): Promise<OriViewState> {
  const validated = OriViewStateUpdateSchema.parse(patch);
  for (const entry of validated.entries ?? []) {
    if (!entry.path) throw new OriRepositoryError("Disclosure needs a non-root entry");
  }
  return withWorkspaceStateWrite(root, async () => {
    const state = await readViewState(root);
    for (const entry of validated.entries ?? []) {
      const index = state.entries.findIndex((candidate) =>
        candidate.hostKind === entry.hostKind && candidate.hostPath === entry.hostPath && candidate.path === entry.path,
      );
      const next = OriDisclosureEntrySchema.parse({ ...(index < 0 ? {} : state.entries[index]), ...entry });
      if (next.expanded && next.folded) throw new OriRepositoryError("A disclosure cannot be expanded and folded at once");
      if (index >= 0) state.entries.splice(index, 1);
      if (next.expanded || next.folded) state.entries.push(next);
    }
    for (const { path, expanded } of validated.metadata ?? []) {
      state.collapsedMetadata = state.collapsedMetadata.filter((candidate) => candidate !== path);
      state.expandedMetadata = state.expandedMetadata.filter((candidate) => candidate !== path);
      (expanded ? state.expandedMetadata : state.collapsedMetadata).push(path);
    }
    await writeWorkspaceJson(root, ORI_VIEW_STATE_PATH, state);
    return state;
  });
}

export async function remapViewState(root: string, from: string, to: string | null): Promise<void> {
  await withWorkspaceStateWrite(root, async () => {
    const state = await readViewState(root);
    const within = (path: string) => path === from || path.startsWith(`${from}/`);
    state.entries = state.entries.flatMap((entry) => {
      if (to === null && (within(entry.path) || within(entry.hostPath))) return [];
      const remap = (path: string) => to !== null && within(path) ? to + path.slice(from.length) : path;
      return [{ ...entry, path: remap(entry.path), hostPath: remap(entry.hostPath) }];
    });
    const remapMetadata = (paths: string[]) => paths.flatMap((path) =>
      !within(path) ? [path] : to === null ? [] : [to + path.slice(from.length)]);
    state.collapsedMetadata = remapMetadata(state.collapsedMetadata);
    state.expandedMetadata = remapMetadata(state.expandedMetadata);
    await writeWorkspaceJson(root, ORI_VIEW_STATE_PATH, state);
  });
}
