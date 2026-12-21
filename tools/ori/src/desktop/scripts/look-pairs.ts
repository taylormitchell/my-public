// Snapshot pairs for the look pass: each scene drawn by web desktop (Playwright, `?design=on`) and by the native app
// (headless `--snap`) on the look seed, side by side in one image. Run on the Mac from `tools/ori/src/desktop` with the look
// server up (`bun ../../src/desktop/look-server.ts 4790` from `tools/ori`) and a release build:
// `bun scripts/look-pairs.ts [out dir] [scene ...]`.
import { chromium, type Page } from "@playwright/test";
import { mkdir } from "node:fs/promises";
import { join, resolve } from "node:path";

const base = process.env.LOOK_BASE ?? "http://127.0.0.1:4790";
const out = resolve(process.argv[2] ?? "shots/look");
const only = process.argv.slice(3);
const [width, height] = [1100, 720];

type Scene = {
  name: string;
  dark?: boolean;
  page: string;
  native: { scene: string; script?: object[]; page?: string };
  web: (page: Page) => Promise<void>;
};

const row = (page: Page, text: string) => page.locator(".row", { hasText: text }).first();
/** Picks a command from the page's … menu, through its submenu when given. */
const pageMenu = async (page: Page, label: string, submenu?: string) => {
  await page.locator('button[aria-label^="More actions for"]').click();
  if (submenu) await page.getByText(submenu, { exact: true }).last().hover();
  await page.getByText(label, { exact: true }).last().click();
  await page.waitForTimeout(500);
};
const expandTitle = async (page: Page, title: string) => {
  await row(page, title).hover();
  const disclosure = row(page, title).locator("[data-component~='disclosure']").first();
  if (!(await disclosure.getAttribute("class"))?.includes("open")) await disclosure.click();
  await page.waitForTimeout(400);
};
const scenes: Scene[] = [
  { name: "folder-light", page: "home", native: { scene: "settled" }, web: async () => {} },
  { name: "folder-dark", dark: true, page: "home", native: { scene: "settled" }, web: async () => {} },
  { name: "hover", page: "home", native: { scene: "settled", script: [{ t: 0, type: "move", x: 520, y: 0 }] }, web: async (page) => { await row(page, "Plan the trip").hover(); } },
  { name: "expanded", page: "home", native: { scene: "expanded" }, web: async (page) => {
    await row(page, "receipts").hover();
    const disclosure = row(page, "receipts").locator(".disclosure, .trailing-disclosure").first();
    if (!(await disclosure.getAttribute("class"))?.includes("open")) await disclosure.click();
    await page.waitForTimeout(400);
  } },
  { name: "todo-inline-drawer-open", page: "home", native: { scene: "expanded-todo" }, web: async (page) => { await expandTitle(page, "Plan the trip"); const seam = page.locator(".todo-properties > .drawer-seam:not(.open)").first(); if (await seam.count()) await seam.click(); await page.waitForTimeout(300); } },
  { name: "todo-inline-drawer-closed", page: "home", native: { scene: "expanded-todo-closed" }, web: async (page) => { await expandTitle(page, "Plan the trip"); } },
  { name: "empty-todo-inline", page: "home", native: { scene: "expanded-empty-todo" }, web: async (page) => { await expandTitle(page, "Call the plumber"); const seam = page.locator(".todo-properties > .drawer-seam:not(.open)").first(); if (await seam.count()) await seam.click(); await page.waitForTimeout(300); } },
  { name: "empty-todo-page", page: "home/call-the-plumber", native: { scene: "settled" }, web: async () => {} },
  { name: "todo", page: "home/plan-the-trip", native: { scene: "settled" }, web: async () => {} },
  { name: "todo-drawer-closed", page: "home/plan-the-trip", native: { scene: "drawer" }, web: async (page) => { await page.locator(".page-header > .drawer-seam").click(); await page.waitForTimeout(300); } },
  { name: "toast-error", page: "home", native: { scene: "toast" }, web: async (page) => {
    await page.evaluate(() => document.querySelector(".app")?.insertAdjacentHTML("beforeend", `<button type="button" class="toast" role="alert">Undid Complete “Call the plumber”, except 1 part changed since</button>`));
  } },
  { name: "settings", page: "home", native: { scene: "settings" }, web: async (page) => { await page.getByRole("button", { name: "Settings" }).click(); await page.waitForTimeout(300); } },
  { name: "help", page: "home", native: { scene: "help" }, web: async (page) => {
    await page.locator('button[aria-label^="More actions for"]').click();
    await page.getByText("Workspace", { exact: true }).last().hover();
    await page.getByText("Help", { exact: true }).last().click();
    await page.waitForTimeout(300);
  } },
  { name: "command-search", page: "home", native: { scene: "palette" }, web: async (page) => { await page.keyboard.press("Meta+k"); await page.waitForTimeout(400); } },
  { name: "command-search-typed", page: "home", native: { scene: "palette-typed" }, web: async (page) => { await page.keyboard.press("Meta+k"); await page.keyboard.type("sched"); await page.waitForTimeout(600); } },
  { name: "selection", page: "home", native: { scene: "selection" }, web: async (page) => {
    await row(page, "Plan the trip").locator(".todo-title").first().click();
    await page.keyboard.press("Escape");
    await page.keyboard.press("Shift+ArrowDown");
    await page.waitForTimeout(300);
  } },
  { name: "move-to", page: "home", native: { scene: "move-to" }, web: async (page) => {
    await row(page, "Plan the trip").click({ button: "right" });
    await page.getByText("Move to…", { exact: true }).click();
    await page.waitForTimeout(400);
  } },
  { name: "schedule", page: "home", native: { scene: "schedule" }, web: async (page) => {
    await row(page, "Call the plumber").click({ button: "right" });
    await page.getByText("Schedule", { exact: true }).last().hover();
    await page.getByText("Schedule…", { exact: true }).last().click();
    await page.waitForTimeout(400);
  } },
  { name: "blocker", page: "errands", native: { scene: "blocker", page: "errands/renew-the-permit" }, web: async (page) => {
    await page.goto(`${base}/errands/renew-the-permit`);
    await page.locator(".blocked-blocker").first().click();
    await page.waitForTimeout(500);
  } },
  { name: "crumbs", page: "home/receipts", native: { scene: "settled" }, web: async () => {} },
  { name: "history-light", page: "home/receipts", native: { scene: "history" }, web: async (page) => { await page.locator(".crumb", { hasText: "home" }).first().click(); await page.waitForTimeout(500); } },
  { name: "history-dark", dark: true, page: "home/receipts", native: { scene: "history" }, web: async (page) => { await page.locator(".crumb", { hasText: "home" }).first().click(); await page.waitForTimeout(500); } },
  { name: "query", page: "views/Open todos", native: { scene: "settled" }, web: async () => {} },
  { name: "chips", page: "errands", native: { scene: "settled" }, web: async () => {} },
  { name: "chips-hover", page: "errands", native: { scene: "settled", script: [{ t: 0, type: "move", x: 520, y: Number(process.env.LOOK_CHIPS_Y ?? 193) }] }, web: async (page) => { await row(page, "Renew the permit").hover(); await page.waitForTimeout(500); } },
  { name: "agents", page: "agents", native: { scene: "settled" }, web: async () => {} },
  { name: "agents-dark", dark: true, page: "agents", native: { scene: "settled" }, web: async () => {} },
  { name: "zoom", page: "home", native: { scene: "zoom" }, web: async (page) => { await page.locator(".heading-marker").first().click(); await page.waitForTimeout(500); } },
  { name: "filter", page: "home", native: { scene: "filter" }, web: async (page) => { await pageMenu(page, "Filter…", "View"); } },
  { name: "query-expression", page: "views/Open todos", native: { scene: "query-expression" }, web: async (page) => { await pageMenu(page, "Edit expression"); } },
  { name: "expand-all", page: "home", native: { scene: "expand-all" }, web: async (page) => { await pageMenu(page, "Expand all", "View"); } },
  { name: "panes", page: "home", native: { scene: "split" }, web: async (page) => {
    await page.keyboard.press("Meta+Backslash");
    await page.waitForTimeout(500);
  } },
  { name: "slash-menu", page: "home", native: { scene: "slash" }, web: async (page) => {
    await row(page, "receipts").hover();
    await row(page, "receipts").locator(".row-add").click();
    await page.keyboard.type("/");
    await page.waitForTimeout(300);
  } },
  { name: "trash", page: "home", native: { scene: "trash" }, web: async (page) => { await page.getByRole("button", { name: "Trash" }).click(); await page.waitForTimeout(600); } },
  { name: "add-comment", page: "home/plan-the-trip", native: { scene: "add-comment" }, web: async (page) => { await pageMenu(page, "Add comment…"); } },
  { name: "panes-dark", dark: true, page: "home", native: { scene: "split" }, web: async (page) => {
    await page.keyboard.press("Meta+Backslash");
    await page.waitForTimeout(500);
  } },
  { name: "file-preview", page: "home/notes.md", native: { scene: "settled" }, web: async () => {} },
  { name: "file-edit", page: "home/notes.md", native: { scene: "file-edit" }, web: async (page) => { await page.locator(".topbar .file-mode").click(); await page.waitForTimeout(300); } },
];

await mkdir(out, { recursive: true });
const browser = await chromium.launch();
for (const scene of scenes.filter((scene) => only.length === 0 || only.includes(scene.name))) {
  const context = await browser.newContext({ viewport: { width, height }, deviceScaleFactor: 2, colorScheme: scene.dark ? "dark" : "light" });
  const page = await context.newPage();
  await page.goto(`${base}/?design=on`);
  await page.goto(`${base}/${encodeURI(scene.page)}`);
  await page.waitForSelector(scene.name === "empty-todo-page" ? ".page-title-row" : ".row, .file-editor");
  await page.waitForTimeout(600);
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
  await scene.web(page);
  await page.mouse.move(scene.name === "hover" ? -1 : 2, height - 2).catch(() => {});
  if (scene.name === "hover") await row(page, "Plan the trip").hover();
  if (scene.name === "chips-hover") { await row(page, "Renew the permit").hover(); await page.waitForTimeout(500); }
  const webShot = join(out, `${scene.name}.web.png`);
  await page.screenshot({ path: webShot });
  await context.close();

  const nativeShot = join(out, `${scene.name}.native.png`);
  const args = ["--snap", nativeShot, "--scene", scene.native.scene, "--size", `${width}x${height}`, "--scale", "2", "--theme", scene.dark ? "dark" : "light"];
  if (scene.native.script) {
    const script = join(out, `${scene.name}.script.json`);
    await Bun.write(script, JSON.stringify(scene.native.script.map((event) => ({ ...event, y: (event as { y: number }).y || Number(process.env.LOOK_HOVER_Y ?? 308) }))));
    args.push("--script", script, "--at", "0.2");
  }
  const native = Bun.spawnSync(["target/release/ori-desktop", ...args], { env: { ...process.env, ORI_DESKTOP_WORKSPACE: `${base}/api`, ORI_DESKTOP_PAGE: scene.native.page ?? scene.page }, stdout: "pipe", stderr: "pipe" });
  if (native.exitCode !== 0) console.error(scene.name, native.stderr.toString().slice(-2000));

  const pair = await browser.newPage({ viewport: { width: width * 2 + 24, height: height + 40 }, deviceScaleFactor: 1 });
  const image = async (path: string) => `data:image/png;base64,${Buffer.from(await Bun.file(path).arrayBuffer()).toString("base64")}`;
  await pair.setContent(`<body style="margin:0;background:#888;font:13px -apple-system;display:flex;gap:8px;padding:8px">
    <figure style="margin:0"><figcaption>web · ${scene.name}</figcaption><img src="${await image(webShot)}" width="${width}"></figure>
    <figure style="margin:0"><figcaption>native · ${scene.name}</figcaption><img src="${await image(nativeShot).catch(() => "")}" width="${width}"></figure></body>`);
  await pair.screenshot({ path: join(out, `${scene.name}.png`) });
  await pair.close();
  console.log(join(out, `${scene.name}.png`));
}
await browser.close();
