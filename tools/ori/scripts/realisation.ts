// The realisation check (design/parity/README.md): what web drew of a story's page against the screen tree `ori-view` built for it.
// Each story in design/parity/stories.json is opened on the look seed in web desktop (1280x900) and web phone (390x844, touch), its
// steps are carried out, and the page's components, variants and actions as the DOM stamps them (`data-component`, `data-variant`,
// `data-action`) are compared with the nodes of the tree web published for those rows (`window.__oriScreen`), ignoring nesting
// and order. A node the tree has and web did not draw, or one web drew that the tree does not have, fails. A stage of
// `bun run test` (scripts/test.ts); `bun scripts/realisation.ts [story...]` runs it alone, after `bun run build:web` or alone.
import { readFileSync, rmSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { chromium, type Browser, type Page } from "@playwright/test";
import { addressUrl } from "../src/shared/address";

const ori = join(import.meta.dir, "..");

/** One step of a story, carried out on web with its own input. A title names a row. */
type Step =
  | { hover: string } | { edit: string } | { expand: string } | { fold: string } | { add: string } | { rightClick: string } | { select: string } | { shiftClick: string }
  | { keys: string[] } | { type: string } | { openComments: true } | { expandLinks: true } | { closeMetadata: true } | { toast: true }
  /** Writes to API routes ending in this path never answer from here on, so the story ends while they are in flight. */
  | { hold: string };
type Story = { id: string; title: string; page: string; steps: Step[] };
const stories: Story[] = JSON.parse(readFileSync(join(ori, "design/parity/stories.json"), "utf8")).stories;

type Node = { component: string; variants: Record<string, string>; action: string; children: Node[] };
type ScreenNode = { component?: string; variants?: Record<string, string>; action?: { verb: string }; key?: string; reveal?: string; children?: ScreenNode[] };
type Client = "web-desktop" | "web-phone";

/** The component ids `ori-view`'s tree can emit (`Component` in the generated src/client/screen-types.ts). */
const COMPONENTS = new Set([...readFileSync(join(ori, "src/client/screen-types.ts"), "utf8").match(/export type Component =([^;]*);/)![1]!.matchAll(/"([a-z-]+)"/g)].map((m) => m[1]!));

/**
 * Where a standing chip sits (PRE-04): `after-label` when it starts no further from its title's start than the title's text can
 * reach (each character at most 0.75 em, then a 16 px gap), else `end`, the column at the row's end. Measured from the title's start
 * and text, not its box, so a title box that fills the row reads the same as one as wide as its words.
 */
const PLACE = { em: 0.75, gap: 16 };

// A phone's page header is its top bar and Location sheet, which are not part of the page, so only desktop's is compared.
const PHONE_HEADER = ["identity-line", "glyph", "field", "metadata-drawer"];

const line = (n: Node) => [`${n.component}`, ...Object.entries(n.variants).filter(([, v]) => v).sort(([a], [b]) => a.localeCompare(b)).map(([k, v]) => `${k}:${v}`), n.action && `(${n.action})`].filter(Boolean).join(" ");
const flatten = (n: Node): string[] => [line(n), ...n.children.flatMap(flatten)];

/** The tree's nodes as this script's: a node with no component is walked through, and a quiet chip stays only inside the hovered row. */
function screenNodes(n: ScreenNode, hovered: string | null, inside = false): Node[] {
  const within = inside || (hovered !== null && n.key === hovered);
  if (n.reveal === "hover" && !within) return [];
  const children = (n.children ?? []).flatMap((c) => screenNodes(c, hovered, within));
  return n.component ? [{ component: n.component, variants: n.variants ?? {}, action: n.action?.verb ?? "", children }] : children;
}

/** The tree with the page's `contents` cut to the rows web drew from it. */
const onlyRows = (n: ScreenNode, keys: Set<string>): ScreenNode => ({ ...n, children: (n.children ?? []).filter((c) => !(n.component === "contents" && n.key === undefined) || (c.key !== undefined && keys.has(c.key))).map((c) => onlyRows(c, keys)) });

const find = (nodes: Node[], component: string): Node | undefined => {
  for (const n of nodes) { const found = n.component === component ? n : find(n.children, component); if (found) return found; }
  return undefined;
};

/** What web drew inside the page, one node per element that carries a component the tree can emit. */
async function drawnPage(page: Page): Promise<Node[]> {
  return page.evaluate(([ids, place]: [string[], typeof PLACE]) => {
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
        if (!(child instanceof Element) || !shown(child)) continue;
        const ids = componentsOf(child);
        const variantless = ids[0] === "metadata-drawer" && !child.getAttribute("data-variant");
        if (variantless) {
          walk(child.shadowRoot ?? child, into);
        } else if (ids.length) {
          const variants = Object.fromEntries((child.getAttribute("data-variant") ?? "").split(/\s+/).filter((t) => t.includes(":")).map((t) => [t.slice(0, t.indexOf(":")), t.slice(t.indexOf(":") + 1)]));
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
  }, [[...COMPONENTS], PLACE] as [string[], typeof PLACE]);
}

type Shared = { browser: Browser; lookEnv: Record<string, string> };

/** The difference between the tree's page and web's, as `-` lines the tree has and web lacks and `+` lines web has and the tree lacks; "" when they agree. */
async function check(story: Story, client: Client, { browser, lookEnv }: Shared): Promise<string> {
  const phone = client === "web-phone";
  const server = await lookServer(lookEnv);
  const context = await browser.newContext(phone ? { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true } : { viewport: { width: 1280, height: 900 } });
  try {
    const page = await context.newPage();
    await page.goto(`${server.url}${addressUrl(story.page, new URLSearchParams([["design", "on"]]))}`);
    await page.waitForLoadState("networkidle");
    await page.waitForTimeout(800);
    await runSteps(page, story.steps, phone);
    await page.waitForTimeout(500);
    const written = await page.evaluate(() => (window as { __oriScreen?: unknown }).__oriScreen) as { screen: ScreenNode; drawn: string[] } | undefined;
    if (!written?.screen) return "web published no screen tree (window.__oriScreen)";
    const hovered = await page.evaluate(() => { const rows = document.querySelectorAll("[data-row-key]:hover"); return rows[rows.length - 1]?.getAttribute("data-row-key") ?? null; });
    const expected = find(screenNodes(onlyRows(written.screen, new Set(written.drawn)), hovered), "page");
    const drawn = find(await drawnPage(page), "page");
    if (!expected || !drawn) return `${!drawn ? "web drew no page" : "the screen tree has no page"}`;
    // A phone's chips are not in a column at the row's end (PA-53), so only desktop's `place` is compared.
    const body = (n: Node, root = true): Node => ({
      ...n,
      variants: phone && n.component === "chip" ? { ...n.variants, place: "" } : n.variants,
      children: n.children.filter((c) => !(root && phone && PHONE_HEADER.includes(c.component))).map((c) => body(c, false)),
    });
    return difference(flatten(body(expected)), flatten(body(drawn)));
  } finally {
    await context.close();
    server.stop();
  }
}

function difference(want: string[], got: string[]): string {
  const left = new Map<string, number>();
  for (const l of want) left.set(l, (left.get(l) ?? 0) + 1);
  const extra: string[] = [];
  for (const l of got) {
    const n = left.get(l) ?? 0;
    if (n) left.set(l, n - 1);
    else extra.push(l);
  }
  const missing = [...left].flatMap(([l, n]) => Array<string>(n).fill(l));
  return [...missing.map((l) => `- ${l}`), ...extra.map((l) => `+ ${l}`)].sort().join("\n");
}

/** Starts the look server (src/desktop/look-server.ts) on a free port and returns its base URL. */
async function lookServer(env: Record<string, string>): Promise<{ url: string; stop: () => void }> {
  const server = Bun.spawn(["bun", join(ori, "src/desktop/look-server.ts"), "0"], { stdout: "pipe", stderr: "inherit", cwd: ori, env: { ...process.env, ...env } });
  const reader = server.stdout.getReader();
  let out = "";
  while (!/READY \d+\n/.test(out)) {
    const { value, done } = await reader.read();
    if (done) throw new Error("the look server stopped before it was ready");
    out += new TextDecoder().decode(value);
  }
  return { url: `http://127.0.0.1:${out.match(/READY (\d+)/)![1]}`, stop: () => server.kill() };
}

/** Carries out a story's steps, in order, on a web page that has loaded; a phone does not hover. */
async function runSteps(page: Page, steps: Step[], phone: boolean): Promise<void> {
  const row = (title: string) => page.locator(".row-with-actions", { hasText: title }).first();
  for (const step of steps) {
    if ("hold" in step) {
      await page.route(`**/api${step.hold}`, () => {});
    } else if ("toast" in step) {
      await page.route("**/api/**", (route) => route.request().method() === "POST" && !route.request().url().includes("/list") ? route.fulfill({ status: 500, contentType: "application/json", body: JSON.stringify({ error: "The disk is full" }) }) : route.continue());
      await row("Call the plumber").locator("[data-component~='glyph']").first().click().catch(() => {});
      await page.waitForTimeout(600);
    } else if ("expand" in step) {
      await row(step.expand).locator(".row").first().hover().catch(() => {});
      await row(step.expand).locator("[data-component~='disclosure']").first().click({ timeout: 3000 }).catch(() => {});
      await page.waitForTimeout(400);
    } else if ("fold" in step) {
      await row(step.fold).hover().catch(() => {});
      await row(step.fold).getByRole("button", { name: "Collapse section" }).click({ timeout: 3000 }).catch(() => {});
      await page.waitForTimeout(400);
    } else if ("add" in step) {
      await row(step.add).locator(".row").first().hover().catch(() => {});
      await row(step.add).locator("[data-component~='add-control']").first().click({ timeout: 3000 }).catch(() => {});
      await page.waitForTimeout(400);
    } else if ("expandLinks" in step) {
      await page.getByRole("button", { name: "Expand links" }).first().click({ timeout: 3000 }).catch(() => {});
      await page.waitForTimeout(400);
    } else if ("closeMetadata" in step) {
      await page.locator(".todo-properties > .drawer-seam").first().click({ timeout: 3000 }).catch(() => {});
      await page.waitForTimeout(400);
    } else if ("edit" in step) {
      await row(step.edit).locator(".item-title").first().click({ timeout: 3000 }).catch(() => {});
      await page.waitForTimeout(300);
    } else if ("rightClick" in step) {
      await row(step.rightClick).locator(".row").first().click({ button: "right" }).catch(() => {});
    } else if ("select" in step) {
      await row(step.select).click({ button: "right" }).catch(() => {});
      const sheet = page.getByRole("dialog");
      const item = (name: string) => sheet.getByRole("menuitem", { name, exact: true }).or(sheet.getByRole("button", { name, exact: true })).first();
      if (!await item("Select").isVisible().catch(() => false)) await item("More").click({ timeout: 3000 }).catch(() => {});
      await item("Select").click({ timeout: 3000 }).catch(() => {});
    } else if ("shiftClick" in step) {
      await row(step.shiftClick).locator(".item-title").first().click({ modifiers: ["Shift"], timeout: 3000 }).catch(() => {});
    } else if ("openComments" in step) {
      const heading = page.locator(".comments-heading[aria-expanded=false]").first();
      if (await heading.count()) await heading.click({ timeout: 3000 }).catch(() => {});
      await page.waitForTimeout(400);
    } else if ("keys" in step) {
      for (const key of step.keys) { await page.keyboard.press(key); await page.waitForTimeout(300); }
    } else if ("type" in step) {
      await page.keyboard.type(step.type);
    } else if ("hover" in step) {
      if (!phone) await row(step.hover).locator(".row").first().hover().catch(() => {});
    }
  }
}

type Check = { name: string; run: () => Promise<string> };

/** Runs the checks `size` at a time and returns those that found a difference. */
async function pool(checks: Check[], size: number): Promise<[Check, string][]> {
  const failed: [Check, string][] = [];
  const queue = [...checks];
  await Promise.all(Array.from({ length: size }, async () => {
    for (let check = queue.shift(); check; check = queue.shift()) {
      const diff = await check.run().catch((error: Error) => `error: ${error.message}`);
      if (diff) failed.push([check, diff]);
    }
  }));
  return failed;
}

const only = process.argv.slice(2);
const chosen = only.length ? stories.filter((s) => only.includes(s.id)) : stories;
const web = mkdtempSync(join(tmpdir(), "ori-realisation-"));
const build = Bun.spawnSync(["bunx", "vite", "build", "--config", "vite.config.ts", "--outDir", web, "--emptyOutDir", "--logLevel", "warn"], { cwd: ori, stdout: "pipe", stderr: "pipe" });
if (build.exitCode !== 0) throw new Error(`web build failed\n${build.stdout}${build.stderr}`);
const browser: Browser = await chromium.launch();
try {
  const shared = { browser, lookEnv: { ORI_LOOK_WEB: web } };
  const checks: Check[] = chosen.flatMap((story) => (["web-desktop", "web-phone"] as const).map((client) => ({ name: `${client} ${story.id}`, run: () => check(story, client, shared) })));
  const failed = await pool(checks, 6);
  // A render can miss its settle time on a loaded machine, so a difference has to repeat, one at a time, to count.
  const repeated: [string, string][] = [];
  for (const [failure] of failed) {
    const diff = await failure.run();
    if (diff) repeated.push([failure.name, diff]);
  }
  if (repeated.length) {
    process.exitCode = 1;
    console.log([
      ...repeated.map(([name, diff]) => `${name}: web and the screen tree disagree (- the tree has it, web did not draw it; + web drew it, the tree does not have it)\n${diff}`),
      "",
      "Web draws a page's rows from the tree (src/web/components/entries/ScreenRow.tsx), so a difference is a node web skips or an element it stamps itself. Fix web, or the tree in core/ori-view/src/screen.rs.",
    ].join("\n"));
  } else {
    console.log(`web desktop and web phone drew what the screen tree says on ${chosen.length} stories`);
  }
} finally {
  await browser.close();
  rmSync(web, { recursive: true, force: true });
}
