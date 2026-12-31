/* tslint:disable */
/* eslint-disable */
export function commandCatalogue(): string;
/**
 * The schedule JSON a quick schedule action writes over `schedule` (JSON), or `null` when it cannot be computed.
 */
export function quickSchedule(schedule: string, action: string, today: string): string;
export function quickScheduleHint(action: string, today: string): string;
export function itemExpandable(item: string): boolean;
export function stateLabels(): string;
/**
 * What brings `theirs` into the text typed over `was` (`merge::merge_utf16`), as JSON.
 */
export function mergeText(was: string, mine: string, theirs: string): string;
/**
 * What a file with this name is (`files::file_kind`), as JSON.
 */
export function fileKind(name: string): string;
/**
 * A CSV or TSV file's rows of cells (`files::parse_delimited`), as JSON.
 */
export function parseDelimited(text: string, delimiter: string): string;
/**
 * A Markdown document split around its tables (`markdown::split_tables`), as JSON.
 */
export function markdownBlocks(text: string): string;
export function itemStates(items: string, today: string): string;
export function draft(request: string): string;
export function select(request: string): string;
export function phoneMenu(kind: string, entries: string): string;
export function settingsForm(plugins: string, display: string, integrations: string): string;
export function settingsPatch(changes: string, display: string): string;
export function resolveDrop(candidates: string, gap: number, requested_depth: number, page_path: string): string;
export function pageGroup(layout: string | null | undefined, zoom_active: boolean, chosen: string | null | undefined, item: string): string;
export function groupingLabel(layout: string | null | undefined, zoom_active: boolean, chosen: string | null | undefined, item: string): string;
export class Store {
  free(): void;
  beginWrite(): number;
  settleFresh(page_json: string): void;
  constructor();
  held(kind: string, path: string): string | undefined;
  hint(path: string, kind: string): void;
  guard(write: number, kind: string, path: string): void;
  /**
   * The reads the page waits on, as `[{id, kind, path, route, body}]`; answer each with `receive`.
   */
  reads(page_json: string): string;
  ready(page_json: string): boolean;
  wrote(written_json?: string | null): void;
  /**
   * Ends a write; `written` is `{paths, replaces?, placement?}` (`Written`) when the client knows what it wrote.
   */
  finish(write: number, ok: boolean, written_json?: string | null): void;
  forget(kind: string, path: string): void;
  changed(): void;
  /**
   * A read's answer (its JSON) or its error; answers what the store took as `[{kind, path, merged}]`. A merged one's
   * answer is `held`'s, the others' the one the client sent.
   */
  receive(id: number, answer?: string | null, failure?: string | null): string;
  predicted(write: number, prediction: string): void;
}
export class View {
  free(): void;
  fieldBlock(item: string, options: string, base: string, depth: number, away: boolean): string;
  constructor();
  put(kind: string, key: string, json: string): void;
  rows(options: string): string;
  remove(kind: string, key: string): void;
  screen(options: string, request: string): string;
  compose(event: string): string;
  predict(request: string): string;
  commands(options: string, request: string): string;
  creation(options: string, request: string): string;
  placement(options: string, request: string): string;
}

export type InitInput = RequestInfo | URL | Response | BufferSource | WebAssembly.Module;

export interface InitOutput {
  readonly memory: WebAssembly.Memory;
  readonly __wbg_store_free: (a: number, b: number) => void;
  readonly store_beginWrite: (a: number) => number;
  readonly store_changed: (a: number) => void;
  readonly store_finish: (a: number, b: number, c: number, d: number, e: number, f: number) => void;
  readonly store_forget: (a: number, b: number, c: number, d: number, e: number, f: number) => void;
  readonly store_guard: (a: number, b: number, c: number, d: number, e: number, f: number, g: number) => void;
  readonly store_held: (a: number, b: number, c: number, d: number, e: number, f: number) => void;
  readonly store_hint: (a: number, b: number, c: number, d: number, e: number) => void;
  readonly store_new: () => number;
  readonly store_predicted: (a: number, b: number, c: number, d: number, e: number) => void;
  readonly store_reads: (a: number, b: number, c: number, d: number) => void;
  readonly store_ready: (a: number, b: number, c: number, d: number) => void;
  readonly store_receive: (a: number, b: number, c: number, d: number, e: number, f: number, g: number) => void;
  readonly store_settleFresh: (a: number, b: number, c: number, d: number) => void;
  readonly store_wrote: (a: number, b: number, c: number, d: number) => void;
  readonly __wbg_view_free: (a: number, b: number) => void;
  readonly commandCatalogue: (a: number) => void;
  readonly draft: (a: number, b: number, c: number) => void;
  readonly fileKind: (a: number, b: number, c: number) => void;
  readonly groupingLabel: (a: number, b: number, c: number, d: number, e: number, f: number, g: number, h: number) => void;
  readonly itemExpandable: (a: number, b: number, c: number) => void;
  readonly itemStates: (a: number, b: number, c: number, d: number, e: number) => void;
  readonly markdownBlocks: (a: number, b: number, c: number) => void;
  readonly mergeText: (a: number, b: number, c: number, d: number, e: number, f: number, g: number) => void;
  readonly pageGroup: (a: number, b: number, c: number, d: number, e: number, f: number, g: number, h: number) => void;
  readonly parseDelimited: (a: number, b: number, c: number, d: number) => void;
  readonly phoneMenu: (a: number, b: number, c: number, d: number, e: number) => void;
  readonly quickSchedule: (a: number, b: number, c: number, d: number, e: number, f: number, g: number) => void;
  readonly quickScheduleHint: (a: number, b: number, c: number, d: number, e: number) => void;
  readonly resolveDrop: (a: number, b: number, c: number, d: number, e: number, f: number, g: number) => void;
  readonly select: (a: number, b: number, c: number) => void;
  readonly settingsForm: (a: number, b: number, c: number, d: number, e: number, f: number, g: number) => void;
  readonly settingsPatch: (a: number, b: number, c: number, d: number, e: number) => void;
  readonly stateLabels: (a: number) => void;
  readonly view_commands: (a: number, b: number, c: number, d: number, e: number, f: number) => void;
  readonly view_compose: (a: number, b: number, c: number, d: number) => void;
  readonly view_creation: (a: number, b: number, c: number, d: number, e: number, f: number) => void;
  readonly view_fieldBlock: (a: number, b: number, c: number, d: number, e: number, f: number, g: number, h: number, i: number, j: number) => void;
  readonly view_new: () => number;
  readonly view_placement: (a: number, b: number, c: number, d: number, e: number, f: number) => void;
  readonly view_predict: (a: number, b: number, c: number, d: number) => void;
  readonly view_put: (a: number, b: number, c: number, d: number, e: number, f: number, g: number, h: number) => void;
  readonly view_remove: (a: number, b: number, c: number, d: number, e: number) => void;
  readonly view_rows: (a: number, b: number, c: number, d: number) => void;
  readonly view_screen: (a: number, b: number, c: number, d: number, e: number, f: number) => void;
  readonly __wbindgen_add_to_stack_pointer: (a: number) => number;
  readonly __wbindgen_export_0: (a: number, b: number) => number;
  readonly __wbindgen_export_1: (a: number, b: number, c: number, d: number) => number;
  readonly __wbindgen_export_2: (a: number, b: number, c: number) => void;
}

export type SyncInitInput = BufferSource | WebAssembly.Module;
/**
* Instantiates the given `module`, which can either be bytes or
* a precompiled `WebAssembly.Module`.
*
* @param {{ module: SyncInitInput }} module - Passing `SyncInitInput` directly is deprecated.
*
* @returns {InitOutput}
*/
export function initSync(module: { module: SyncInitInput } | SyncInitInput): InitOutput;

/**
* If `module_or_path` is {RequestInfo} or {URL}, makes a request and
* for everything else, calls `WebAssembly.instantiate` directly.
*
* @param {{ module_or_path: InitInput | Promise<InitInput> }} module_or_path - Passing `InitInput` directly is deprecated.
*
* @returns {Promise<InitOutput>}
*/
export default function __wbg_init (module_or_path?: { module_or_path: InitInput | Promise<InitInput> } | InitInput | Promise<InitInput>): Promise<InitOutput>;
