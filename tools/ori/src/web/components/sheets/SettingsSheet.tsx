import { useMemo, useState } from "react";
import { useOriStore } from "../../../client/store";
import type { SettingsPatch } from "../../../client/types";
import { store } from "../../lib/api";
import { activeBackend, backends, hasBackendChoice, selectBackend } from "../../lib/backend";
import { itemLabel } from "../../lib/item";
import { isContainer } from "../../../client/rows";
import { useSheet } from "../../lib/sheet";
import { BottomSheet } from "../ui/BottomSheet";
import { SearchPanel } from "../ui/SearchPanel";
import { useItemSearch } from "./search";
import { CHIP_KINDS, ChipPresenceSchema, DISPLAY_SETTINGS, DisplaySettingsSchema, type SettingField } from "../../../shared/display-settings";

type DestinationKey = "defaultParent" | "todoParent" | "viewParent" | "notesParent";
const destinationFields: Array<[DestinationKey, string]> = [
  ["defaultParent", "Default destination"],
  ["todoParent", "Todos destination"],
  ["viewParent", "Saved views destination"],
  ["notesParent", "Notes destination"],
];

export function SettingsSheet() {
  const config = useOriStore((state) => state.config);
  const itemsByPath = useOriStore((state) => state.itemsByPath);
  const currentPath = useOriStore((state) => state.currentPath);
  const directoriesByPath = useOriStore((state) => state.directoriesByPath);
  const queriesByPath = useOriStore((state) => state.queriesByPath);
  const routeLevels = useOriStore((state) => state.routeLevels);
  const searchLoading = useOriStore((state) => state.searchLoading);
  const pluginSettings = useOriStore((state) => state.plugins?.settings ?? []);
  const providers = useOriStore((state) => state.plugins?.providers ?? []);
  const [display, setDisplay] = useState<Record<string, unknown>>({});
  const [integrations, setIntegrations] = useState<Record<string, Record<string, unknown>>>({});
  const close = useSheet((state) => state.close);
  const [choosing, setChoosing] = useState<{ key: DestinationKey; label: string } | null>(null);
  const [query, setQuery] = useState("");
  const results = useItemSearch(query);
  const [values, setValues] = useState<SettingsPatch>(() => ({
    defaultParent: config?.defaultParent ?? "",
    todoParent: config?.todoParent ?? "",
    viewParent: config?.viewParent ?? "",
    notesParent: config?.notesParent ?? "",
    opencodeServers: config?.opencodeServers ?? [],
  }));
  const [error, setError] = useState<string | null>(null);
  const candidates = useMemo(() => {
    if (!config) return [];
    if (query.trim()) return results.filter(isContainer).map((item) => ({ path: item.path, label: itemLabel(item, config.workspaceRoot) }));
    const listing = directoriesByPath[currentPath];
    const queryDirectory = queriesByPath[currentPath];
    const entries = queryDirectory?.children ?? listing?.entries ?? [];
    const hidden = new Set(queryDirectory?.hiddenPaths ?? listing?.hiddenPaths ?? []);
    const filtered = new Set(queryDirectory?.filteredPaths ?? listing?.filteredPaths ?? []);
    const nearbyPaths = [
      currentPath,
      ...entries.filter((entry) => !hidden.has(entry.path) && !filtered.has(entry.path)).map((entry) => entry.target?.path ?? entry.path),
      ...routeLevels.slice(0, -1).reverse().map((level) => level.path),
      "",
      config.todoParent,
      config.viewParent,
      config.notesParent,
    ];
    const seen = new Set<string>();
    return nearbyPaths.flatMap((path) => {
      if (seen.has(path)) return [];
      seen.add(path);
      const item = itemsByPath[path];
      return item && isContainer(item) ? [{ path, label: itemLabel(item, config.workspaceRoot) }] : [];
    });
  }, [query, results, directoriesByPath, queriesByPath, currentPath, routeLevels, config, itemsByPath]);
  if (!config) return hasBackendChoice ? <BottomSheet title="Workspace settings" onClose={close}><BackendSetting /></BottomSheet> : null;
  const save = async () => {
    const patch: SettingsPatch = {
      ...values,
      defaultParent: values.defaultParent?.trim() ?? "",
      todoParent: values.todoParent?.trim() ?? "",
      viewParent: values.viewParent?.trim() ?? "",
      notesParent: values.notesParent?.trim() ?? "",
      ...(Object.keys(display).length ? { display } : {}),
      ...(Object.keys(integrations).length ? { integrations } : {}),
    };
    const expected = { defaultParent: config.defaultParent, todoParent: config.todoParent, viewParent: config.viewParent, notesParent: config.notesParent, opencodeServers: config.opencodeServers };
    if (!await store.getState().saveSettings(patch, expected)) {
      setError(store.getState().error ?? "Settings changed elsewhere. Reload and try again.");
      return;
    }
    close();
  };
  const chips = DisplaySettingsSchema.shape.chips.parse(display.chips ?? config.display.chips);
  const setChip = (key: string, value: string) => {
    const { [key]: _, ...rest } = chips;
    const presence = ChipPresenceSchema.safeParse(value);
    setDisplay((previous) => ({ ...previous, chips: presence.success ? { ...rest, [key]: presence.data } : rest }));
  };
  const closeChooser = () => { setChoosing(null); setQuery(""); };
  const chooseDestination = (path: string) => {
    if (!choosing) return;
    setValues((previous) => ({ ...previous, [choosing.key]: path }));
    closeChooser();
  };
  if (choosing) {
    return (
      <SearchPanel
        label={`Choose ${choosing.label}`}
        caption={choosing.label}
        placeholder="Search containers"
        query={query}
        onQuery={setQuery}
        onClose={closeChooser}
      >
        {candidates.map((candidate) => (
          <button key={candidate.path} type="button" className="result" onClick={() => chooseDestination(candidate.path)}>
            <span className="result-title">{candidate.label}</span>
            <span className="result-path">{candidate.path ? `/${candidate.path}` : "Workspace root"}</span>
          </button>
        ))}
        {query.trim() && searchLoading ? <p>Searching containers…</p> : null}
        {candidates.length === 0 && !searchLoading ? <p className="search-panel-empty">No matching containers</p> : null}
      </SearchPanel>
    );
  }
  return (
    <BottomSheet title="Workspace settings" onClose={close}>
      <BackendSetting />
      {destinationFields.map(([key, label]) => (
        <label className="form-field" key={key}>
          <span>{label}</span>
          <button type="button" aria-label={`Choose ${label}`} onClick={() => setChoosing({ key, label })}>
            {values[key] ? `/${values[key]}` : `${config.workspaceRoot?.split("/").filter(Boolean).at(-1) ?? "Workspace"} (root)`}
          </button>
        </label>
      ))}
      <label className="form-field">
        <span>OpenCode servers</span>
        <textarea value={(values.opencodeServers ?? []).join("\n")} onChange={(event) => setValues((previous) => ({ ...previous, opencodeServers: event.target.value.split(/\r?\n/).map((server) => server.trim()).filter(Boolean) }))} />
      </label>
      <h3 className="settings-section">Display</h3>
      {Object.entries(DISPLAY_SETTINGS).map(([key, field]) => (
        <SettingInput key={key} field={field} value={display[key] ?? Reflect.get(config.display, key)} onChange={(value) => setDisplay((previous) => ({ ...previous, [key]: value }))} />
      ))}
      <h3 className="settings-section">Chips on rows</h3>
      {[...CHIP_KINDS, ...providers.map(({ id }): [string, string] => [id, `Plugin status: ${id}`])].map(([key, label]) => (
        <label className="form-field inline" key={key}>
          <span>{label}</span>
          <select aria-label={`${label} chip`} value={chips[key] ?? ""} onChange={(event) => setChip(key, event.target.value)}>
            <option value="">Default</option>
            <option value="standing">Always</option>
            <option value="quiet">On hover</option>
            <option value="hidden">Hidden</option>
          </select>
        </label>
      ))}
      {pluginSettings.map((section) => (
        <section key={section.plugin} aria-label={`${section.name} settings`}>
          <h3 className="settings-section">{section.name}</h3>
          {section.fields.map((field) => {
            const stored = config.integrations[section.plugin];
            const value = integrations[section.plugin]?.[field.key] ?? (typeof stored === "object" && stored !== null ? Reflect.get(stored, field.key) : undefined) ?? field.default;
            const change = (next: unknown) => setIntegrations((previous) => ({ ...previous, [section.plugin]: { ...previous[section.plugin], [field.key]: next } }));
            return <SettingInput key={field.key} field={field} value={value} onChange={change} />;
          })}
        </section>
      ))}
      {error ? <p role="alert">{error}</p> : null}
      <div className="sheet-form-actions">
        <button type="button" onClick={close}>Cancel</button>
        <button type="button" data-dialog-save aria-keyshortcuts="Meta+Enter Control+Enter" onClick={() => void save()}>Save</button>
      </div>
    </BottomSheet>
  );
}

/** One setting a settings form shows, core or a plugin's, drawn from its declaration. */
function SettingInput({ field, value, onChange }: { field: SettingField; value: unknown; onChange: (value: unknown) => void }) {
  const description = field.description ? <span className="setting-description">{field.description}</span> : null;
  if (field.kind === "toggle") {
    return (
      <label className="form-field setting-toggle">
        <input type="checkbox" checked={typeof value === "boolean" ? value : field.default} onChange={(event) => onChange(event.target.checked)} />
        <span>{field.label}</span>
        {description}
      </label>
    );
  }
  return (
    <label className="form-field">
      <span>{field.label}</span>
      {field.kind === "choice"
        ? <select value={typeof value === "string" ? value : field.default} onChange={(event) => onChange(event.target.value)}>
            {field.options.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}
          </select>
        : <input value={typeof value === "string" ? value : field.default} onChange={(event) => onChange(event.target.value)} />}
      {description}
    </label>
  );
}

function BackendSetting() {
  const [error, setError] = useState<string | null>(null);
  if (!hasBackendChoice) return null;
  return <>
    <label className="form-field">
      <span>Backend</span>
      <select aria-label="Backend" aria-describedby="backend-note" value={activeBackend.name} onChange={(event) => {
        try { selectBackend(event.target.value); }
        catch { setError("Could not save the backend choice in this browser."); }
      }}>
        {backends.map((backend) => <option key={backend.name} value={backend.name}>{backend.name}</option>)}
      </select>
      <span id="backend-note">Changing backend reloads Ori. Unsaved settings are not applied.</span>
    </label>
    {error ? <p role="alert">{error}</p> : null}
  </>;
}
