// The component parity check (design/parity/README.md). Each client draws the stories in design/parity/stories.json on the look
// seed and reports the components and variants it drew; the report joins them with the component catalogue
// (design/workbench/components.json), the objects catalogue and the exceptions file into design/parity/components.md.
//
//   bun scripts/parity-components.ts objects    derive design/parity/objects.json from ori-data's and ori-view's types
//   bun scripts/parity-components.ts web        web desktop and web phone (Playwright), after `bun run build:web`
//   bun scripts/parity-components.ts desktop    the macOS app's element tree (`--tree`), on the Mac after a release build
//   bun scripts/parity-components.ts ios        the iOS app's accessibility tree (the ParityStories UI suite), on the Mac
//   bun scripts/parity-components.ts report     write design/parity/components.md from the checked-in drawn/<client>.json
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { Browser } from "@playwright/test";
import { addressUrl } from "../src/shared/address";
import { byId, componentId, components, glyphStates, json, lookServer, ori, parseTag, read, runDesktop, runWebSteps, stories, type Component, type Story } from "./parity-lib";

const write = (path: string, value: string) => {
  mkdirSync(join(ori, path, ".."), { recursive: true });
  writeFileSync(join(ori, path), value);
};

/** What one story drew: component name -> dimension -> the values seen. */
export type Drawn = Record<string, Record<string, string[]>>;
type Manifest = { client: string; locator: string; stories: Record<string, Drawn> };
type Exception = { subject: string | string[]; client: string; pa?: string; todo?: string };

const CLIENTS = ["web-desktop", "web-phone", "desktop", "ios", "tui"] as const;
type Client = (typeof CLIENTS)[number];

function note(drawn: Drawn, name: string | undefined, variants: Record<string, string> = {}) {
  if (!name || !components[name]) return;
  const seen = (drawn[name] ??= {});
  const declared = components[name].variants ?? {};
  for (const [dimension, value] of Object.entries(variants)) {
    if (!value || !(dimension in declared)) continue;
    const values = (seen[dimension] ??= []);
    if (!values.includes(value)) values.push(value);
  }
}

const sortValues = (drawn: Drawn) => { for (const seen of Object.values(drawn)) for (const values of Object.values(seen)) values.sort(); return drawn; };

function saveManifest(manifest: Manifest) {
  for (const drawn of Object.values(manifest.stories)) sortValues(drawn);
  write(`design/parity/drawn/${manifest.client}.json`, `${JSON.stringify(manifest, null, 2)}\n`);
  console.log(`wrote design/parity/drawn/${manifest.client}.json`);
}

// Objects ----------------------------------------------------------------------------------------------------------------

/** The fields of a Rust struct, camelCased as serde writes them (`rename_all = "camelCase"`, or a field's own `rename`). */
function rustFields(source: string, struct: string): { name: string; type: string; doc: string }[] {
  const body = source.slice(source.indexOf(`pub struct ${struct} {`)).split("\n}")[0]!;
  const fields: { name: string; type: string; doc: string }[] = [];
  let rename: string | undefined;
  let doc = "";
  for (const line of body.split("\n").slice(1)) {
    const renamed = line.match(/#\[serde\(rename = "([^"]+)"/);
    if (renamed) rename = renamed[1];
    const comment = line.match(/^\s*\/\/\/\s?(.*)/);
    if (comment) doc += `${doc ? " " : ""}${comment[1]}`;
    const field = line.match(/^\s*pub (\w+): (.+),\s*$/);
    if (!field) continue;
    if (field[1] !== "item") fields.push({ name: rename ?? field[1]!.replace(/_(\w)/g, (_, c: string) => c.toUpperCase()), type: field[2]!, doc });
    rename = undefined;
    doc = "";
  }
  return fields;
}

const rustArray = (source: string, name: string) => [...source.match(new RegExp(`const ${name}: \\[&str; \\d+\\] = \\[([^\\]]+)\\]`))![1]!.matchAll(/"([^"]+)"/g)].map((m) => m[1]!);

function objects() {
  const model = read("core/ori-data/src/model.rs");
  const fields = read("core/ori-view/src/fields.rs");
  const item = rustFields(model, "Item");
  const entry = rustFields(model, "Entry");
  const file = rustFields(model, "FileContent");
  const fieldOrder = rustArray(fields, "FIELD_ORDER");
  const listing = rustArray(fields, "LISTING_FIELDS");
  const relationshipTypes = /Link|LinkedItem|Vec<LinkedItem>|LatestComment/;
  const internal = new Set(["frontmatter", "entryKind", "editableSource", "owner"]);
  const itemAttributes = item.filter((f) => !internal.has(f.name) && !relationshipTypes.test(f.type) && f.name !== "targetPath" && f.name !== "hasChildren").map((f) => ({ name: f.name, from: `ori-data Item.${f.name}` }));
  const itemRelationships = [
    { name: "parent", from: "ori-data Item.path" },
    ...item.filter((f) => f.name === "hasChildren").map(() => ({ name: "children", from: "ori-data Item.hasChildren" })),
  ];
  const linked = item.filter((f) => relationshipTypes.test(f.type)).map((f) => ({ name: f.name === "latestComment" ? "comments" : f.name, from: `ori-data Item.${f.name}` }));
  const frontmatter = (names: string[]) => names.map((name) => ({ name, from: "ori-view fields.rs FIELD_ORDER" }));
  const todoFields = fieldOrder.filter((name) => !listing.includes(name));
  const catalogue = {
    _help: "Generated by `bun scripts/parity-components.ts objects` from core/ori-data/src/model.rs (Item, Entry, FileContent) and core/ori-view/src/fields.rs (FIELD_ORDER, LISTING_FIELDS); do not edit. Each object's attributes and relationships, named as the API's JSON names them. The components that show an attribute are in design/workbench/components.json (`shows`).",
    objects: {
      item: { term: "Item", attributes: itemAttributes, relationships: itemRelationships },
      todo: { term: "Titled item", extends: "item", attributes: frontmatter(todoFields).filter((f) => f.name !== "assignee"), relationships: [...linked.filter((f) => f.name !== "link"), { name: "children", from: "ori-data Item.hasChildren" }] },
      folder: { term: "Folder", extends: "item", attributes: frontmatter(listing), relationships: [{ name: "children", from: "ori-data Item.hasChildren" }, { name: "comments", from: "ori-data Item.latestComment" }] },
      text: { term: "Text", extends: "item", attributes: entry.filter((f) => f.name === "renderedText" || f.name === "presentationKind").map((f) => ({ name: f.name === "renderedText" ? "text" : f.name, from: `ori-data Entry.${f.name}` })), relationships: [] },
      file: { term: "Named file", extends: "item", attributes: file.filter((f) => f.name === "content" || f.name === "body").map((f) => ({ name: "body", from: `ori-data FileContent.${f.name}` })), relationships: [] },
      link: { term: "Link entry", extends: "item", attributes: [], relationships: linked.filter((f) => f.name === "link").map((f) => ({ ...f, name: "target" })) },
      symlink: { term: "Symlink entry", extends: "item", attributes: [], relationships: item.filter((f) => f.name === "targetPath").map((f) => ({ name: "targetPath", from: `ori-data Item.${f.name}` })) },
    },
  };
  write("design/parity/objects.json", `${JSON.stringify(catalogue, null, 2)}\n`);
  console.log("wrote design/parity/objects.json");
}

// Web --------------------------------------------------------------------------------------------------------------------

/** What web desktop or web phone drew in one story, on a fresh look server, so no story sees another's changes (scripts/parity-web.ts shares the browser). */
export async function webStoryDrawn(browser: Browser, story: Story, phone: boolean, lookEnv: Record<string, string> = {}): Promise<Drawn> {
  const server = await lookServer(0, lookEnv);
  const context = await browser.newContext(phone ? { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true } : { viewport: { width: 1280, height: 900 } });
  try {
    const page = await context.newPage();
    const url = story.page === "trash" ? "/?view=trash&design=on" : addressUrl(story.page, new URLSearchParams([["design", "on"]]));
    await page.goto(`${server.url}${url}`);
    await page.waitForLoadState("networkidle");
    await page.waitForTimeout(800);
    await runWebSteps(page, story.steps, phone);
    await page.waitForTimeout(500);
    const tags = await page.evaluate(() => {
      const roots: ParentNode[] = [document, ...Array.from(document.querySelectorAll(".pane .mirror"), (host) => host.shadowRoot).filter((root): root is ShadowRoot => !!root)];
      return roots.flatMap((root) => Array.from(root.querySelectorAll<HTMLElement>("[data-component]"), (element) => [element.dataset.component ?? "", element.dataset.variant ?? ""] as const));
    });
    const drawn: Drawn = {};
    for (const [names, variant] of tags) for (const id of names.split(" ").filter(Boolean)) note(drawn, byId.get(id), parseTag(`x ${variant}`)[1]);
    return sortValues(drawn);
  } finally {
    await context.close();
    server.stop();
  }
}

async function web() {
  if (!existsSync(join(ori, "dist/web/index.html"))) throw new Error("run `bun run build:web` first");
  const { chromium } = await import("@playwright/test");
  const browser = await chromium.launch();
  try {
    for (const client of ["web-desktop", "web-phone"] as const) {
      const manifest: Manifest = { client, locator: "data-component and data-variant on Ori web's elements", stories: {} };
      for (const story of stories) manifest.stories[story.id] = await webStoryDrawn(browser, story, client === "web-phone");
      saveManifest(manifest);
    }
  } finally {
    await browser.close();
  }
}

// macOS ------------------------------------------------------------------------------------------------------------------

type TreeElement = { key?: string; text?: string; label?: string };

function desktopDrawn(elements: TreeElement[]): Drawn {
  const drawn: Drawn = {};
  const locators = Object.entries(components).flatMap(([name, c]) => (c.clients?.desktop ?? []).map((pattern) => [name, new RegExp(pattern)] as const));
  for (const element of elements) {
    const key = element.key ?? "";
    const marker = key.match(/^component:\d+:(.*)$/);
    if (marker) {
      for (const tag of marker[1]!.split("|").filter(Boolean)) {
        const [id, variants] = parseTag(tag);
        note(drawn, byId.get(id), variants);
      }
      continue;
    }
    for (const [name, pattern] of locators) {
      if (!pattern.test(key)) continue;
      const variants: Record<string, string> = {};
      if (name === "Chip") variants.kind = key.split(":")[3] ?? "";
      if (name === "Field" && key.startsWith("hfield:")) variants.name = key.split(":").at(-1) ?? "";
      if (name === "Contents" && key === "rows") variants.state = element.text === "Nothing here" ? "empty" : element.text === "" ? "loading" : "ideal";
      if (name === "Toast") variants.kind = "error";
      if (name === "Item" && key.startsWith("trash-row:")) variants.placement = "trash";
      note(drawn, name, variants);
    }
  }
  return drawn;
}

async function desktop() {
  const binary = join(ori, "src/desktop/target/release/ori-desktop");
  if (!existsSync(binary)) throw new Error("build the app first: `cargo build --release` in src/desktop");
  const server = await lookServer(4794);
  const out = "/tmp/ori-parity-desktop";
  rmSync(out, { recursive: true, force: true });
  mkdirSync(out, { recursive: true });
  const manifest: Manifest = { client: "desktop", locator: "Rune element keys from `ori-desktop --tree`, and each row's `component:<uid>:<tag>` marker", stories: {} };
  try {
    for (const story of stories) {
      const tree = join(out, `${story.id}.json`);
      const run = runDesktop(binary, story, `${server.url}/api`, ["--tree", tree]);
      if (!existsSync(tree)) throw new Error(`${story.id}: no tree\n${run.stderr}`);
      manifest.stories[story.id] = desktopDrawn(JSON.parse(readFileSync(tree, "utf8")).elements);
    }
  } finally {
    server.stop();
  }
  saveManifest(manifest);
}

// iOS --------------------------------------------------------------------------------------------------------------------

function iosDrawn(description: string): Drawn {
  const drawn: Drawn = {};
  const states = glyphStates();
  const locators = Object.entries(components).flatMap(([name, c]) => (c.clients?.ios ?? []).map((pattern) => [name, pattern] as const));
  for (const line of description.split("\n")) {
    const type = line.match(/^\s*(?:→)?(\w+),/)?.[1] ?? "";
    const identifier = line.match(/identifier: '([^']*)'/)?.[1] ?? "";
    const label = line.match(/label: '([^']*)'/)?.[1] ?? "";
    for (const [name, pattern] of locators) {
      const typed = pattern.startsWith("type:");
      if (typed ? type.toLowerCase() !== pattern.slice(5).toLowerCase() : !new RegExp(pattern).test(identifier)) continue;
      const variants: Record<string, string> = {};
      if (name === "Chip") variants.kind = identifier.slice("chip-".length);
      if (name === "Glyph") variants.state = states.get(label) ?? "";
      if (name === "Glyph" && variants.state) variants.type = "todo";
      if (name === "Field") variants.name = identifier.slice("details-".length);
      note(drawn, name, variants);
    }
  }
  return drawn;
}

async function ios() {
  const out = "/tmp/ori-parity-ios";
  rmSync(out, { recursive: true, force: true });
  const run = Bun.spawnSync(["bun", "run", "ios:test", "ParityStories"], { cwd: ori, env: { ...process.env, ORI_PARITY_OUT: out }, stdout: "inherit", stderr: "inherit" });
  if (!existsSync(out)) throw new Error(`the ParityStories suite wrote nothing (exit ${run.exitCode})`);
  const manifest: Manifest = { client: "ios", locator: "accessibilityIdentifier and element type from the ParityStories UI suite's accessibility tree", stories: {} };
  for (const story of stories) {
    const file = join(out, `${story.id}.txt`);
    manifest.stories[story.id] = existsSync(file) ? iosDrawn(readFileSync(file, "utf8")) : {};
  }
  saveManifest(manifest);
}

// Report -----------------------------------------------------------------------------------------------------------------

function exceptions(): Exception[] {
  const path = "design/behavior/parity-exceptions.json";
  return existsSync(join(ori, path)) ? json(path).exceptions : [];
}

function report() {
  const manifests = new Map<Client, Manifest>();
  for (const client of CLIENTS) {
    const path = `design/parity/drawn/${client}.json`;
    if (existsSync(join(ori, path))) manifests.set(client, json(path));
  }
  const excepted = exceptions();
  const exception = (subject: string, client: Client) => excepted.find((e) => e.client === client && [e.subject].flat().some((s) => s === subject || (s.endsWith("*") && subject.startsWith(s.slice(0, -1)))));
  // Components the macOS app's row marker names (`component_tag` in src/desktop/src/view.rs), beside those its keys locate.
  const marked = new Set(["Item", "Glyph", "Label", "Comments", "Group heading", "Filtered row", "Ghost row", "Field", "Preview", "Contents"]);
  const tagged = (name: string, client: Client) => client === "desktop" && marked.has(name) ? true : client === "tui" ? false : client === "web-desktop" || client === "web-phone" ? components[name]!.web === true : (components[name]!.clients?.[client] ?? []).length > 0;
  /** The stories in which a client drew the component with the variant (any when `dimension` is unset), or null when nothing was collected. */
  const where = (client: Client, name: string, dimension?: string, values?: string[]) => {
    const manifest = manifests.get(client);
    if (!manifest) return null;
    return Object.entries(manifest.stories).filter(([, drawn]) => drawn[name] && (!dimension || (drawn[name]![dimension] ?? []).some((v) => !values || values.includes(v)))).map(([id]) => id);
  };
  const seeded = (name: string, dimension?: string, value?: string) => CLIENTS.some((client) => (where(client, name, dimension, value ? [value] : undefined) ?? []).length);
  const cell = (client: Client, subject: string, name: string, dimension?: string, value?: string): string => {
    if (client === "tui") return "out";
    if (!seeded(name, dimension, value)) return "unseeded";
    const found = where(client, name, dimension, value ? [value] : undefined);
    if (found === null) return "not run";
    if (found.length) return "yes";
    const known = exception(subject, client);
    if (known) return known.pa ?? `[gap](${known.todo})`;
    if (!tagged(name, client)) return "untagged";
    if (dimension && where(client, name)!.length && !Object.values(manifests.get(client)!.stories).some((drawn) => drawn[name]?.[dimension])) return "no variants";
    return "**missing**";
  };
  const lines: string[] = [];
  const row = (cells: string[]) => lines.push(`| ${cells.join(" | ")} |`);
  const header = (first: string) => { row([first, ...CLIENTS]); row(["---", ...CLIENTS.map(() => "---")]); };
  lines.push(
    "# Component parity",
    "",
    "Generated by `bun scripts/parity-components.ts report` from design/workbench/components.json, design/parity/objects.json, design/parity/stories.json, the drawn manifests in design/parity/drawn/ and design/behavior/parity-exceptions.json. Do not edit; see design/parity/README.md.",
    "",
    "Cells: **yes**, drawn in at least one story; a PA id or a gap link, an exception; **missing**, the client tags the component but no story drew it; **untagged**, the client has no locator for it, so the check cannot tell; **no variants**, drawn but without variant tags; **unseeded**, no client drew it, so no story shows it yet; **out**, the TUI is out of scope; **not run**, no manifest from that client.",
    "",
    "## Stories",
    "",
    ...stories.map((s) => `- \`${s.id}\` (\`${s.page}\`): ${s.title}`),
    "",
    "## Components",
    "",
  );
  header("Component");
  for (const name of Object.keys(components)) row([name, ...CLIENTS.map((client) => cell(client, `component:${componentId(name)}`, name))]);
  lines.push("", "## Variants", "");
  header("Component / variant");
  for (const [name, component] of Object.entries(components)) {
    for (const [dimension, variant] of Object.entries(component.variants ?? {})) {
      for (const value of variant.values) row([`${name} / ${dimension}:${value}`, ...CLIENTS.map((client) => cell(client, `component:${componentId(name)}/${dimension}:${value}`, name, dimension, value))]);
    }
  }
  lines.push("", "## Objects", "", "Each object attribute and relationship, and whether a component that shows it (components.json `shows`) was drawn with a variant that shows it. **unshown**: no component in the catalogue shows it.", "");
  header("Object attribute");
  const objectCatalogue = json("design/parity/objects.json").objects as Record<string, { attributes: { name: string }[]; relationships: { name: string }[] }>;
  for (const [object, entry] of Object.entries(objectCatalogue)) {
    for (const attribute of [...entry.attributes, ...entry.relationships]) {
      const key = `${object}.${attribute.name}`;
      // An item attribute is shown by whatever shows it on any kind of item (`todo.title`, `folder.name`).
      const matches = (shown: string) => shown === key || (object === "item" && shown.endsWith(`.${attribute.name}`));
      const showers = Object.entries(components).flatMap(([name, c]) => Object.entries(c.shows ?? {}).filter(([shown]) => matches(shown)).map(([, filter]) => [name, filter] as const));
      if (!showers.length) { row([key, ...CLIENTS.map(() => "unshown")]); continue; }
      const shows = (client: Client) => showers.some(([name, filter]) => {
        const filters = Object.entries(filter);
        return filters.length ? filters.some(([dimension, values]) => (where(client, name, dimension, values) ?? []).length) : (where(client, name) ?? []).length;
      });
      const objectSeeded = CLIENTS.some(shows);
      row([`${key} (${[...new Set(showers.map(([name]) => name))].join(", ")})`, ...CLIENTS.map((client) => {
        if (client === "tui") return "out";
        if (!manifests.has(client)) return "not run";
        const shown = shows(client);
        if (shown) return "yes";
        if (!objectSeeded) return "unseeded";
        const known = exception(`object:${key}`, client);
        if (known) return known.pa ?? `[gap](${known.todo})`;
        return showers.some(([name]) => tagged(name, client)) ? "**missing**" : "untagged";
      })]);
    }
  }
  write("design/parity/components.md", `${lines.join("\n")}\n`);
  console.log("wrote design/parity/components.md");
}

if (import.meta.main) {
  const commands: Record<string, () => unknown> = { objects, web, desktop, ios, report };
  const command = commands[process.argv[2] ?? ""];
  if (!command) throw new Error(`usage: bun scripts/parity-components.ts ${Object.keys(commands).join("|")}`);
  await command();
}
