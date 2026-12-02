import { z } from "zod";
import { OriRepositoryError } from "./repository-error";
import { DEFAULT_FILTER, DEFAULT_HIDDEN } from "../shared/filter";
import { validateQuery } from "./query-validation";
import { readWorkspaceJson, withWorkspaceStateWrite, writeWorkspaceJson } from "./workspace-state";
import { FavouritePathsSchema, OriIgnorePatternsSchema, OriIgnoreSettingsSchema, OriSettingsPatchSchema, WorkspaceItemPathSchema, type OriSettingsPatch } from "./settings-schema";
import { ORI_VIEW_STATE_PATH, OriViewStateSchema } from "./view-state";
export { OriSettingsPatchSchema, WorkspaceItemPathSchema, type OriSettingsPatch } from "./settings-schema";

export const ORI_SETTINGS_PATH = ".ori/settings.json";

/** How to reach one OpenCode server. `host` is the machine it runs on, as `hostname` reports it; Ori on that machine uses loopback. */
const OpenCodeServerSettingsSchema = z.object({
  url: z.string().url(),
  directory: z.string().min(1),
  host: z.string().min(1).optional(),
  runtime: z.enum(["v1", "v2"]).default("v2"),
});

export type OpenCodeServerSettings = z.infer<typeof OpenCodeServerSettingsSchema>;

const OpenCodeSettingsSchema = z
  .object({
    servers: z.array(z.string().trim().min(1)).default([]).transform((servers) =>
      [...new Set(servers)]
    ),
    connections: z.record(z.string(), OpenCodeServerSettingsSchema).default({}),
  })
  .passthrough();

const OriWorkspaceSettingsFileSchema = z
  .object({
    hidden: z.string().default(DEFAULT_HIDDEN),
    filter: z.string().optional(),
    /** Legacy spelling of `filter`; read as a fallback, dropped on save. */
    globalFilter: z.string().optional(),
    globalFilterPredicates: z.array(z.string()).optional(),
    defaultParent: WorkspaceItemPathSchema.default(""),
    todoParent: WorkspaceItemPathSchema.optional(),
    viewParent: WorkspaceItemPathSchema.optional(),
    notesParent: WorkspaceItemPathSchema.optional(),
    favourites: FavouritePathsSchema.optional(),
    ignore: OriIgnorePatternsSchema.optional(),
    gitignore: z.boolean().optional(),
    integrations: z
      .object({
        opencode: OpenCodeSettingsSchema.default({}),
      })
      .passthrough()
      .default({}),
  })
  .passthrough();

export interface OriWorkspaceSettings {
  hidden: string;
  filter: string;
  defaultParent: string;
  todoParent: string;
  viewParent: string;
  notesParent: string;
  favourites: string[];
  ignore: string[];
  gitignore: boolean;
  integrations: {
    opencode: {
      servers: string[];
      connections: Record<string, OpenCodeServerSettings>;
    };
  };
}

export async function readWorkspaceSettings(
  root: string,
): Promise<OriWorkspaceSettings> {
  try {
    return resolveSettings(await readWorkspaceJson(root, ORI_SETTINGS_PATH));
  } catch (error) {
    if (isErrno(error, "ENOENT")) {
      return resolveSettings({});
    }
    const detail = error instanceof Error ? error.message : String(error);
    throw new OriRepositoryError(
      `Invalid workspace settings at ${ORI_SETTINGS_PATH}: ${detail}`,
    );
  }
}

function resolveSettings(value: unknown): OriWorkspaceSettings {
  const settings = OriWorkspaceSettingsFileSchema.parse(value);
  return {
    hidden: settings.hidden.trim(),
    filter: (settings.filter ?? settings.globalFilter ?? DEFAULT_FILTER).trim(),
    defaultParent: settings.defaultParent,
    todoParent: settings.todoParent ?? settings.defaultParent,
    viewParent: settings.viewParent ?? settings.defaultParent,
    notesParent: settings.notesParent ?? settings.defaultParent,
    favourites: [...new Set(settings.favourites ?? [])],
    ...OriIgnoreSettingsSchema.parse({ ignore: settings.ignore, gitignore: settings.gitignore }),
    integrations: settings.integrations,
  };
}

export async function updateWorkspaceSettings(
  root: string,
  patch: OriSettingsPatch,
  expected?: OriSettingsPatch,
  onCommit?: (before: Record<string, unknown>, after: Record<string, unknown>) => void,
): Promise<OriWorkspaceSettings> {
  const validated = OriSettingsPatchSchema.parse(patch);
  for (const field of ["hidden", "filter"] as const) {
    const expression = validated[field];
    if (expression === undefined) continue;
    try {
      validateQuery(expression);
    } catch (error) {
      throw new OriRepositoryError(`Invalid ${field}: ${error instanceof Error ? error.message : String(error)}`);
    }
  }
  return withWorkspaceStateWrite(root, async () => {
    const stored = OriWorkspaceSettingsFileSchema.parse(await readWorkspaceJson(root, ORI_SETTINGS_PATH));
    const current = resolveSettings(stored);
    const currentFields = { ...current, opencodeServers: current.integrations.opencode.servers };
    if (expected) {
      for (const field of Object.keys(OriSettingsPatchSchema.shape)) {
        const before = Reflect.get(expected, field);
        if (before !== undefined && JSON.stringify(Reflect.get(currentFields, field)) !== JSON.stringify(before)) {
          throw new OriRepositoryError(`The ${field} setting changed elsewhere; reload before saving`, 409);
        }
      }
    }
    const { opencodeServers, ...fields } = validated;
    const next = {
      ...stored,
      ...fields,
      integrations: {
        ...stored.integrations,
        opencode: {
          ...stored.integrations.opencode,
          ...(opencodeServers === undefined ? {} : { servers: opencodeServers }),
        },
      },
    };
    const result = resolveSettings(next);
    await writeWorkspaceJson(root, ORI_SETTINGS_PATH, next);
    onCommit?.(stored, next);
    return result;
  });
}

export async function remapWorkspaceDestinations(root: string, from: string, to: string): Promise<void> {
  await withWorkspaceStateWrite(root, async () => {
    const stored = OriWorkspaceSettingsFileSchema.parse(await readWorkspaceJson(root, ORI_SETTINGS_PATH));
    let changed = false;
    for (const field of ["defaultParent", "todoParent", "viewParent", "notesParent"] as const) {
      const path = stored[field];
      if (path !== undefined && (path === from || path.startsWith(`${from}/`))) {
        stored[field] = to + path.slice(from.length);
        changed = true;
      }
    }
    if (changed) await writeWorkspaceJson(root, ORI_SETTINGS_PATH, stored);
  });
}

function parentPath(path: string): string {
  const separator = path.lastIndexOf("/");
  return separator === -1 ? "" : path.slice(0, separator);
}

export async function remapWorkspacePathState(root: string, from: string, to: string | null): Promise<void> {
  return remapWorkspacePathStates(root, [{ from, to }]);
}

export async function remapWorkspacePathStates(
  root: string,
  mappings: Array<{ from: string; to: string | null }>,
  onSettingsCommit?: (before: Record<string, unknown>, after: Record<string, unknown>) => void,
  remapSettings = true,
): Promise<void> {
  if (mappings.length === 0) return;
  await withWorkspaceStateWrite(root, async () => {
    const settingsBefore = await readWorkspaceJson(root, ORI_SETTINGS_PATH);
    const viewStateBefore = await readWorkspaceJson(root, ORI_VIEW_STATE_PATH);
    const settingsBeforeRecord = z.record(z.unknown()).parse(settingsBefore ?? {});
    const settings = OriWorkspaceSettingsFileSchema.parse(settingsBefore);
    const viewState = OriViewStateSchema.safeParse(viewStateBefore);
    const state = viewState.success ? viewState.data : OriViewStateSchema.parse({});
    const mappingFor = (path: string) => mappings.find(({ from }) => path === from || path.startsWith(`${from}/`));
    let settingsChanged = false;
    for (const field of (remapSettings ? ["defaultParent", "todoParent", "viewParent", "notesParent"] as const : [])) {
      const path = settings[field];
      if (path === undefined) continue;
      const mapping = mappingFor(path);
      if (mapping && mapping.to !== null) {
        const suffix = path.slice(mapping.from.length);
        settings[field] = mapping.to ? mapping.to + suffix : suffix.replace(/^\//, "");
        settingsChanged = true;
      }
    }
    if (remapSettings && settings.favourites) {
      settings.favourites = settings.favourites.map((path) => {
        const mapping = mappingFor(path);
        if (!mapping || mapping.to === null) return path;
        settingsChanged = true;
        return mapping.to + path.slice(mapping.from.length);
      });
    }
    const entries = state.entries.flatMap((entry) => {
      const hostMapping = mappingFor(entry.hostPath);
      const pathMapping = mappingFor(entry.path);
      if (hostMapping?.to === null || pathMapping?.to === null) return [];
      const remap = (path: string, mapping: typeof hostMapping) => {
        if (!mapping || mapping.to === null) return path;
        const suffix = path.slice(mapping.from.length);
        return mapping.to ? mapping.to + suffix : suffix.replace(/^\//, "");
      };
      const path = remap(entry.path, pathMapping);
      const movedEntry = entry.path === pathMapping?.from && entry.hostPath === parentPath(entry.path);
      const hostPath = movedEntry ? parentPath(path) : remap(entry.hostPath, hostMapping);
      return hostPath === entry.hostPath && path === entry.path
        ? [entry]
        : [{ ...entry, hostPath, path }];
    });
    const collapsedMetadata = state.collapsedMetadata.flatMap((path) => {
      const mapping = mappingFor(path);
      if (!mapping) return [path];
      if (mapping.to === null) return [];
      const suffix = path.slice(mapping.from.length);
      return [mapping.to ? mapping.to + suffix : suffix.replace(/^\//, "")];
    });
    const stateChanged = !viewState.success || entries.length !== state.entries.length ||
      entries.some((entry, index) => entry !== state.entries[index]) ||
      collapsedMetadata.some((path, index) => path !== state.collapsedMetadata[index]) ||
      collapsedMetadata.length !== state.collapsedMetadata.length;
    if (!settingsChanged && !stateChanged) return;
    let wroteSettings = false;
    try {
      if (settingsChanged) {
        await writeWorkspaceJson(root, ORI_SETTINGS_PATH, settings);
        wroteSettings = true;
      }
      if (stateChanged) await writeWorkspaceJson(root, ORI_VIEW_STATE_PATH, { ...state, entries, collapsedMetadata });
      if (settingsChanged) onSettingsCommit?.(settingsBeforeRecord, z.record(z.unknown()).parse(settings));
    } catch (error) {
      if (wroteSettings) {
        try {
          await writeWorkspaceJson(root, ORI_SETTINGS_PATH, settingsBefore);
        } catch (rollbackError) {
          throw new OriRepositoryError(`Could not roll back workspace settings after path remap failure: ${String(rollbackError)}`);
        }
      }
      throw error;
    }
  });
}

function isErrno(error: unknown, code: string): boolean {
  return error instanceof Error && Reflect.get(error, "code") === code;
}
