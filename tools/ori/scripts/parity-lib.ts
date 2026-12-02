// Shared by the parity scripts: the component catalogue, the stories, tag parsing and the look server.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { Page } from "@playwright/test";

export const ori = join(import.meta.dir, "..");
export const read = (path: string) => readFileSync(join(ori, path), "utf8");
export const json = (path: string) => JSON.parse(read(path));

export type Variant = { values: string[]; skin?: string };
export type Component = {
  term?: string | null;
  kind?: string;
  via?: string;
  web?: boolean;
  variants?: Record<string, Variant>;
  shows?: Record<string, Record<string, string[]>>;
  clients?: { desktop: string[]; ios: string[] };
  /** The components this one holds directly, in the order a tree prints them. */
  contains?: string[];
  /** No client draws it as an element of its own: a tree synthesizes it where its parts sit. */
  implicit?: boolean;
  /** Its children are rows in draw order, not parts. */
  sequence?: boolean;
};
export type Steps = { hover?: string; expand?: string[]; fold?: string[]; rightClick?: string; select?: string; shiftClick?: string; openComments?: boolean; keys?: string[]; type?: string; toast?: boolean; closeMetadata?: boolean };
export type Story = { id: string; title: string; page: string; web: Steps; desktop: { scene: string }; ios: Record<string, unknown> };

export const components: Record<string, Component> = Object.fromEntries(
  Object.entries(json("design/workbench/components.json").components as Record<string, Component>).filter(([, c]) => c.kind !== "action" && !c.via),
);
export const treeRoots: string[] = json("design/workbench/components.json").treeRoots;
export const stories: Story[] = json("design/parity/stories.json").stories;
export const componentId = (name: string) => name.toLowerCase().replaceAll(" ", "-");
export const byId = new Map(Object.keys(components).map((name) => [componentId(name), name]));

/** A path as a variant value: tokens split on whitespace, so whitespace, `|` and `%` are escaped (`variantPath` in `src/web/lib/components.ts`). */
export const variantPath = (path: string): string => path.replace(/[%|\s]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase().padStart(2, "0")}`);

/** `name dim:value dim:value` tokens, as web's data attributes and the macOS row marker write them. */
export function parseTag(tag: string): [string, Record<string, string>] {
  const [name, ...tokens] = tag.trim().split(/\s+/);
  return [name ?? "", Object.fromEntries(tokens.filter((t) => t.includes(":")).map((t) => [t.slice(0, t.indexOf(":")), t.slice(t.indexOf(":") + 1)]))];
}

/** Starts the look server (src/desktop/look-server.ts) on a free port and returns its base URL. */
export async function lookServer(port: number): Promise<{ url: string; stop: () => void }> {
  const server = Bun.spawn(["bun", join(ori, "src/desktop/look-server.ts"), String(port)], { stdout: "pipe", stderr: "inherit", cwd: ori });
  const reader = server.stdout.getReader();
  let out = "";
  while (!out.includes("READY")) {
    const { value, done } = await reader.read();
    if (done) throw new Error("the look server stopped before it was ready");
    out += new TextDecoder().decode(value);
  }
  return { url: `http://127.0.0.1:${port}`, stop: () => server.kill() };
}

/** A todo glyph's state from its accessibility label, through ori-view's own state and agent labels (core/ori-view/src/todo.rs). */
export function glyphStates(): Map<string, string> {
  const todo = read("core/ori-view/src/todo.rs");
  const states = [...todo.slice(todo.indexOf("STATE_LABELS")).split("];")[0]!.matchAll(/\("([a-z-]+)", "([^"]+)"\)/g)].map((m) => [m[2]!, m[1]!] as const);
  const agents = [...todo.slice(todo.indexOf("fn agent_label")).split("\n}")[0]!.matchAll(/"([a-z]+)" => "([^"]+)"/g)].map((m) => [m[2]!, `agent-${m[1]}`] as const);
  return new Map([...states, ...agents]);
}

/** Carries out a story's web steps on a page that has loaded, in the order a person would: toast, expand, fold, close metadata, right-click, select, shift-click, comments, keys, type, hover. */
export async function runWebSteps(page: Page, steps: Steps, phone = false): Promise<void> {
  const row = (title: string) => page.locator(".row-with-actions", { hasText: title }).first();
  if (steps.toast) {
    await page.route("**/api/**", (route) => route.request().method() === "POST" && !route.request().url().includes("/list") ? route.fulfill({ status: 500, contentType: "application/json", body: JSON.stringify({ error: "The disk is full" }) }) : route.continue());
    await row("Call the plumber").locator("[data-component~='glyph']").first().click().catch(() => {});
    await page.waitForTimeout(600);
  }
  for (const title of steps.expand ?? []) {
    await row(title).locator(".row").first().hover().catch(() => {});
    await row(title).locator("[data-component~='disclosure']").first().click({ timeout: 3000 }).catch(() => {});
    await page.waitForTimeout(400);
  }
  for (const title of steps.fold ?? []) {
    await row(title).hover().catch(() => {});
    await row(title).getByRole("button", { name: "Collapse section" }).click({ timeout: 3000 }).catch(() => {});
    await page.waitForTimeout(400);
  }
  if (steps.closeMetadata) {
    await page.locator(".todo-properties > .drawer-seam").first().click({ timeout: 3000 }).catch(() => {});
    await page.waitForTimeout(400);
  }
  if (steps.rightClick) await row(steps.rightClick).locator(".row").first().click({ button: "right" }).catch(() => {});
  if (steps.select) {
    await row(steps.select).click({ button: "right" }).catch(() => {});
    const sheet = page.getByRole("dialog");
    const item = (name: string) => sheet.getByRole("menuitem", { name, exact: true }).or(sheet.getByRole("button", { name, exact: true })).first();
    if (!await item("Select").isVisible().catch(() => false)) await item("More").click({ timeout: 3000 }).catch(() => {});
    await item("Select").click({ timeout: 3000 }).catch(() => {});
  }
  if (steps.shiftClick) await row(steps.shiftClick).locator(".item-title").first().click({ modifiers: ["Shift"], timeout: 3000 }).catch(() => {});
  if (steps.openComments) {
    const heading = page.locator(".comments-heading[aria-expanded=false]").first();
    if (await heading.count()) await heading.click({ timeout: 3000 }).catch(() => {});
    await page.waitForTimeout(400);
  }
  for (const key of steps.keys ?? []) await page.keyboard.press(key);
  if (steps.type) await page.keyboard.type(steps.type);
  if (steps.hover && !phone) await row(steps.hover).locator(".row").first().hover().catch(() => {});
}
