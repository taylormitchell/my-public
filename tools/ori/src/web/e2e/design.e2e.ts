import { expect, test, type Page } from "./fixtures";
import { addressUrl } from "../../shared/address";
import { api, entryRow, menuItem, newFolder, options, selectRow } from "./helpers";

const desktop = () => test.use({ viewport: { width: 1280, height: 900 }, isMobile: false, hasTouch: false });

/** Every component web desktop stamps as `data-component`, by its kebab-case name. */
const components = [
  "main-area",
  "page",
  "item",
  "chip",
  "open-control",
  "gutter",
  "add-control",
  "disclosure",
  "glyph",
  "label",
  "contents",
  "preview",
  "group-heading",
  "filtered-row",
  "ghost-row",
  "fold",
  "focus",
  "action-target",
  "contextual-menu",
  "header-menu",
  "drag-handle",
  "draft",
  "location",
  "history",
  "identity-line",
  "metadata-drawer",
  "layout",
  "grouping",
  "item-search",
  "placement-intent",
  "favourites",
  "favourite",
  "tab",
  "pane",
  "pane-divider",
  "palette",
  "command-bar",
  "more-commands",
  "sidebar-toggle",
  "field",
  "toast",
  "comments",
  "selection-pill",
];

async function stamped(page: Page): Promise<Set<string>> {
  return new Set(await page.evaluate(() => Array.from(document.querySelectorAll<HTMLElement>("[data-component]")).flatMap((element) => (element.dataset.component ?? "").split(" "))));
}

test.describe("design", () => {
  desktop();

  test("every component the catalogue maps on web desktop is stamped on web elements", async ({ page }) => {
    const dir = await newFolder("components", ["# Section", "Under the heading"]);
    const todo = await api.todo.create({ parentPath: dir.path, title: "Overdue todo", schedule: { from: "2020-01-02", by: "2020-01-02" }, position: "end" }, options);
    await api.todo.create({ parentPath: dir.path, title: "Finished", status: "done", position: "end" }, options);
    const file = await api.file.create({ parentPath: dir.path, name: "notes.txt", body: "one\ntwo\n", position: "end" }, options);
    await api.query.create({ parentPath: dir.path, title: "grouped", fields: { query: `type:todo directory:${dir.path}`, group: "status" }, position: "end" }, options);
    await api.comments.add({ path: dir.path, summary: "A comment", body: "" }, options);
    await api.settings.update({ patch: { favourites: [dir.path] }, expected: { favourites: [] } }, options);
    await page.goto(`${addressUrl(dir.path)}?design=on`);
    const seen = await stamped(page);

    await selectRow(entryRow(page, todo.path));
    await expect(page.locator("[data-component~='selection-pill']")).toBeVisible();
    for (const component of await stamped(page)) seen.add(component);
    await page.keyboard.press("Escape");
    await page.route("**/api/**", (route) => route.request().method() === "POST" && !route.request().url().includes("/list") ? route.fulfill({ status: 500, contentType: "application/json", body: JSON.stringify({ error: "The disk is full" }) }) : route.continue());
    await entryRow(page, todo.path).locator("[data-component~='glyph']").click();
    await expect(page.locator("[data-component~='toast']")).toBeVisible();
    for (const component of await stamped(page)) seen.add(component);
    await page.unroute("**/api/**");

    await entryRow(page, file.path).locator(".row").hover();
    await entryRow(page, file.path).locator("[data-component~='disclosure']").click();
    await expect(page.locator("[data-component~='preview']").first()).toBeVisible();
    await entryRow(page, todo.path).locator(".row").click({ button: "right" });
    await expect(page.locator("[data-component~='contextual-menu']")).toBeVisible();
    for (const component of await stamped(page)) seen.add(component);
    await page.keyboard.press("Escape");

    await entryRow(page, todo.path).locator(".row").hover();
    await entryRow(page, todo.path).locator("[data-component~='disclosure']").click();
    await expect(page.locator("[data-component~='ghost-row']")).toBeVisible();
    for (const component of await stamped(page)) seen.add(component);

    await page.keyboard.press("Control+k");
    await expect(page.locator("[data-component~='command-bar']")).toBeVisible();
    for (const component of await stamped(page)) seen.add(component);
    await page.keyboard.press("Escape");

    const handle = entryRow(page, todo.path).locator("[data-component~='drag-handle']");
    await entryRow(page, todo.path).locator(".row").hover();
    const box = (await handle.boundingBox())!;
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await page.mouse.down();
    await page.mouse.move(box.x + 40, box.y - 30, { steps: 6 });
    for (const component of await stamped(page)) seen.add(component);
    await page.mouse.up();

    await page.keyboard.press("Control+Backslash");
    await page.goto(`${addressUrl(todo.path)}`);
    await expect(page.locator("[data-component~='field']").first()).toBeVisible();
    for (const component of await stamped(page)) seen.add(component);
    await page.goto(addressUrl(`${dir.path}/grouped`));
    await expect(page.locator("[data-component~='group-heading']").first()).toBeVisible();
    for (const component of await stamped(page)) seen.add(component);
    await page.locator("[data-component~='header-menu']").click();
    for (const component of await stamped(page)) seen.add(component);

    expect(components.filter((component) => !seen.has(component))).toEqual([]);
  });

  test("a tab and each location segment offer Copy path, which copies its path and `.` for the root", async ({ page }) => {
    await page.addInitScript(() => {
      Object.defineProperty(navigator, "clipboard", { value: { writeText: async (text: string) => { (window as unknown as { copied: string }).copied = text; } } });
    });
    const dir = await newFolder("copy-path", ["A note"]);
    await page.goto(`${addressUrl(dir.path)}?design=on`);
    const copied = () => page.evaluate(() => (window as unknown as { copied: string }).copied);
    const copyPath = async (target: ReturnType<Page["locator"]>) => {
      await target.click({ button: "right" });
      await menuItem(page, "Copy path").click();
    };
    await copyPath(page.locator(".pane.focused .tab.active"));
    expect(await copied()).toBe(dir.path);
    await copyPath(page.locator(".crumbs .crumb").first());
    expect(await copied()).toBe(".");
    await copyPath(page.locator(".crumbs .crumb").last());
    expect(await copied()).toBe(dir.path);
  });

  test("tabs and panes: hidden without the design flag; with it, splits, modified clicks, Back per tab, one page live in two panes, and the layout restored", async ({ page }) => {
    const dir = await newFolder("panes", ["A note"]);
    const inner = await api.directory.create({ parentPath: dir.path, title: "inner", position: "end" }, options);
    const todo = await api.todo.create({ parentPath: dir.path, title: "Shared todo", position: "end" }, options);
    await page.goto(addressUrl(dir.path));
    await expect(entryRow(page, todo.path)).toBeVisible();
    await expect(page.locator(".tab-strip")).toHaveCount(0);

    await page.goto(`${addressUrl(dir.path)}?design=on`);
    const panes = page.locator(".pane");
    const focused = page.locator(".pane.focused");
    // Playwright reaches into the other panes' shadow roots, so rows are found in the focused pane.
    const inFocused = (path: string) => focused.locator(`.row-with-actions[data-entry-path="${path}"]`);
    await expect(panes).toHaveCount(1);
    await expect(page).toHaveURL(new RegExp(`${dir.path}$`));

    await page.keyboard.press("Control+Backslash");
    await expect(panes).toHaveCount(2);
    await expect(panes.nth(1)).toHaveClass(/focused/);
    await inFocused(inner.path).locator(".row").hover();
    await inFocused(inner.path).getByRole("button", { name: /^Open/ }).click();
    await expect(page).toHaveURL(new RegExp(`${inner.path}$`));
    await expect(focused.locator(".tab.active")).toHaveText("inner");
    await expect(panes.nth(0).locator(".tab.active")).toHaveText(dir.path);

    await page.keyboard.press("[");
    await expect(page).toHaveURL(new RegExp(`${dir.path}$`));
    await page.keyboard.press("]");
    await expect(page).toHaveURL(new RegExp(`${inner.path}$`));
    await page.keyboard.press("[");

    await inFocused(todo.path).locator(".row").hover();
    await inFocused(todo.path).getByRole("button", { name: /^Open/ }).click({ modifiers: ["Control"] });
    await expect(focused.locator(".tab")).toHaveCount(2);
    await expect(page).toHaveURL(new RegExp(`${todo.path}$`));
    await page.keyboard.press("Control+w");
    await expect(focused.locator(".tab")).toHaveCount(1);
    await expect(page).toHaveURL(new RegExp(`${dir.path}$`));
    await inFocused(todo.path).locator(".todo-title").click({ modifiers: ["Control"] });
    await expect(focused.locator(".tab")).toHaveCount(2);
    await expect(page).toHaveURL(new RegExp(`${todo.path}$`));
    await expect(page.locator("input.rename-field")).toHaveCount(0);
    await page.keyboard.press("Control+w");
    await expect(page).toHaveURL(new RegExp(`${dir.path}$`));

    // Both panes show the folder; completing the todo in one files it under the filtered row in the other too.
    const mirrored = () => panes.nth(0).evaluate((pane, path) => pane.querySelector(".mirror")!.shadowRoot!.querySelectorAll(`[data-entry-path="${path}"]`).length, todo.path);
    await expect.poll(mirrored).toBe(1);
    await inFocused(todo.path).locator(".todo-box").click();
    await expect.poll(mirrored).toBe(0);

    await page.reload();
    await expect(panes).toHaveCount(2);
    await expect(panes.nth(1)).toHaveClass(/focused/);
    await panes.nth(0).click({ position: { x: 200, y: 200 } });
    await expect(panes.nth(0)).toHaveClass(/focused/);
    await page.goto(`${addressUrl(dir.path)}?design=off`);
    await expect(page.locator(".tab-strip")).toHaveCount(0);
  });
  test("Open to the Right from a row's menu splits a pane off, then reuses it as a navigation that Back undoes", async ({ page }) => {
    const dir = await newFolder("open-right", ["A note"]);
    const first = await api.directory.create({ parentPath: dir.path, title: "first", position: "end" }, options);
    const second = await api.directory.create({ parentPath: dir.path, title: "second", position: "end" }, options);
    await page.goto(`${addressUrl(dir.path)}?design=on`);
    const panes = page.locator(".pane");
    const inPane = (index: number, path: string) => panes.nth(index).locator(`.row-with-actions[data-entry-path="${path}"]`);
    const openRight = async (index: number, path: string) => {
      await inPane(index, path).locator(".row").click({ button: "right" });
      await page.getByRole("menuitem", { name: "Open to the Right" }).click();
    };
    await expect(panes).toHaveCount(1);

    await openRight(0, first.path);
    await expect(panes).toHaveCount(2);
    await expect(panes.nth(1)).toHaveClass(/focused/);
    await expect(page).toHaveURL(new RegExp(`${first.path}$`));
    await expect(panes.nth(0).locator(".tab.active")).toHaveText(dir.path);

    await panes.nth(0).click({ position: { x: 200, y: 200 } });
    await openRight(0, second.path);
    await expect(panes).toHaveCount(2);
    await expect(panes.nth(1).locator(".tab")).toHaveCount(1);
    await expect(panes.nth(1)).toHaveClass(/focused/);
    await expect(page).toHaveURL(new RegExp(`${second.path}$`));
    await page.keyboard.press("[");
    await expect(page).toHaveURL(new RegExp(`${first.path}$`));
  });
});
