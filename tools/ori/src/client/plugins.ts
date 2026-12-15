/**
 * What a client does with plugins, written once for every client (docs/PLUGINS.md): the generic form a command
 * asks its input in, the effects a command returns, and the rows of a link's details page. A client only draws
 * a `FormController`'s state and a list of `DetailRow`s; nothing here or there names a plugin.
 */
import { createStore, type StoreApi } from "zustand/vanilla";
import type { OriLinkSearchResponse, OriPluginsCommandRunResponse, OriPluginsCommandsResponse } from "../sdk/client";
import { formatError, type OriStore } from "./store";
import type { LinkDetails } from "./types";

export type PluginCommands = OriPluginsCommandsResponse;
export type PluginCommand = PluginCommands["commands"][number];
export type LinkProviderInfo = PluginCommands["providers"][number];
export type CommandEffect = OriPluginsCommandRunResponse["effects"][number];
export type LinkResult = OriLinkSearchResponse["results"][number];

export type FormOption = { value: string; label: string; description?: string };

export type FormField = {
  name: string;
  label: string;
  required: boolean;
  kind: "text" | "multiline" | "choice" | "link";
  /** A choice's options when they are known up front; `FormSpec.options` answers for a `dynamic` one. */
  options?: FormOption[];
  dynamic?: boolean;
  /** The provider a `link` field searches; every provider that can search when absent. */
  provider?: string;
  /** Whether the field only offers providers that can send, as an assignee must. */
  send?: boolean;
};

/** A form a client draws: what it is for, its fields, how a choice or a link field gets its options, and what submitting does. */
export type FormSpec = {
  title: string;
  /** Lines above the fields that say what the form acts on. */
  summary?: string[];
  submitLabel: string;
  fields: FormField[];
  options?(field: string, values: Record<string, string>): Promise<FormOption[]>;
  search?(provider: string | undefined, query: string, send?: boolean): Promise<LinkResult[]>;
  /** Throws a message when it fails, which the form shows and stays open on. */
  submit(values: Record<string, string>, labels: Record<string, string>): Promise<void>;
};

export type FormState = {
  values: Record<string, string>;
  /** What a chosen link shows in its field, since its value is its URI. */
  labels: Record<string, string>;
  options: Record<string, FormOption[]>;
  loading: Record<string, boolean>;
  busy: boolean;
  error: string | null;
};

export type FormController = {
  spec: FormSpec;
  store: StoreApi<FormState>;
  /** Sets a field, and asks again for the choice fields after it, whose options may depend on it. */
  set(name: string, value: string, label?: string): void;
  search(field: FormField, query: string): Promise<LinkResult[]>;
  canSubmit(state: FormState): boolean;
  /** Submits when every required field has a value; resolves to whether the form is done. */
  submit(): Promise<boolean>;
};

const DEFAULT_OPTION: FormOption = { value: "", label: "Default" };

export function createForm(spec: FormSpec): FormController {
  const options: Record<string, FormOption[]> = {};
  const values: Record<string, string> = {};
  for (const field of spec.fields) {
    values[field.name] = "";
    if (field.kind === "choice") {
      options[field.name] = withDefault(field, field.options ?? []);
      values[field.name] = options[field.name]![0]?.value ?? "";
    }
  }
  const store = createStore<FormState>(() => ({ values, labels: {}, options, loading: {}, busy: false, error: null }));
  let generation = 0;

  const resolveFrom = async (index: number): Promise<void> => {
    const mine = ++generation;
    for (const field of spec.fields.slice(index)) {
      if (field.kind !== "choice" || !field.dynamic) continue;
      store.setState((state) => ({ loading: { ...state.loading, [field.name]: true } }));
      let found: FormOption[] = [];
      let error: string | null = null;
      try {
        found = await spec.options!(field.name, store.getState().values);
      } catch (thrown) {
        error = formatError(thrown);
      }
      if (mine !== generation) return;
      const list = withDefault(field, found);
      store.setState((state) => ({
        options: { ...state.options, [field.name]: list },
        values: { ...state.values, [field.name]: list.some((option) => option.value === state.values[field.name]) ? state.values[field.name]! : list[0]?.value ?? "" },
        loading: { ...state.loading, [field.name]: false },
        error,
      }));
    }
  };
  void resolveFrom(0);

  return {
    spec,
    store,
    set: (name, value, label) => {
      store.setState((state) => ({
        values: { ...state.values, [name]: value },
        labels: label === undefined ? state.labels : { ...state.labels, [name]: label },
        error: null,
      }));
      const index = spec.fields.findIndex((field) => field.name === name);
      if (spec.fields.slice(index + 1).some((field) => field.kind === "choice" && field.dynamic)) void resolveFrom(index + 1);
    },
    search: (field, query) => spec.search!(field.provider, query, field.send),
    canSubmit: (state) => spec.fields.every((field) => !field.required || state.values[field.name]!.trim() !== ""),
    submit: async () => {
      const state = store.getState();
      if (state.busy) return false;
      const missing = spec.fields.find((field) => field.required && state.values[field.name]!.trim() === "");
      if (missing) {
        store.setState({ error: `${missing.label} is required` });
        return false;
      }
      store.setState({ busy: true, error: null });
      try {
        await spec.submit(state.values, state.labels);
        store.setState({ busy: false });
        return true;
      } catch (thrown) {
        store.setState({ busy: false, error: formatError(thrown) });
        return false;
      }
    },
  };
}

function withDefault(field: FormField, list: FormOption[]): FormOption[] {
  return field.required ? list : [DEFAULT_OPTION, ...list];
}

/** The form of a plugin command: its input fields, with choices and links answered by the server. */
export function pluginCommandForm(store: OriStore, command: PluginCommand, paths: string[], run: (values: Record<string, string>) => Promise<void>): FormSpec {
  return {
    title: command.name.replace(/…$/, ""),
    submitLabel: command.name.replace(/…$/, ""),
    fields: command.input.map((field) => ({ ...field, options: field.options })),
    options: (field, input) => store.getState().pluginCommandOptions({ id: command.id, field, paths, input }),
    search: (provider, query) => store.getState().searchLinks(provider, query),
    submit: run,
  };
}

/** What a client can do for an effect: open a page, go to an item, run a command in a terminal where it has one. */
export type EffectUi = {
  openUrl(url: string): void;
  go(place: { kind: "item"; path: string }): Promise<void>;
  /** Runs `argv` in the user's terminal and resolves to whether it did; null where the client has no terminal. */
  runTerminal: ((argv: string[]) => boolean) | null;
};

export function applyEffects(effects: CommandEffect[], ui: EffectUi, store: OriStore): void {
  const state = store.getState();
  for (const effect of effects) {
    switch (effect.kind) {
      case "open":
        ui.openUrl(effect.url);
        break;
      case "toast":
        if (effect.tone === "bad") store.setState({ error: effect.message, status: effect.message });
        else state.setStatus(effect.message);
        break;
      case "navigate":
        void ui.go({ kind: "item", path: effect.path });
        break;
      case "terminal":
        if (ui.runTerminal?.(effect.argv)) break;
        if (effect.fallbackUrl) ui.openUrl(effect.fallbackUrl);
        else state.setStatus("This client has no terminal to run that in");
        break;
    }
  }
}

export type DetailRow = { label: string; value: string; tone?: "good" | "warn" | "bad"; url?: string };

const UNAVAILABLE = { unreachable: "Unreachable", missing: "Missing" } as const;


/** Every field of a link's details, one row each, for the link details page (VW-08). */
export function linkDetailsRows(uri: string, details: LinkDetails): DetailRow[] {
  const rows: DetailRow[] = [{ label: "Title", value: details.title ?? uri }];
  if (details.source) rows.push({ label: "Source", value: details.source });
  rows.push({ label: "State", value: details.stateLabel ? `${details.stateLabel} (${details.state})` : details.state });
  if (details.subtitle) rows.push({ label: "Subtitle", value: details.subtitle });
  for (const badge of details.badges ?? []) rows.push({ label: "Badge", value: badge.label, ...(badge.tone === "neutral" ? {} : { tone: badge.tone }) });
  for (const action of details.actions ?? []) rows.push({ label: "Action", value: action.label, url: action.url });
  if (details.unread) rows.push({ label: "Unread", value: details.unread.label, tone: "warn" });
  if (details.unavailable) rows.push({ label: "Unavailable", value: UNAVAILABLE[details.unavailable], tone: "bad" });
  if (details.open) rows.push({ label: "Opens", value: details.open, url: details.open });
  rows.push({ label: "Link", value: uri });
  rows.push({ label: "Provider", value: details.provider });
  if (details.updatedAt) rows.push({ label: "Updated", value: details.updatedAt });
  if (details.error) rows.push({ label: "Error", value: details.error, tone: "bad" });
  return rows;
}

/** The glyph-state words a provider's search result shows, as the details state would. */
export function resultState(result: Pick<LinkResult, "state" | "stateLabel">): string {
  return result.stateLabel ?? result.state ?? "";
}
