import { expect, type Locator, type Page } from "@playwright/test";
import { createOriClient } from "../../sdk/client";
import { workerOrigin } from "./server";

export const api = createOriClient({ baseUrl: `${workerOrigin()}/api` }).ori;
export const options = { throwOnError: true as const };

/** A fresh folder at the workspace root, so journeys don't share state. */
export async function newFolder(prefix: string, texts: string[] = []) {
  const folder = await api.directory.create({ parentPath: "", title: `${prefix}-${Date.now().toString(36)}`, position: "end" }, options);
  if (texts.length > 0) await api.file.createMany({ parentPath: folder.path, texts, position: "end" }, options);
  return folder;
}

export async function texts(path: string): Promise<string[]> {
  const listing = await api.list({ path }, options);
  return listing.entries.map((entry) => entry.rawText ?? entry.title ?? entry.name);
}

export async function paths(path: string): Promise<string[]> {
  return (await api.list({ path }, options)).entries.map((entry) => entry.path);
}

export function textItemRow(page: Page, directoryPath: string, entryPath: string): Locator {
  return page.locator(`.row.text-item[data-row-key="directory:${directoryPath}:entry:${entryPath}"]`);
}

export function entryRow(page: Page, entryPath: string): Locator {
  return page.locator(`.row-with-actions[data-entry-path="${entryPath}"]`);
}

/** Taps on a phone, clicks on a desktop. */
export async function activate(target: Locator): Promise<void> {
  if (await target.page().evaluate(() => navigator.maxTouchPoints > 0)) await target.tap();
  else await target.click();
}

export async function search(page: Page, query: string): Promise<void> {
  const show = page.getByRole("button", { name: "Show sidebar" });
  const sidebarSearch = page.getByRole("navigation", { name: "Sidebar" }).getByRole("button", { name: "Search" });
  await show.or(sidebarSearch).waitFor();
  if (await show.isVisible()) await activate(show);
  await activate(sidebarSearch);
  await page.getByPlaceholder("Search items and commands").fill(query);
}

/** Opens a row's action sheet the way a desktop user does, by right-clicking it. */
export async function openRowMenu(row: Locator): Promise<void> {
  await expect(row.page().locator("textarea.text-item-field")).toHaveCount(0);
  await row.click({ button: "right" });
  await expect(row.page().getByRole("dialog")).toBeVisible();
}

export async function editText(row: Locator): Promise<void> {
  await openRowMenu(row);
  await tapAction(row.page(), "Edit text");
}

export async function selectRow(row: Locator): Promise<void> {
  await openRowMenu(row);
  await tapAction(row.page(), "Select");
  await expect(row).toHaveClass(/selected/);
}

/** A button on the phone sheet, a menu item on the desktop menu. */
export function menuItem(scope: Locator, name: string | RegExp, exact = typeof name === "string"): Locator {
  return scope.getByRole("button", { name, exact }).or(scope.getByRole("menuitem", { name, exact })).or(scope.getByRole("menuitemradio", { name, exact }));
}

export function rowWithText(page: Page, text: string): Locator {
  return page.locator(".row-with-actions").filter({ hasText: text }).first();
}

/** The opened item's actions: the More button on desktop, the location's name on a phone. */
export async function openHeaderMenu(page: Page): Promise<void> {
  await activate(page.locator(".topbar").getByRole("button", { name: /^More actions for / }).or(page.locator(".topbar .phone-path-name")));
}

/**
 * Taps an action in the open sheet. When the action sits in a submenu, `via`
 * names the submenu to open first.
 */
export async function tapAction(page: Page, label: string | RegExp, via?: string | RegExp): Promise<void> {
  const sheet = page.getByRole("dialog");
  const direct = menuItem(sheet, label);
  const more = menuItem(sheet, "More");
  await expect(sheet.getByRole("button").or(sheet.getByRole("menuitem")).first()).toBeVisible();
  if (!await direct.isVisible() && await more.isVisible()) await activate(more);
  if (via && !await direct.isVisible()) await activate(menuItem(sheet, via));
  await activate(direct);
}

export async function undo(page: Page): Promise<void> {
  await openHeaderMenu(page);
  await Promise.all([
    page.waitForResponse((response) => new URL(response.url()).pathname === "/api/history/undo" && response.ok()),
    activate(menuItem(page.getByRole("dialog"), /^Undo /)),
  ]);
}

export async function redo(page: Page): Promise<void> {
  await openHeaderMenu(page);
  await Promise.all([
    page.waitForResponse((response) => new URL(response.url()).pathname === "/api/history/redo" && response.ok()),
    tapAction(page, /^Redo /),
  ]);
}
