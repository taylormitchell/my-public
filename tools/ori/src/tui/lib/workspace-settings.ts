import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { editSourceFile } from "./source-editor";
import type { VisibilitySettings } from "../../shared/filter";

/**
 * Writes `hidden` and/or `filter` into `.ori/settings.json`, keeping every
 * other key. The legacy `globalFilter` spellings are dropped once `filter`
 * has been written so the file has one source of truth.
 */
export function saveVisibilitySettings(
  path: string,
  patch: Partial<VisibilitySettings>,
): void {
  const current = readSettingsRecord(path);
  delete current.globalFilter;
  delete current.globalFilterPredicates;
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(
    path,
    `${JSON.stringify({ ...current, ...patch }, null, 2)}\n`,
    "utf8",
  );
}

function readSettingsRecord(path: string): Record<string, unknown> {
  if (!existsSync(path)) return {};
  const value: unknown = JSON.parse(readFileSync(path, "utf8"));
  return value !== null && typeof value === "object" && !Array.isArray(value)
    ? Object.fromEntries(Object.entries(value))
    : {};
}

export function editWorkspaceSettings(
  path: string,
  settings: VisibilitySettings & {
    defaultParent: string;
    todoParent: string;
    viewParent: string;
  },
): void {
  if (!existsSync(path)) {
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, `${JSON.stringify(settings, null, 2)}\n`, "utf8");
  }
  editSourceFile(path);
}
