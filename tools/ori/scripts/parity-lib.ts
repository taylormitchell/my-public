// Shared by the parity scripts: the component catalogue, the stories, tag parsing and the look server.
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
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
/** One step of a story, the same for every client, each of which carries it out with its own input (`runWebSteps`, `desktopScript`, `ParityStories.swift`). A title names a row. */
export type Step =
  | { hover: string } | { edit: string } | { expand: string } | { fold: string } | { add: string } | { rightClick: string } | { select: string } | { shiftClick: string }
  | { keys: string[] } | { type: string } | { openComments: true } | { expandLinks: true } | { closeMetadata: true } | { toast: true }
  /** Writes to API routes ending in this path never answer from here on, so the story ends while they are in flight. */
  | { hold: string };
export type Story = {
  id: string;
  title: string;
  page: string;
  steps: Step[];
  /** A hand-coded scene the macOS app runs instead of the steps, for steps it cannot carry out yet (src/desktop/src/app.rs `scenes`). */
  desktop?: { scene: string };
  /** Steps iOS takes instead (its own `details`, `palette` and `trash` among them), or why it cannot reach the story. */
  ios?: { steps?: Record<string, unknown>[]; skip?: string };
};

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

/** Starts the look server (src/desktop/look-server.ts) on `port` (0 for any free one) and returns its base URL. */
export async function lookServer(port: number, env: Record<string, string> = {}): Promise<{ url: string; stop: () => void }> {
  const server = Bun.spawn(["bun", join(ori, "src/desktop/look-server.ts"), String(port)], { stdout: "pipe", stderr: "inherit", cwd: ori, env: { ...process.env, ...env } });
  const reader = server.stdout.getReader();
  let out = "";
  while (!/READY \d+\n/.test(out)) {
    const { value, done } = await reader.read();
    if (done) throw new Error("the look server stopped before it was ready");
    out += new TextDecoder().decode(value);
  }
  return { url: `http://127.0.0.1:${out.match(/READY (\d+)/)![1]}`, stop: () => server.kill() };
}

/** A todo glyph's state from its accessibility label, through ori-view's own state and agent labels (core/ori-view/src/todo.rs). */
export function glyphStates(): Map<string, string> {
  const todo = read("core/ori-view/src/todo.rs");
  const states = [...todo.slice(todo.indexOf("STATE_LABELS")).split("];")[0]!.matchAll(/\("([a-z-]+)", "([^"]+)"\)/g)].map((m) => [m[2]!, m[1]!] as const);
  const agents = [...todo.slice(todo.indexOf("fn agent_label")).split("\n}")[0]!.matchAll(/"([a-z]+)" => "([^"]+)"/g)].map((m) => [m[2]!, `agent-${m[1]}`] as const);
  return new Map([...states, ...agents]);
}

/** Carries out a story's steps, in order, on a web page that has loaded; a phone does not hover. */
export async function runWebSteps(page: Page, steps: Step[], phone = false): Promise<void> {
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

type DesktopElement = { key?: string; text?: string };

/**
 * Runs the macOS app headless on `page` of the look server at `api` and writes what `out` asks for (`--tree` and `--snap`
 * arguments). A story with a `desktop.scene` runs that scene; otherwise its steps become a Rune `--script` on the settled
 * page: a title resolves to its row's element keys through a `--tree` of the script so far, a click moves the pointer
 * there first, keys are Rune key events (Control is Cmd), and `--settle` waits for the workspace's answers.
 */
export function runDesktop(binary: string, story: Story, api: string, out: string[]): { stderr: string } {
  const env = { ...process.env, ORI_DESKTOP_WORKSPACE: api, ORI_DESKTOP_PAGE: story.page === "trash" ? "home" : story.page, ORI_DESKTOP_NO_UPDATE: "1" };
  const run = (args: string[]) => Bun.spawnSync([binary, ...args, "--size", "1100x720"], { env, stdout: "pipe", stderr: "pipe" });
  if (story.desktop) return { stderr: run([...out, "--scene", story.desktop.scene]).stderr.toString() };
  if (!story.steps.length) return { stderr: run([...out, "--scene", "settled", "--settle"]).stderr.toString() };
  const dir = `/tmp/ori-parity-script/${story.id}`;
  mkdirSync(dir, { recursive: true });
  const script: Record<string, unknown>[] = [];
  let t = 0.5;
  const at = (event: Record<string, unknown>, gap = 0.6) => { script.push({ t, ...event }); t += gap; };
  const write = () => { writeFileSync(`${dir}/script.json`, JSON.stringify(script)); return ["--script", `${dir}/script.json`, "--realtime"]; };
  let elements: DesktopElement[] | null = null;
  const uid = (title: string): string => {
    const find = () => elements?.find((e) => e.key?.startsWith("f:") && e.text === title)?.key?.slice(2);
    if (!find()) {
      const tree = `${dir}/before.json`;
      rmSync(tree, { force: true });
      const pass = run(["--tree", tree, "--scene", "settled", "--settle", ...(script.length ? write() : [])]);
      if (!existsSync(tree)) throw new Error(`${story.id}: no tree before a step\n${pass.stderr.toString()}`);
      elements = JSON.parse(readFileSync(tree, "utf8")).elements;
    }
    const found = find();
    if (!found) throw new Error(`${story.id}: the macOS app shows no row "${title}"`);
    return found;
  };
  const key = (name: string) => {
    const parts = name.split("+");
    const mods = Object.fromEntries(parts.slice(0, -1).map((m) => [m === "Control" || m === "Meta" ? "cmd" : m.toLowerCase(), true]));
    return { type: "key", name: parts.at(-1)!, ...mods };
  };
  for (const step of story.steps) {
    if ("hold" in step) {
      const held = Bun.spawnSync(["curl", "-sf", "--get", "--data-urlencode", `route=${step.hold}`, `${api.replace(/\/api$/, "")}/hold`]);
      if (held.exitCode) throw new Error(`${story.id}: the look server did not hold ${step.hold}`);
    }
    else if ("hover" in step) at({ type: "move", key: `row:${uid(step.hover)}` });
    else if ("expand" in step) { const id = uid(step.expand); at({ type: "move", key: `row:${id}` }, 0.2); at({ type: "click", key: `disclose:${id}` }, 1); }
    else if ("fold" in step) { const id = uid(step.fold); at({ type: "move", key: `row:${id}` }, 0.2); at({ type: "click", key: `fold:${id}` }, 1); }
    else if ("edit" in step) { const id = uid(step.edit); at({ type: "click", key: `f:${id}` }, 0.6); }
    else if ("add" in step) { const id = uid(step.add); at({ type: "move", key: `row:${id}` }, 0.2); at({ type: "click", key: `add:${id}` }, 1); }
    else if ("expandLinks" in step) {
      const pass = run(["--tree", `${dir}/links.json`, "--scene", "settled", "--settle"]);
      const toggle = (JSON.parse(readFileSync(`${dir}/links.json`, "utf8")).elements as DesktopElement[]).find((e) => e.key?.startsWith("toggle:") && e.key.endsWith(":links"))?.key;
      if (!toggle) throw new Error(`${story.id}: the macOS app shows no Links toggle\n${pass.stderr.toString()}`);
      at({ type: "click", key: toggle }, 1);
    }
    else if ("keys" in step) for (const name of step.keys) at(key(name));
    else if ("type" in step) at({ type: "type", text: step.type }, 0.2 + step.type.length * 0.035);
    else throw new Error(`${story.id}: the macOS app cannot carry out ${JSON.stringify(step)} yet; give the story a desktop.scene`);
  }
  return { stderr: run([...out, "--scene", "settled", "--settle", ...write()]).stderr.toString() };
}
