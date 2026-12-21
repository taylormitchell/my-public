import { z } from "zod";
import { OriRepositoryError } from "./repository-error";
import { DEFAULT_FILTER, DEFAULT_HIDDEN } from "../shared/filter";
import { validateQuery } from "./query-validation";
import { readWorkspaceJson, withWorkspaceStateWrite, writeWorkspaceJson } from "./workspace-state";
import { FavouritePathsSchema, OriIgnorePatternsSchema, OriIgnoreSettingsSchema, OriSettingsPatchSchema, WorkspaceItemPathSchema, type OriSettingsPatch } from "./settings-schema";
import { ORI_VIEW_STATE_PATH, OriViewStateSchema } from "./view-state";
import { DisplaySettingsSchema, type DisplaySettings } from "../shared/display-settings";
export { OriSettingsPatchSchema, WorkspaceItemPathSchema, type OriSettingsPatch } from "./settings-schema";

export const ORI_SETTINGS_PATH = ".ori/settings.json";

/** Clients still read and write the OpenCode servers a workspace enables as `opencodeServers`, which lives in `integrations.opencode.servers` until their settings move to plugin forms. */
const LegacyServersSchema = z.array(z.string().trim().min(1)).default([]).transform((servers) => [...new Set(servers)]);

function legacyServers(integrations: Record<string, unknown>): string[] {
  const opencode = integrations.opencode;
  return LegacyServersSchema.parse(typeof opencode === "object" && opencode !== null ? Reflect.get(opencode, "servers") : undefined);
}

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
    display: z.record(z.unknown()).optional(),
    integrations: z.record(z.unknown()).default({}),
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
  opencodeServers: string[];
  display: DisplaySettings;
  /** Each plugin's section, which the plugin parses itself. */
  integrations: Record<string, unknown>;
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
    opencodeServers: legacyServers(settings.integrations),
    display: DisplaySettingsSchema.parse(settings.display ?? {}),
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
    if (expected) {
      for (const field of Object.keys(OriSettingsPatchSchema.shape)) {
        const before = Reflect.get(expected, field);
        if (before !== undefined && JSON.stringify(Reflect.get(current, field)) !== JSON.stringify(before)) {
          throw new OriRepositoryError(`The ${field} setting changed elsewhere; reload before saving`, 409);
        }
      }
    }
    const { opencodeServers, display, integrations: sections, ...fields } = validated;
    const integrations = { ...stored.integrations };
    const section = (id: string) => {
      const value = integrations[id];
      return typeof value === "object" && value !== null ? value : {};
    };
    for (const [id, patched] of Object.entries(sections ?? {})) integrations[id] = { ...section(id), ...patched };
    if (opencodeServers !== undefined) integrations.opencode = { ...section("opencode"), servers: opencodeServers };
    const next = {
      ...stored,
      ...fields,
      ...(display === undefined ? {} : { display: { ...stored.display, ...display } }),
      integrations,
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
    const remapMetadata = (paths: string[]) => paths.flatMap((path) => {
      const mapping = mappingFor(path);
      if (!mapping) return [path];
      if (mapping.to === null) return [];
      const suffix = path.slice(mapping.from.length);
      return [mapping.to ? mapping.to + suffix : suffix.replace(/^\//, "")];
    });
    const collapsedMetadata = remapMetadata(state.collapsedMetadata);
    const expandedMetadata = remapMetadata(state.expandedMetadata);
    const sameList = (next: string[], before: string[]) => next.length === before.length && next.every((path, index) => path === before[index]);
    const stateChanged = !viewState.success || entries.length !== state.entries.length ||
      entries.some((entry, index) => entry !== state.entries[index]) ||
      !sameList(collapsedMetadata, state.collapsedMetadata) || !sameList(expandedMetadata, state.expandedMetadata);
    if (!settingsChanged && !stateChanged) return;
    let wroteSettings = false;
    try {
      if (settingsChanged) {
        await writeWorkspaceJson(root, ORI_SETTINGS_PATH, settings);
        wroteSettings = true;
      }
      if (stateChanged) await writeWorkspaceJson(root, ORI_VIEW_STATE_PATH, { ...state, entries, collapsedMetadata, expandedMetadata });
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
