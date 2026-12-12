// UI expect tests across clients (drawer/2026-11-29-ui-expect-tests.md): each client draws a story from
// design/parity/stories.json on the look seed and prints what it drew as one text tree, which is diffed against a checked-in
// expected tree under design/parity/trees/. Web desktop and the macOS app share `trees/desktop/<story>.txt`; iOS has
// `trees/ios/<story>.txt`.
//
//   bun scripts/parity-trees.ts <story> [--client web-desktop|web-phone|desktop|ios]... [--promote] [--from-native]
//
// Without --client, every client this host can run: web desktop anywhere (after `bun run build:web`), the macOS app and iOS on
// a Mac (after `cargo build --release` in src/desktop; iOS runs the ParityStories UI suite). The actual trees land in
// /tmp/ori-parity-trees/<client>/<story>.txt, each beside a screenshot of the same render (<story>.png) and one side-by-side
// image of web and the macOS app (<story>-desktop-pair.png), for viewing only; a unified diff against the expected file is printed per client. --promote
// writes the expected file from web desktop (the reference, ORI-171) and from iOS; the macOS app's tree is promoted only
// with --from-native.
//
// A node is one line: `- component [dim:value ...] (action)`, children indented under it. Only elements that carry a
// component from design/workbench/components.json appear, and no free text: what a node says is its variants (an item's or
// ghost row's `path`, a field's `name`, a chip's `kind`, a schedule's `format`) and its action, the command id or UI-only
// verb that a click runs. Web stamps `data-action` (`click` when a control has a handler and no stamp); the macOS app
// names the press handler's action in a zero-size `action:<name>` child (`pressable` in src/desktop/src/view.rs), and an
// element with no handler prints none; iOS prints a button's action by identifier, a heuristic because the accessibility
// tree shows no traits. The desktop run also checks that `ori-view`'s screen tree is what the app drew, and lists the `action:` markers
// of controls drawn locally with a handler that no tree node vouches for (`desktop realisation: N local actions`). Every client's nodes are then re-parented to the nearest ancestor that `contains` them in
// components.json, missing `implicit` containers (gutter, main area, favourites) are synthesized, and parts are sorted in
// `contains` order, so one nesting is agreed whatever each client's own element tree looks like.
import { copyFileSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { Browser } from "@playwright/test";
import { addressUrl } from "../src/shared/address";
import { byId, componentId, components, glyphStates, lookServer, ori, parseTag, read, runDesktop, runWebSteps, stories, treeRoots, variantPath, type Story } from "./parity-lib";

type Node = { component: string; variants: Record<string, string>; action: string; children: Node[]; synthesized?: boolean };
export type Client = "web-desktop" | "desktop" | "ios";
type Runnable = Client | "web-phone";

const outDir = "/tmp/ori-parity-trees";
const shotPath = (client: string, id: string) => `${outDir}/${client}/${id}.png`;

/**
 * Where a standing chip sits (PRE-04): `after-label` when it starts no further from its title's start than the title's text can
 * reach (each character at most 0.75 em, then a 16 px gap), else `end`, the column at the row's end. Measured from the title's start
 * and text, not its box, so a title box that fills the row reads the same as one as wide as its words.
 */
const PLACE = { em: 0.75, gap: 16 };
const chipPlace = (chipLeft: number, labelLeft: number, text: string, size: number) => (chipLeft - labelLeft <= text.length * size * PLACE.em + PLACE.gap ? "after-label" : "end");

const node = (component: string, variants: Record<string, string> = {}, action = ""): Node => ({ component, variants, action, children: [] });

/**
 * States a client moves through, not parts of the tree: web moves `focus` and `action-target` between rows (src/web/lib/components.ts),
 * and the macOS app's sync dot shows from launch until its first poll lands, which a headless render catches.
 */
const TRANSIENT = ["focus", "action-target", "sync-dot"];

// Nesting ----------------------------------------------------------------------------------------------------------------

const containsOf = (id: string): string[] => components[byId.get(id) ?? ""]?.contains ?? [];
const implicit = (id: string): boolean => components[byId.get(id) ?? ""]?.implicit === true;
const sequence = (id: string): boolean => components[byId.get(id) ?? ""]?.sequence === true;

/** The implicit components that `from` holds `to` through (none when it holds it directly), or undefined when it does not. */
function between(from: string, to: string): string[] | undefined {
  const queue: string[][] = [[]];
  while (queue.length) {
    const path = queue.shift()!;
    for (const next of containsOf(path.at(-1) ?? from)) {
      if (next === to) return path;
      if (implicit(next) && !path.includes(next)) queue.push([...path, next]);
    }
  }
  return undefined;
}

const outermost = [...byId.keys()].filter((id) => implicit(id) && ![...byId.keys()].some((other) => containsOf(other).includes(id)));

/** The implicit containers that put a node at the top of the tree (main area for a pane, favourites for a favourite). */
function fromRoot(to: string): string[] {
  for (const root of outermost) {
    const path = between(root, to);
    if (path) return [root, ...path];
  }
  return [];
}

/** Every node under its nearest ancestor that `contains` it, with the implicit containers between synthesized, and parts in `contains` order. */
function canonical(roots: Node[]): Node[] {
  const out: Node[] = [];
  const placed = new Map<Node, Node>();
  const attach = (into: Node[], chain: string[], n: Node) => {
    let list = into;
    for (const id of chain) {
      let box = list.at(-1);
      if (!(box?.synthesized && box.component === id)) { box = { ...node(id), synthesized: true }; list.push(box); }
      list = box.children;
    }
    list.push(n);
  };
  const visit = (n: Node, ancestors: Node[]) => {
    const copy: Node = { ...n, children: [] };
    placed.set(n, copy);
    const home = ancestors.map((a) => [a, between(a.component, n.component)] as const).find(([, chain]) => chain);
    if (home) attach(placed.get(home[0])!.children, home[1]!, copy);
    else attach(out, fromRoot(n.component), copy);
    for (const child of n.children) visit(child, [n, ...ancestors]);
  };
  for (const root of roots) visit(root, []);
  const order = (nodes: Node[], parent?: string) => {
    const list = parent ? containsOf(parent) : treeRoots;
    if (!parent || !sequence(parent)) {
      const rank = (n: Node) => { const i = list.indexOf(n.component); return i < 0 ? list.length : i; };
      nodes.sort((a, b) => rank(a) - rank(b));
    }
    for (const n of nodes) order(n.children, n.component);
  };
  order(out);
  return out;
}

function print(nodes: Node[], depth = 0): string {
  return nodes.map((n) => {
    const variants = Object.entries(n.variants).filter(([, v]) => v).sort(([a], [b]) => a.localeCompare(b)).map(([k, v]) => `${k}:${v}`).join(" ");
    const parts = [`- ${n.component}`, variants && `[${variants}]`, n.action && `(${n.action})`].filter(Boolean);
    return `${"  ".repeat(depth)}${parts.join(" ")}\n${print(n.children, depth + 1)}`;
  }).join("");
}

const story = (id: string): Story => {
  const found = stories.find((s) => s.id === id);
  if (!found) throw new Error(`no story ${id}; stories: ${stories.map((s) => s.id).join(", ")}`);
  return found;
};

// Web desktop ------------------------------------------------------------------------------------------------------------

/** Web desktop's tree of a story, on a fresh look server; `shared` passes a running browser and the look server's environment (scripts/parity-web.ts). */
export async function webDesktop(s: Story, shared?: { browser: Browser; lookEnv: Record<string, string> }): Promise<string> {
  return webTree(s, "web-desktop", shared);
}

/** Web phone's tree of a story: a 390x844 touch screen. */
export function webPhone(s: Story): Promise<string> {
  return webTree(s, "web-phone");
}

async function webTree(s: Story, client: "web-desktop" | "web-phone", shared?: { browser: Browser; lookEnv: Record<string, string> }): Promise<string> {
  const phone = client === "web-phone";
  if (!shared && !existsSync(join(ori, "dist/web/index.html"))) throw new Error("run `bun run build:web` first");
  const { chromium } = await import("@playwright/test");
  const server = await lookServer(0, shared?.lookEnv);
  const browser = shared?.browser ?? await chromium.launch();
  const context = await browser.newContext(phone ? { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true } : { viewport: { width: 1280, height: 900 } });
  try {
    const page = await context.newPage();
    // The Trash opens from the sidebar on a page, as the macOS app's scene does, so Back has somewhere to go.
    const url = addressUrl(s.page === "trash" ? "home" : s.page, new URLSearchParams([["design", "on"]]));
    await page.goto(`${server.url}${url}`);
    await page.waitForLoadState("networkidle");
    await page.waitForTimeout(800);
    if (s.page === "trash") { await page.getByRole("button", { name: "Trash" }).first().click(); await page.waitForTimeout(500); }
    await runWebSteps(page, s.steps, phone);
    await page.waitForTimeout(500);
    mkdirSync(join(shotPath(client, s.id), ".."), { recursive: true });
    await page.screenshot({ path: shotPath(client, s.id) });
    const known = [...byId.keys()].filter((id) => !TRANSIENT.includes(id));
    const tree = await page.evaluate(([ids, place]: [string[], typeof PLACE]) => {
      const known = new Set(ids);
      type Out = { component: string; variants: Record<string, string>; action: string; children: Out[] };
      const componentsOf = (el: Element) => (el.getAttribute("data-component") ?? "").split(" ").filter((id) => known.has(id));
      const reactProps = (el: Element): Record<string, unknown> => {
        const key = Object.keys(el).find((k) => k.startsWith("__reactProps$"));
        return key ? ((el as unknown as Record<string, Record<string, unknown>>)[key] ?? {}) : {};
      };
      const actionable = (el: Element) => !el.matches(":disabled") && (el.matches("button, a[href], [role=button]") || typeof reactProps(el).onClick === "function");
      const actionOf = (el: Element) => el.getAttribute("data-action") ?? (actionable(el) ? "click" : "");
      const shown = (el: Element) => !(el as HTMLElement).hidden && el.getClientRects().length > 0;
      const walk = (parent: Element | ShadowRoot | Document, into: Out[]) => {
        for (const child of Array.from(parent.childNodes)) {
          if (!(child instanceof Element)) continue;
          if (!shown(child)) continue;
          const ids = componentsOf(child);
          const variantless = ids[0] === "metadata-drawer" && !child.getAttribute("data-variant");
          if (variantless) {
            walk(child.shadowRoot ?? child, into);
          } else if (ids.length) {
            const variants = Object.fromEntries((child.getAttribute("data-variant") ?? "").split(/\s+/).filter((t) => t.includes(":")).map((t) => [t.slice(0, t.indexOf(":")), t.slice(t.indexOf(":") + 1)]));
            // A standing chip sits at its row's end (PRE-04); one drawn right after the title is a diff.
            if (ids[0] === "chip" && variants.presence === "standing") {
              const label = child.closest("[data-component~='item']")?.querySelector("[data-component~='label']");
              if (label) variants.place = child.getBoundingClientRect().left - label.getBoundingClientRect().left <= (label.textContent ?? "").length * parseFloat(getComputedStyle(label).fontSize) * place.em + place.gap ? "after-label" : "end";
            }
            const out: Out = { component: ids[0]!, variants, action: actionOf(child), children: [] };
            // An element that is several components nests the rest as children with no text.
            let leaf = out;
            for (const extra of ids.slice(1)) { const next: Out = { component: extra, variants: {}, action: "", children: [] }; leaf.children.push(next); leaf = next; }
            walk(child.shadowRoot ?? child, leaf.children);
            into.push(out);
          } else {
            walk(child.shadowRoot ?? child, into);
          }
        }
      };
      const roots: Out[] = [];
      walk(document.body, roots);
      return roots;
    }, [known, PLACE] as [string[], typeof PLACE]);
    const drawn = canonical(tree as Node[]);
    const written = await page.evaluate(() => (window as { __oriScreen?: unknown }).__oriScreen) as { screen: ScreenNode; drawn: string[] } | undefined;
    const hovered = await page.evaluate(() => { const rows = document.querySelectorAll("[data-row-key]:hover"); return rows[rows.length - 1]?.getAttribute("data-row-key") ?? null; });
    webRealisation = realiseWeb(drawn, written, hovered, s.id, client);
    return print(drawn);
  } finally {
    await context.close();
    if (!shared) await browser.close();
    server.stop();
  }
}

// macOS ------------------------------------------------------------------------------------------------------------------

type El = { path: string; key?: string; role?: string; text?: string; help?: string; rect?: number[]; textStyle?: { size: number }; children: El[] };

/** What a press on an element does, in the zero-size `action:<name>` child its press handler adds (`pressable` in `src/desktop/src/view.rs`). */
const markerName = (el: El, prefix: string) => el.children.find((c) => c.key?.startsWith(prefix) && !c.key.includes("@"))?.key?.slice(prefix.length);

function desktopTree(elements: Omit<El, "children">[]): Node[] {
  const byPath = new Map<string, El>();
  const roots: El[] = [];
  for (const e of elements) {
    const el: El = { ...e, children: [] };
    byPath.set(e.path, el);
    const parent = byPath.get(e.path.slice(0, e.path.lastIndexOf("/")));
    (parent ? parent.children : roots).push(el);
  }
  const locators = Object.entries(components).filter(([name, c]) => !c.implicit && !TRANSIENT.includes(componentId(name))).flatMap(([name, c]) => (c.clients?.desktop ?? []).map((pattern) => [componentId(name), new RegExp(pattern)] as const));
  const locate = (key: string) => locators.find(([, pattern]) => pattern.test(key))?.[0];
  /** The other components the same key locates, which web stamps on the one element (a palette is also a command bar). */
  const alsoLocated = (key: string, first: string) => [...new Set(locators.filter(([id, pattern]) => id !== first && pattern.test(key)).map(([id]) => id))];
  /** An element's own press action, or the one its parent names for it (a text element takes no child), or one on an unkeyed band directly inside it (a row's). */
  const actionOf = (el: El, band = false): string => {
    const own = markerName(el, "action:");
    if (own) return own;
    const parent = byPath.get(el.path.slice(0, el.path.lastIndexOf("/")));
    const named = el.key && parent?.children.find((c) => c.key?.startsWith("action:") && c.key.endsWith(`@${el.key}`));
    if (named) return named.key!.slice("action:".length, named.key!.lastIndexOf("@"));
    return band ? el.children.filter((c) => !c.key).map((c) => markerName(c, "action:")).find(Boolean) ?? "" : "";
  };
  /** Variants an element reports in `variant:<name>:<value>` children. */
  const variantMarkers = (el: El): Record<string, string> => Object.fromEntries(el.children.filter((c) => c.key?.startsWith("variant:")).map((c) => c.key!.split(":").slice(1)).map(([k, ...v]) => [k!, v.join(":")]));
  /** Descendants that are not inside another component element. */
  const descendants = (el: El): El[] => el.children.flatMap((c) => (locate(c.key ?? "") || c.key?.startsWith("component:") ? [] : [c, ...descendants(c)]));
  const build = (el: El, into: Node[]) => {
    const key = el.key ?? "";
    const marker = el.children.find((c) => c.key?.startsWith("component:"));
    if (key.startsWith("row:") && marker) {
      const tags = (marker.key!.match(/^component:\d+:(.*)$/)?.[1] ?? "").split("|").filter(Boolean).map(parseTag);
      const [first, ...rest] = tags;
      // A row with no component (a comment, Add a comment) draws only the parts that have one.
      if (!first) {
        const gutter = node("gutter");
        for (const c of el.children) build(c, gutter.children);
        if (gutter.children.length) into.push(gutter);
        return;
      }
      const uid = key.slice("row:".length);
      const title = descendants(el).find((d) => d.key === `f:${uid}`);
      const own = node(first?.[0] ?? "row", first?.[1] ?? {}, actionOf(el, true));
      // A row's parts, in draw order: the marker's glyph and label paired with the checkbox and the title, then the keyed controls.
      type Part = { at: number; node: Node };
      const parts: Part[] = [];
      const index = (e: El | undefined) => (e ? elements.findIndex((x) => x.path === e.path) : -1);
      for (const [id, variants] of rest) {
        const paired = id === "glyph" ? descendants(el).find((d) => d.key === `check:${uid}` || d.key === `glyph:${uid}`) : id === "label" ? title : undefined;
        // A part the marker names without an element of its own (a type icon) sits in the glyph column, just before the title.
        parts.push({ at: paired ? index(paired) : index(title) - 0.5, node: node(id, variants, paired ? actionOf(paired) : "") });
      }
      for (const d of [el, ...descendants(el)].flatMap((d) => d.children)) {
        const id = locate(d.key ?? "");
        if (!id || d.key === `check:${uid}` || d.key === `glyph:${uid}` || d.key === `f:${uid}`) continue;
        if (parts.some((p) => p.at === index(d))) continue;
        const sub: Node[] = [];
        build(d, sub);
        // A field row's `hfield:` element is the row itself: its variants, action and parts belong to the row's node.
        if (id === own.component && sub[0]) { Object.assign(own.variants, sub[0].variants); own.action ||= sub[0].action; for (const n of sub[0].children) parts.push({ at: index(d), node: n }); continue; }
        for (const n of sub) parts.push({ at: index(d), node: n });
      }
      own.children = parts.sort((a, b) => a.at - b.at).map((p) => p.node);
      into.push(own);
      return;
    }
    // A header field's gutter controls sit beside its element in a `fline:` wrapper; they belong to the field.
    if (key.startsWith("fline:")) {
      const parts: Node[] = [];
      for (const c of el.children) build(c, parts);
      const field = parts.find((n) => n.component === "field");
      if (field) field.children.unshift(...parts.filter((n) => n !== field));
      else if (parts.length) { const gutter = node("gutter"); gutter.children.push(...parts); into.push(gutter); return; }
      into.push(...(field ? [field] : parts));
      return;
    }
    const id = locate(key);
    if (!id) { for (const c of el.children) build(c, into); return; }
    const variants: Record<string, string> = variantMarkers(el);
    if (id === "chip") variants.kind = key.split(":")[3] ?? "";
    if (id === "chip" && variants.presence === "standing") {
      const label = elements.find((e) => e.key === `f:${key.split(":")[1]}`);
      if (label?.rect && el.rect) variants.place = chipPlace(el.rect[0]!, label.rect[0]!, label.text ?? "", label.textStyle?.size ?? 14);
    }
    if (id === "field" && key.startsWith("hfield:")) variants.name = key.split(":").at(-1) ?? "";
    if (id === "favourite") variants.path = variantPath(key.slice("fav:".length));
    if (id === "contents") variants.state ||= el.text === "Nothing here" ? "empty" : el.children.length === 0 ? "loading" : "ideal";
    if (id === "toast") variants.kind = "error";
    if (id === "item" && key.startsWith("trash-row:")) variants.placement = "trash";
    if (id === "metadata-drawer") variants.place = key.split(":")[2] === "header" ? "page" : "inline";
    const own = node(id, variants, actionOf(el));
    for (const c of el.children) build(c, own.children);
    into.push(own, ...alsoLocated(key, id).map((extra) => node(extra)));
  };
  const out: Node[] = [];
  for (const r of roots) build(r, out);
  localActions = localActionsOf(elements, byPath, locate);
  return canonical(out);
}

/** `action:` markers of the page the tree cannot vouch for: on an element that is not a component (a control drawn locally with a handler). */
let localActions: string[] = [];

function localActionsOf(elements: Omit<El, "children">[], byPath: Map<string, El>, locate: (key: string) => string | undefined): string[] {
  const page = [...byPath.values()].find((el) => locate(el.key ?? "") === "page");
  if (!page) return [];
  const parentOf = (el: El) => byPath.get(el.path.slice(0, el.path.lastIndexOf("/")));
  return elements.filter((e) => e.key?.startsWith("action:") && e.path.startsWith(`${page.path}/`)).flatMap((e) => {
    const marker = byPath.get(e.path)!;
    const target = marker.key!.includes("@") ? marker.key!.slice(marker.key!.indexOf("@") + 1) : undefined;
    const owner = target ? [...byPath.values()].find((el) => el.key === target) : parentOf(marker);
    const accounted = !owner || !!locate(owner.key ?? "") || /^(row|check|glyph|f):/.test(owner.key ?? "") || (!owner.key && /^row:/.test(parentOf(owner)?.key ?? ""));
    return accounted ? [] : [`${marker.key!.slice("action:".length)}${target || !owner?.key ? "" : `@${owner.key}`}`];
  });
}

type ScreenNode = { component?: string; variants?: Record<string, string>; action?: { kind: string; verb: string }; key?: string; reveal?: string; children?: ScreenNode[] };

/** `ori-view`'s tree as this script's nodes: a node with no component is walked through, and a quiet chip stays only inside the hovered row. */
function screenNodes(n: ScreenNode, hovered: string | null, inside = false): Node[] {
  const within = inside || (hovered !== null && n.key === hovered);
  if (n.reveal === "hover" && !within) return [];
  const children = (n.children ?? []).flatMap((c) => screenNodes(c, hovered, within));
  return n.component ? [{ ...node(n.component, n.variants ?? {}, n.action?.verb ?? ""), children }] : children;
}

const pageOf = (nodes: Node[]): Node | undefined => {
  for (const n of nodes) { const found = n.component === "page" ? n : pageOf(n.children); if (found) return found; }
  return undefined;
};

/** The realisation check's verdict: the `page` of what `ori-view`'s tree says (`--screen`) against the `page` the macOS app drew. */
let realisation = "";

/** The same check for web desktop and phone: what web drew of the page (the header, the contents rows and the Comments section; drafts are web's own) against the tree's nodes for them. */
let webRealisation = "";

const contentsOf = (nodes: Node[]): Node | undefined => {
  for (const n of nodes) { const found = n.component === "contents" ? n : contentsOf(n.children); if (found) return found; }
  return undefined;
};

/** The tree with the page's `contents` cut to the rows web drew from it. */
const onlyRows = (n: ScreenNode, keys: Set<string>): ScreenNode => ({ ...n, children: (n.children ?? []).filter((c) => !(n.component === "contents" && n.key === undefined) || (c.key !== undefined && keys.has(c.key))).map((c) => onlyRows(c, keys)) });

function realiseWeb(drawn: Node[], written: { screen: ScreenNode; drawn: string[] } | undefined, hovered: string | null, id: string, client: string): string {
  if (!written?.screen) return `${client} realisation: no screen tree (window.__oriScreen)`;
  const shown = pageOf(canonical(screenNodes(onlyRows(written.screen, new Set(written.drawn)), hovered)));
  const page = pageOf(drawn);
  if (!contentsOf(drawn) || !shown || !page) return `${client} realisation: ${!contentsOf(drawn) ? "web drew no contents" : "no page in the screen tree"}`;
  // A phone's page header is its top bar and Location sheet, which are not part of the page, so only desktop's is compared.
  const header = client === "web-phone" ? ["identity-line", "glyph", "field", "metadata-drawer"] : [];
  const body = (n: Node): Node => ({ ...n, children: n.children.filter((c) => !header.includes(c.component)).map((c) => (c.component === "contents" ? { ...c, children: c.children.filter((x) => x.component !== "draft") } : c)) });
  const [want, got] = [print([body(shown)]), print([body(page)])];
  mkdirSync(`${outDir}/${client}`, { recursive: true });
  const wantPath = `${outDir}/${client}/${id}.screen.txt`;
  const gotPath = `${outDir}/${client}/${id}.page.txt`;
  writeFileSync(wantPath, want);
  writeFileSync(gotPath, got);
  const count = `${written.drawn.length} rows drawn from nodes`;
  if (want === got) return `${client} realisation: screen matches what web drew (${count})`;
  const diff = Bun.spawnSync(["diff", "-u", "-w", "--label", "screen", "--label", "drawn contents", wantPath, gotPath], { stdout: "pipe" }).stdout.toString();
  return `${client} realisation: screen differs from what web drew (${count}; the full diff is \`diff -u ${wantPath} ${gotPath}\`)\n${diff || "in nesting only"}`;
}

export async function desktop(s: Story): Promise<string> {
  const binary = join(ori, "src/desktop/target/release/ori-desktop");
  if (!existsSync(binary)) throw new Error("build the app first: `cargo build --release` in src/desktop");
  const server = await lookServer(4796);
  const out = "/tmp/ori-parity-trees/desktop-raw";
  mkdirSync(out, { recursive: true });
  try {
    const tree = join(out, `${s.id}.json`);
    rmSync(tree, { force: true });
    mkdirSync(join(shotPath("desktop", s.id), ".."), { recursive: true });
    // One run writes the tree and the screenshot, so a story's writes happen once on the look server.
    const screen = join(out, `${s.id}.screen.json`);
    rmSync(screen, { force: true });
    const run = runDesktop(binary, s, `${server.url}/api`, ["--tree", tree, "--screen", screen, "--snap", shotPath("desktop", s.id), "--scale", "2", "--theme", "light"]);
    if (!existsSync(tree)) throw new Error(`${s.id}: no tree\n${run.stderr}`);
    if (!existsSync(shotPath("desktop", s.id))) console.error(`${s.id}: no screenshot\n${run.stderr}`);
    const drawn = desktopTree(JSON.parse(readFileSync(tree, "utf8")).elements);
    realisation = existsSync(screen) ? realise(drawn, JSON.parse(readFileSync(screen, "utf8")), s.id) : "";
    return print(drawn);
  } finally {
    server.stop();
  }
}

function realise(drawn: Node[], written: { screen: ScreenNode | null; hovered: string | null }, id: string): string {
  const page = pageOf(drawn);
  const shown = written.screen && pageOf(canonical(screenNodes(written.screen, written.hovered)));
  if (!page || !shown) return `desktop realisation: ${!page ? "the app drew no page" : "no screen tree"}`;
  const [want, got] = [print([shown]), print([page])];
  const wantPath = `${outDir}/desktop/${id}.screen.txt`;
  const gotPath = `${outDir}/desktop/${id}.page.txt`;
  writeFileSync(wantPath, want);
  writeFileSync(gotPath, got);
  const local = localActions.length ? `\ndesktop realisation: ${localActions.length} local actions: ${localActions.join(", ")}` : "";
  if (want === got) return `desktop realisation: screen matches what the app drew${local}`;
  const diff = Bun.spawnSync(["diff", "-u", "-w", "--label", "screen", "--label", "drawn page", wantPath, gotPath], { stdout: "pipe" }).stdout.toString();
  return `desktop realisation: screen differs from what the app drew (indentation ignored below; the full diff is \`diff -u ${wantPath} ${gotPath}\`)\n${diff || "in nesting only"}${local}`;
}

// iOS --------------------------------------------------------------------------------------------------------------------

type AxEl = { depth: number; type: string; identifier: string; label: string; value: string; children: AxEl[] };

function iosTree(description: string): Node[] {
  const states = glyphStates();
  const locators = Object.entries(components).flatMap(([name, c]) => (c.clients?.ios ?? []).map((pattern) => [componentId(name), pattern] as const));
  const roots: AxEl[] = [];
  const stack: AxEl[] = [];
  for (const line of description.split("\n")) {
    const m = line.match(/^(\s*)(?:→)?(\w+)(?: \(\w+\))?, 0x[0-9a-f]+(?:, pid: \d+)?(?:, \{\{[^}]*\}, \{[^}]*\}\})?(.*)$/);
    if (!m) continue;
    const el: AxEl = {
      depth: m[1]!.length,
      type: m[2]!,
      identifier: m[3]!.match(/identifier: '([^']*)'/)?.[1] ?? "",
      label: m[3]!.match(/label: '([^']*)'/)?.[1] ?? "",
      value: m[3]!.match(/value: (.*?)(?:,|$)/)?.[1] ?? "",
      children: [],
    };
    while (stack.length && stack.at(-1)!.depth >= el.depth) stack.pop();
    (stack.length ? stack.at(-1)!.children : roots).push(el);
    stack.push(el);
  }
  const locate = (el: AxEl): string | undefined => {
    if (el.type === "Button" && /^(Expand|Collapse) /.test(el.label)) return "disclosure";
    return locators.find(([, pattern]) => pattern.startsWith("type:") ? el.type.toLowerCase() === pattern.slice(5).toLowerCase() : new RegExp(pattern).test(el.identifier))?.[0];
  };
  const descendants = (el: AxEl): AxEl[] => el.children.flatMap((c) => (locate(c) ? [] : [c, ...descendants(c)]));
  // The accessibility tree shows no traits, so a Button is the only sign that an element acts, and what it does is a guess by component.
  const IOS_ACTIONS: [string, string][] = [["glyph", "todo.toggle"], ["disclosure", "toggle"], ["metadata-drawer", "toggle"], ["item-search", "search"], ["draft", "create"]];
  const build = (el: AxEl, into: Node[]) => {
    const id = locate(el);
    if (!id) { for (const c of el.children) build(c, into); return; }
    const variants: Record<string, string> = {};
    if (id === "chip") variants.kind = el.identifier.slice("chip-".length);
    if (id === "glyph") { variants.state = states.get(el.label) ?? ""; if (variants.state) variants.type = "todo"; }
    if (id === "field") variants.name = el.identifier.slice("details-".length);
    if (id === "disclosure") variants.state = el.label.startsWith("Collapse") ? "open" : "closed";
    const own = descendants(el);
    const pressed = el.type === "Button" ? "self" : own.some((d) => d.type === "Button") ? "child" : "";
    const action = pressed === "self" ? (IOS_ACTIONS.find(([k]) => k === id)?.[1] ?? "click") : pressed ? "click" : "";
    const n = node(id, variants, action);
    for (const c of el.children) build(c, n.children);
    into.push(n);
  };
  const out: Node[] = [];
  for (const r of roots) build(r, out);
  return canonical(out);
}

export const iosRaw = "/tmp/ori-parity-trees/ios-raw";

/** iOS's tree of a story; with `reuse`, from the accessibility tree a ParityStories run already wrote to `iosRaw`. */
export async function ios(s: Story, reuse = process.argv.includes("--reuse")): Promise<string> {
  const out = iosRaw;
  const file = join(out, `${s.id}.txt`);
  if (!reuse || !existsSync(file)) {
    mkdirSync(out, { recursive: true });
    rmSync(file, { force: true });
    const only = join(out, "stories.json");
    writeFileSync(only, JSON.stringify({ stories: [s] }));
    const run = Bun.spawnSync(["bun", "run", "ios:test", "ParityStories"], { cwd: ori, env: { ...process.env, ORI_PARITY_OUT: out, ORI_PARITY_STORIES: only }, stdout: "inherit", stderr: "inherit" });
    if (!existsSync(file)) throw new Error(`the ParityStories suite wrote no ${file} (exit ${run.exitCode})`);
  }
  const shot = join(out, `${s.id}.png`);
  if (existsSync(shot)) {
    mkdirSync(join(shotPath("ios", s.id), ".."), { recursive: true });
    copyFileSync(shot, shotPath("ios", s.id));
  }
  return print(iosTree(readFileSync(file, "utf8")));
}

// Screenshots ------------------------------------------------------------------------------------------------------------

/** Web desktop and the macOS app side by side, web on the left, for looking at; never diffed. */
async function desktopPair(id: string): Promise<string | undefined> {
  const web = shotPath("web-desktop", id);
  const native = shotPath("desktop", id);
  if (!existsSync(web) || !existsSync(native)) return undefined;
  const { chromium } = await import("@playwright/test");
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage({ viewport: { width: 1280 + 1100 + 24, height: 900 + 40 }, deviceScaleFactor: 1 });
    const image = (path: string) => `data:image/png;base64,${readFileSync(path).toString("base64")}`;
    await page.setContent(`<body style="margin:0;background:#888;font:13px -apple-system;display:flex;gap:8px;padding:8px;align-items:flex-start">
      <figure style="margin:0"><figcaption>web desktop · ${id}</figcaption><img src="${image(web)}" width="1280"></figure>
      <figure style="margin:0"><figcaption>macOS app · ${id}</figcaption><img src="${image(native)}" width="1100"></figure></body>`);
    const out = `${outDir}/${id}-desktop-pair.png`;
    await page.screenshot({ path: out });
    return out;
  } finally {
    await browser.close();
  }
}

// Runner -----------------------------------------------------------------------------------------------------------------

export const expectedPath = (client: Client, id: string) => `design/parity/trees/${client === "ios" ? "ios" : "desktop"}/${id}.txt`;

/** The unified diff of a client's actual tree against the expected one, indentation ignored, or "" when they match; undefined when there is no expected tree. */
export function treeDiff(client: Client, id: string, actual: string): string | undefined {
  const actualPath = `${outDir}/${client}/${id}.txt`;
  mkdirSync(join(actualPath, ".."), { recursive: true });
  writeFileSync(actualPath, actual);
  const expected = expectedPath(client, id);
  if (!existsSync(join(ori, expected))) return undefined;
  if (read(expected) === actual) return "";
  // Shown without indentation, so a container that nests differently does not turn every line below it into a change.
  const diff = Bun.spawnSync(["diff", "-u", "-w", "--label", `expected ${expected}`, "--label", `actual ${client}`, join(ori, expected), actualPath], { stdout: "pipe" }).stdout.toString();
  return diff || `differs from ${expected} in nesting only; see \`diff -u ${expected} ${actualPath}\``;
}

/** Web phone has no expected tree: the rows it drew from `ori-view`'s tree (touch input) must match that tree. Returns whether they differ. */
async function phoneCheck(s: Story): Promise<boolean> {
  const drawn = await webPhone(s);
  mkdirSync(`${outDir}/web-phone`, { recursive: true });
  writeFileSync(`${outDir}/web-phone/${s.id}.txt`, drawn);
  console.log(webRealisation);
  return !webRealisation.includes("matches");
}

async function main() {
  const args = process.argv.slice(2);
  const id = args.find((a) => !a.startsWith("--"));
  if (!id) throw new Error("usage: bun scripts/parity-trees.ts <story> [--client web-desktop|web-phone|desktop|ios]... [--promote] [--from-native] [--reuse]");
  const s = story(id);
  const asked = args.flatMap((a, i) => (a === "--client" ? [args[i + 1] as Runnable] : []));
  const clients: Runnable[] = asked.length ? asked : process.platform === "darwin" ? ["web-desktop", "desktop", "ios"] : ["web-desktop"];
  const promote = args.includes("--promote");
  const runners: Record<Runnable, (s: Story) => Promise<string>> = { "web-desktop": webDesktop, "web-phone": webPhone, desktop, ios };
  let failed = false;
  for (const client of clients) {
    if (client === "web-phone") { failed = await phoneCheck(s) || failed; continue; }
    if (client === "ios" && s.ios?.skip) { console.log(`ios: skipped, ${s.ios.skip}`); continue; }
    const actual = await runners[client](s);
    const actualPath = `${outDir}/${client}/${s.id}.txt`;
    const diff = treeDiff(client, s.id, actual);
    const expected = expectedPath(client, s.id);
    const expectedFile = join(ori, expected);
    if (promote && (client !== "desktop" || args.includes("--from-native"))) {
      mkdirSync(join(expectedFile, ".."), { recursive: true });
      writeFileSync(expectedFile, actual);
      console.log(`${client}: promoted to ${expected}`);
      continue;
    }
    if (promote) console.log(`${client}: not promoted; web is the reference (ORI-171). Pass --from-native to promote from the macOS app.`);
    if (diff === undefined) { console.log(`${client}: no expected tree at ${expected}; run with --promote from ${client === "ios" ? "ios" : "web-desktop"}. Actual: ${actualPath}`); if (client === "web-desktop" && webRealisation) console.log(webRealisation); failed = true; continue; }
    if (diff === "") console.log(`${client}: matches ${expected}`);
    else {
      failed = true;
      console.log(`${client}: differs from ${expected} (indentation ignored below; the full diff is \`diff -u ${expected} ${actualPath}\`)\n${diff}`);
    }
    if (client === "desktop" && realisation) console.log(realisation);
    if (client === "web-desktop" && webRealisation) console.log(webRealisation);
  }
  const shots = [...clients.map((c) => shotPath(c, s.id)), await desktopPair(s.id)].filter((p): p is string => !!p && existsSync(p));
  if (shots.length) console.log(`screenshots (for viewing, not diffed):\n${shots.map((p) => `  ${p}`).join("\n")}`);
  if (failed) process.exitCode = 1;
}

if (import.meta.main) await main();
