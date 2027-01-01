import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { expect, poll, settled, test, type Locator, type Page, type Route } from "./fixtures";
import { addressFromLocation, addressUrl } from "../../shared/address";
import { fakeSessionDetails } from "../../shared/fake-session-details";
import { todayLocalDate } from "../../shared/todo";
import { api, editText, textItemRow, entryRow, menuItem, newFolder, openHeaderMenu, openRowMenu, options, paths, redo, rowWithText, search, selectRow, tapAction, texts, undo } from "./helpers";

const editor = (page: Page) => page.locator("textarea.text-item-field");
const row = (page: Page, text: string) => page.locator("[data-row-key]").filter({ hasText: text }).first();
const pathParam = (page: Page, name: string) => new URL(page.url()).searchParams.get(name);
const routePathOf = (url: string) => addressFromLocation(new URL(url).pathname, new URL(url).search);
const routePath = (page: Page) => routePathOf(page.url());
const desktop = () => test.use({ viewport: { width: 1280, height: 900 }, isMobile: false, hasTouch: false });

/** Presses with a finger, holds past the long-press delay, then follows `moves`. */
async function touchHold(page: Page, target: Locator, moves: Array<{ dx: number; dy: number }> = []) {
  const box = await target.boundingBox();
  if (!box) throw new Error("Touch target is not visible");
  let x = box.x + 60;
  let y = box.y + box.height / 2;
  const cdp = await page.context().newCDPSession(page);
  await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x, y }] });
  await page.waitForTimeout(500);
  for (const { dx, dy } of moves) {
    for (let step = 1; step <= 8; step++) {
      await cdp.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: [{ x: x + (dx * step) / 8, y: y + (dy * step) / 8 }] });
      await page.waitForTimeout(16);
    }
    x += dx;
    y += dy;
  }
  await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
}

/** Presses `source` with the mouse and moves it to `fraction` of the way down `target`, offset sideways by `dx`. */
async function dragOver(page: Page, source: Locator, target: Locator, fraction: number, dx = 0): Promise<void> {
  await settled(page);
  const from = await source.boundingBox();
  const to = await target.boundingBox();
  if (!from || !to) throw new Error("Rows are not visible");
  const x = from.x + Math.min(from.width / 2, 120);
  await page.mouse.move(x, from.y + from.height / 2);
  await page.mouse.down();
  await page.mouse.move(x, from.y + from.height, { steps: 4 });
  await page.mouse.move(x + dx, to.y + to.height * fraction, { steps: 8 });
}

/** A drop swallows clicks for 400ms so releasing the mouse cannot activate the row under it. */
const afterDrop = (page: Page) => page.waitForTimeout(450);

async function fold(page: Page, heading: string, hidden: string): Promise<void> {
  await row(page, heading).getByRole("button", { name: "Collapse section" }).click();
  await expect(row(page, hidden)).toHaveCount(0);
}

test("writing notes: split and merge text items, change types with slash, search, edit a file", async ({ page }) => {
  await page.goto("/");
  await search(page, "call the bank");
  await page.getByRole("button", { name: /Call the bank/ }).tap();
  await expect(page.getByRole("navigation", { name: "Location" })).toContainText("Call the bank");
  await poll(() => routePath(page)).toBe("todo/call-the-bank");
  await page.goBack();
  await expect(page.getByRole("navigation", { name: "Location" })).not.toContainText("Call the bank");
  await poll(() => routePath(page)).toBe("");

  const dir = await newFolder("write", ["First", "Second"]);
  const [firstPath, secondPath] = await paths(dir.path);
  await page.goto(addressUrl(dir.path));

  await editText(row(page, "First"));
  await expect(editor(page)).toBeFocused();
  await editor(page).press("End");
  await editor(page).pressSequentially(" edited");
  await editor(page).press("Enter");
  await expect(editor(page)).toBeFocused();
  await page.keyboard.type("Inserted");
  // The continuation Enter opens keeps its place as a blank text when left (EDT-06).
  await page.keyboard.press("Enter");
  await page.keyboard.press("Escape");
  await poll(() => texts(dir.path)).toEqual(["First edited", "Inserted", "", "Second"]);
  const written = await paths(dir.path);
  expect([written[0], written[3]]).toEqual([firstPath, secondPath]);
  await page.reload();
  await expect(page.locator(".row-with-actions")).toHaveCount(4);
  expect(await page.locator(".row-with-actions .text-item-text").allTextContents()).toEqual(["First edited", "Inserted", " ", "Second"]);
  expect(await paths(dir.path)).toEqual(written);

  const spacer = page.locator(".row.text-item").filter({ has: page.locator(".text-item-text", { hasText: /^ $/ }) });
  await editText(spacer);
  await editor(page).pressSequentially("/hea");
  await expect(page.getByRole("option", { name: /Heading/ })).toBeVisible();
  await editor(page).press("Enter");
  await expect(editor(page)).toHaveValue("# ");
  await editor(page).pressSequentially("Title");
  await editor(page).press("Escape");
  await poll(() => texts(dir.path)).toEqual(["First edited", "Inserted", "# Title", "Second"]);
  expect(await paths(dir.path)).toEqual(written);

  await editText(row(page, "Second"));
  await editor(page).fill("");
  await editor(page).press("Backspace");
  await expect(editor(page)).toHaveValue("# Title");
  await page.keyboard.type(" kept");
  await page.keyboard.press("Escape");
  await poll(() => texts(dir.path)).toEqual(["First edited", "Inserted", "# Title kept"]);

  await page.getByRole("button", { name: "New item" }).tap();
  await page.keyboard.type("/to");
  await expect(page.getByRole("option", { name: /Todo/ })).toBeVisible();
  await page.keyboard.press("Enter");
  await page.keyboard.type("Buy milk");
  await page.keyboard.press("Escape");
  await poll(async () => (await api.list({ path: dir.path }, options)).entries.at(0)?.title).toBe("Buy milk");
  await row(page, "Buy milk").getByRole("button", { name: "Complete Buy milk" }).tap();
  await poll(async () => (await api.list({ path: dir.path, includeHidden: true }, options)).entries.find((entry) => entry.title === "Buy milk")?.frontmatter.status).toBe("done");

  await page.getByRole("button", { name: "New item" }).tap();
  await page.keyboard.type("/lin");
  await expect(page.getByRole("option", { name: /Link to item/ })).toBeVisible();
  await expect(page.getByRole("option", { name: /Link from/ })).toBeVisible();
  await page.keyboard.press("Enter");
  const chooser = page.getByRole("dialog", { name: "Link to item" });
  await chooser.getByPlaceholder("Search items").fill("call the bank");
  await chooser.getByRole("button", { name: /Call the bank/ }).first().tap();
  await poll(async () => (await api.list({ path: dir.path, includeHidden: true }, options)).entries.at(0)?.targetPath).toBe("todo/call-the-bank");

  const file = await api.file.create({ parentPath: dir.path, name: "readme.md", body: "# Readme\n\nHello from a file.\n", position: "end" }, options);
  await page.goto(addressUrl(file.path));
  await expect(page.locator(".md-view")).toContainText("Hello from a file");
  await page.getByRole("button", { name: "Edit", exact: true }).tap();
  await page.locator("textarea.file-field").fill("# Readme\n\nEdited on the web.\n");
  await expect(page.getByRole("button", { name: "Save", exact: true })).toHaveCount(0);
  await poll(async () => (await api.fs.read({ path: file.path }, options)).content).toBe("# Readme\n\nEdited on the web.\n");
  await page.locator("textarea.file-field").press("Escape");
  await expect(page.locator(".md-view")).toContainText("Edited on the web");

  const notes = await api.file.create({ parentPath: dir.path, name: "notes.txt", body: "plain words\n", position: "end" }, options);
  await page.goto(addressUrl(notes.path));
  await expect(page.getByLabel("File text")).toContainText("plain words");
  await page.keyboard.press("ControlOrMeta+e");
  await expect(page.getByRole("textbox", { name: "File source" })).toBeFocused();
  await page.getByRole("textbox", { name: "File source" }).fill("saved on leaving\n");
  await page.keyboard.press("ControlOrMeta+e");
  await expect(page.getByLabel("File text")).toContainText("saved on leaving");
  await poll(async () => (await api.fs.read({ path: notes.path }, options)).content).toBe("saved on leaving\n");

  const plain = await api.file.create({ parentPath: dir.path, name: "plain.md", body: "See [the notes](notes.txt).\n", position: "end" }, options);
  await page.goto(`${addressUrl(plain.path)}?bare`);
  await expect(page.getByRole("button", { name: "Edit", exact: true })).toBeVisible();
  await page.getByRole("link", { name: "the notes" }).tap();
  await expect(page.getByLabel("File text")).toContainText("saved on leaving");
  expect(new URL(page.url()).search).toBe("?bare");
  await expect(page.getByRole("button", { name: "Search", exact: true })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Show sidebar" })).toHaveCount(0);

  const table = await api.file.create({ parentPath: dir.path, name: "people.csv", body: "name,city\nAda,\"London, UK\"\n", position: "end" }, options);
  await page.goto(addressUrl(table.path));
  await expect(page.getByLabel("File table").getByRole("cell", { name: "London, UK" })).toBeVisible();

  const database = await api.database.create({ parentPath: dir.path, name: "shop" }, options);
  await api.database.sql({ path: database.path, sql: "create table items(id integer primary key, name text); insert into items(name) values ('pear')" }, options);
  await page.goto(addressUrl(database.path));
  await page.getByRole("cell", { name: "pear" }).dblclick();
  await page.getByLabel("Edit name").fill("plum");
  await page.getByLabel("Edit name").press("Enter");
  await poll(async () => (await api.database.sql({ path: database.path, sql: "select name from items" }, options)).rows).toEqual([["plum"]]);
  await page.getByRole("button", { name: "Undo" }).tap();
  await poll(async () => (await api.database.sql({ path: database.path, sql: "select name from items" }, options)).rows).toEqual([["pear"]]);
});

test.describe("todo fields", () => {
  test("on a phone they are bottom sheets, a schedule is one undo step, and a blocker links another todo", async ({ page }) => {
    const parent = await newFolder("phone-fields");
    const todo = await api.todo.create({ parentPath: parent.path, title: "Ship the change", description: "Keep this description", position: "end" }, options);
    const other = await api.todo.create({ parentPath: parent.path, title: "First review", position: "end" }, options);
    await page.goto(addressUrl(todo.path));
    await expect(page.locator(".phone-path-name")).toContainText("Ship the change");
    await page.getByRole("button", { name: /^Details of / }).tap();
    await page.getByRole("dialog", { name: "Ship the change" }).locator(".properties").getByRole("button", { name: "Ready" }).tap();
    await expect(page.getByRole("dialog", { name: "Status" })).toBeVisible();
    await expect(page.locator(".popover-layer, .dialog-layer")).toHaveCount(0);
    await page.keyboard.press("Escape");

    await page.goto(addressUrl(parent.path));
    await openRowMenu(entryRow(page, todo.path));
    await page.getByRole("dialog").getByRole("button", { name: /^Schedule…/ }).tap();
    const sheet = page.getByRole("dialog", { name: "Schedule" });
    await sheet.getByRole("button", { name: "Split into start and do-by dates" }).tap();
    await sheet.getByLabel("Start", { exact: true }).fill("2099-01-02");
    await sheet.getByLabel("Do by", { exact: true }).fill("2099-01-09");
    await expect(sheet.locator(".schedule-summary")).toContainText("Hidden until");
    await sheet.getByRole("button", { name: /^Repeat/ }).tap();
    await sheet.getByRole("button", { name: "Weekly", exact: true }).tap();
    await sheet.getByRole("button", { name: /^Reminder/ }).tap();
    await sheet.getByLabel("Remind at").fill("2099-01-09T09:00");
    await sheet.getByRole("button", { name: "Save", exact: true }).tap();
    await poll(async () => (await api.todo.get({ path: todo.path }, options)).schedule).toEqual({ from: "2099-01-02", by: "2099-01-09", repeat: "weekly" });
    expect((await api.todo.get({ path: todo.path }, options)).reminder?.at).toBeTruthy();
    await undo(page);
    await poll(async () => (await api.todo.get({ path: todo.path }, options)).schedule).toBeNull();
    expect((await api.todo.get({ path: todo.path }, options)).reminder).toBeNull();

    const blockedMenu = async () => {
      await openRowMenu(entryRow(page, todo.path));
      await tapAction(page, /^Blocked…/);
      return page.getByRole("dialog", { name: "Blocked", exact: true });
    };
    let form = await blockedMenu();
    await form.getByLabel("Reason").fill("Waiting for review");
    await form.getByRole("button", { name: "Choose a todo" }).click();
    const chooser = page.getByRole("dialog", { name: "Choose blocker", exact: true });
    await expect(chooser.getByRole("button", { name: new RegExp(`Ship the change · /${todo.path}`) })).toHaveCount(0);
    await chooser.getByRole("button", { name: `First review · /${other.path}`, exact: true }).click();
    await expect(form.getByLabel("Reason")).toHaveValue("Waiting for review");
    await form.getByRole("button", { name: "Save", exact: true }).click();
    const blocked = { reason: "Waiting for review", by: other.id };
    await poll(async () => (await api.todo.get({ path: todo.path }, options)).blocked).toEqual(blocked);
    await page.keyboard.press("Control+z");
    await poll(async () => (await api.todo.get({ path: todo.path }, options)).blocked).toBeNull();
    await page.keyboard.press("Control+Shift+z");
    await poll(async () => (await api.todo.get({ path: todo.path }, options)).blocked).toEqual(blocked);

    form = await blockedMenu();
    await form.getByLabel("Reason").fill("Not saved");
    await page.route("**/api/todo/update", (route) => route.fulfill({ status: 503, json: { error: "Temporarily unavailable" } }));
    await form.getByRole("button", { name: "Save", exact: true }).click();
    await expect(form.getByRole("alert")).toBeVisible();
    await expect(form.getByLabel("Reason")).toHaveValue("Not saved");
    await page.unroute("**/api/todo/update");
    await form.getByRole("button", { name: "Unblock", exact: true }).click();
    await poll(async () => (await api.todo.get({ path: todo.path }, options)).blocked).toBeNull();
    expect((await api.todo.get({ path: todo.path }, options)).description).toBe("Keep this description");

    // Comments: with no comments there is no section, so add the first from the page menu; open it, edit its title, and undo the edit.
    await page.goto(addressUrl(todo.path));
    const comments = page.locator(".comments-section");
    await expect(page.getByRole("navigation", { name: "Location" })).toContainText(todo.title ?? "");
    await expect(comments).toHaveCount(0);
    await openHeaderMenu(page);
    await tapAction(page, "Add comment…");
    const commentForm = page.getByRole("dialog", { name: "Add comment" });
    await commentForm.getByLabel("Comment").fill("Booked the hotel");
    await commentForm.getByRole("button", { name: "Add", exact: true }).tap();
    await expect(comments.locator(".comments-heading")).toContainText("1");
    await comments.locator(".comments-heading").tap();
    const added = comments.locator(".comment-row").first();
    await expect(added).toContainText("Booked the hotel");
    await expect(added.locator(".comment-byline")).not.toContainText("Taylor");
    const [comment] = (await api.comments.list({ path: todo.path }, options)).entries;
    expect(comment).toMatchObject({ body: "Booked the hotel", author: null });
    await added.locator(".comment-main").tap();
    await poll(() => routePath(page)).toBe(comment!.path);
    await page.locator(".comment-page h1").tap();
    const titleField = page.getByLabel("Title", { exact: true });
    await titleField.fill("Hotel booked");
    await titleField.press("Escape");
    await poll(async () => (await api.comments.get({ path: comment!.path }, options)).summary).toBe("Hotel booked");
    await undo(page);
    await poll(async () => (await api.comments.get({ path: comment!.path }, options)).summary ?? null).toBeNull();
    await expect(page.locator(".comment-page h1")).toHaveText("Booked the hotel");

    // The short sheet and More together are the row's whole menu, which search lists flat.
    const [text, heading] = (await api.file.createMany({ parentPath: parent.path, texts: ["Plain text item", "# Heading text item"], position: "end" }, options)).items;
    const folder = await api.directory.create({ parentPath: parent.path, title: "A folder", position: "end" }, options);
    const query = await api.query.create({ parentPath: parent.path, title: "A query", fields: { query: "type:todo" }, position: "end" }, options);
    await page.goto(addressUrl(parent.path));
    // A todo's menus leave its assignee commands to the Assignee field; search still lists them (CMD-02, ORI-132).
    // Delete is in command search only, since Remove deletes these rows too (ORG-04).
    const unlisted = new Map([[todo.path, ["Assign agent…", "Delete"]], [text!.path, ["Delete"]], [heading!.path, ["Delete"]], [folder.path, ["Delete"]], [query.path, ["Delete"]]]);
    for (const [path, row] of [todo, text!, heading!, folder, query].map((entry) => [entry.path, entryRow(page, entry.path)] as const)) {
      await page.locator(".row-with-actions [data-row-key]").first().focus();
      while (!await row.evaluate((element) => element.contains(document.activeElement))) await page.keyboard.press("j");
      await page.keyboard.press("Control+k");
      const whole = await page.locator(".search-panel-section", { hasText: "Actions on" }).evaluate((title) => {
        const labels: string[] = [];
        for (let next = title.nextElementSibling; next?.matches(".result"); next = next.nextElementSibling) labels.push(next.querySelector(".result-title")!.textContent!);
        return labels;
      });
      await page.keyboard.press("Escape");
      // Every type has what files and folders can do (ORI-90).
      expect(whole.map((label) => label.split(": ").at(-1)!)).toEqual(expect.arrayContaining(["Open", "Move to…", "Copy", "Cut", "Add to…", "Add comment…", "Reveal in folder", "Select", "Delete"]));
      await openRowMenu(row);
      const dialog = page.getByRole("dialog");
      const short = await dialog.locator(".sheet-tile span, .tray-rows .sheet-action-label").allTextContents();
      expect(short.length).toBeLessThanOrEqual(10);
      const rows = await dialog.locator(".tray-rows .sheet-action-label").allTextContents();
      // Edit leads, as a row for an item and as a tile for a text (ORI-246).
      const texted = path === text!.path || path === heading!.path;
      expect([texted ? short.includes("Edit text") : rows[0] === "Edit", rows.at(-1), rows.length]).toEqual([true, "Remove (Delete item)", 5]);
      await expect(dialog.locator(".tray-title > *")).toHaveCount(1);
      expect(await dialog.locator(".sheet-body").evaluate((body) => body.scrollHeight <= body.clientHeight)).toBe(true);
      await menuItem(dialog, "More").tap();
      const leaves = whole.map((label) => label.split(": ").at(-1)!);
      expect(leaves).toEqual(expect.arrayContaining(unlisted.get(path) ?? []));
      expect([...short, ...await dialog.locator(".result-title").allTextContents()].sort()).toEqual(leaves.filter((label) => !unlisted.get(path)?.includes(label)).map((label) => label === "Rename" ? "Edit" : label).sort());
      await page.keyboard.press("Escape");
    }
  });

  test.describe("on a desktop", () => {
    desktop();

    test("they are popovers beside their control, links expand to rows, and dialogs save with the keyboard", async ({ page }) => {
      const todo = await api.todo.create({ parentPath: "", title: `fields-${Date.now()}`, position: "end" }, options);
      await api.todo.update({ path: todo.path, patch: { links: ["https://example.com/pr/7", "opencode://session/ses_abc123def456"] } }, options);
      await page.goto(addressUrl(todo.path));

      const status = page.locator(".properties").getByRole("button", { name: "Ready" });
      await status.click();
      const dialog = page.getByRole("dialog", { name: "Status" });
      await expect(page.locator(".popover-layer")).toBeVisible();
      const [anchor, panel] = await Promise.all([status.boundingBox(), dialog.boundingBox()]);
      expect(Math.abs(panel!.y - (anchor!.y + anchor!.height + 6))).toBeLessThan(2);
      expect(Math.abs(panel!.x - anchor!.x)).toBeLessThan(2);
      await page.keyboard.press("Escape");
      await expect(dialog).toHaveCount(0);

      const preview = page.locator(".properties .field-preview");
      await expect(preview).toHaveText("example.com/pr/7, ses_abc123def456");
      await expect(preview.getByRole("link", { name: "example.com/pr/7" })).toHaveAttribute("href", "https://example.com/pr/7");
      await preview.hover();
      await page.locator(".properties").getByRole("button", { name: "Expand links" }).click();
      const rows = page.locator(".properties .link-row");
      await expect(rows.first().getByRole("link", { name: "example.com/pr/7" })).toHaveAttribute("href", "https://example.com/pr/7");
      await rows.nth(1).hover();
      await rows.nth(1).getByRole("button", { name: /^Remove / }).click();
      await poll(async () => (await api.todo.get({ path: todo.path }, options)).links).toEqual(["https://example.com/pr/7"]);

      await openHeaderMenu(page);
      await menuItem(page.getByRole("dialog"), /^Blocked…/).click();
      const blocked = page.getByRole("dialog", { name: "Blocked", exact: true });
      const reason = blocked.getByLabel("Reason");
      await reason.fill("Waiting");
      await reason.press("End");
      await reason.press("Enter");
      await expect(reason).toHaveValue("Waiting\n");
      expect((await api.todo.get({ path: todo.path }, options)).blocked).toBeNull();
      await reason.press("ControlOrMeta+Enter");
      await expect(blocked).toHaveCount(0);
      await poll(async () => (await api.todo.get({ path: todo.path }, options)).blocked).toEqual({ reason: "Waiting" });

      await openHeaderMenu(page);
      await tapAction(page, /^Schedule…/, /^Schedule(?!…)/);
      const schedule = page.getByRole("dialog", { name: "Schedule", exact: true });
      await schedule.getByLabel("Date", { exact: true }).fill("2099-01-02");
      await schedule.getByRole("button", { name: /^Repeat/ }).click();
      await schedule.getByRole("button", { name: "Custom", exact: true }).click();
      const repeat = schedule.getByLabel("Custom repeat");
      await repeat.fill("not a repeat");
      await repeat.press("ControlOrMeta+Enter");
      await expect(schedule.getByRole("alert")).toBeVisible();
      expect((await api.todo.get({ path: todo.path }, options)).schedule).toBeNull();
      await repeat.fill("weekly");
      await repeat.press("ControlOrMeta+Enter");
      await expect(schedule).toHaveCount(0);
      await poll(async () => (await api.todo.get({ path: todo.path }, options)).schedule).toEqual({ from: "2099-01-02", by: "2099-01-02", repeat: "weekly" });
    });

    test("a todo's menu has Message assignee… for its agent and Start agent… as a plugin command, while search and keys keep the rest", async ({ page }) => {
      const dir = await newFolder("agent-menu");
      const unassigned = await api.todo.create({ parentPath: dir.path, title: "Needs an agent", position: "end" }, options);
      const assigned = await api.todo.create({ parentPath: dir.path, title: "Has an agent", position: "end" }, options);
      await api.todo.assign({ path: assigned.path, assignee: "opencode://session/ses_aaaaaaaaaaaa" }, options);
      await page.addInitScript(() => {
        Object.defineProperty(navigator, "clipboard", { value: { writeText: async (text: string) => { (window as unknown as { copied: string }).copied = text; } } });
      });
      const titled = (value: unknown): void => {
        if (Array.isArray(value)) return value.forEach(titled);
        if (value === null || typeof value !== "object") return;
        const entry = value as { path?: string; assignee?: { title?: string | null } | null };
        if (entry.path === assigned.path && entry.assignee) entry.assignee.title = "Demo session";
        Object.values(value).forEach(titled);
      };
      await page.route(/\/api\/(list|live|get|search)$/, async (route) => {
        const response = await route.fetch();
        const body = await response.json();
        titled(body);
        await route.fulfill({ response, json: body });
      });
      const sent: unknown[] = [];
      const started: unknown[] = [];
      await page.route("**/api/link/send", async (route) => {
        sent.push(route.request().postDataJSON());
        await route.fulfill({ json: { ok: true } });
      });
      await page.route("**/api/plugins/command/options", (route) => route.fulfill({ json: { options: [{ value: "test", label: "test" }] } }));
      await page.route("**/api/plugins/command/run", async (route) => {
        started.push(route.request().postDataJSON());
        await route.fulfill({ json: { name: "Start agent…", effects: [{ kind: "toast", message: "Started an agent", tone: "good" }], data: {}, external: "" } });
      });
      const pluginsLoaded = page.waitForResponse(/\/api\/plugins\/commands$/);
      await page.goto(addressUrl(dir.path));
      await pluginsLoaded;
      const agentItems = /^(Agent|Message assignee…|Start agent…|Assign…|Assign agent…|Link details…|Copy agent title|Clear assignee)/;

      await openRowMenu(entryRow(page, assigned.path));
      let menu = page.getByRole("dialog");
      await expect(menu.getByRole("menuitem", { name: agentItems })).toHaveCount(2);
      await expect(menuItem(menu, /^Message assignee…/)).not.toContainText("Demo session");
      await expect(menu.getByRole("menuitem").evaluateAll((items) => items.map((item) => item.getAttribute("data-label")))).resolves.toEqual(["Message assignee…", "Schedule", "Blocked…", "Open", "Rename", "Move to…", "Add to…", "Copy", "Select", "Start agent…", "Open in terminal", "More", "Remove (Delete item)"]);
      await expect(menu.locator(".sheet-title")).toHaveCount(0);
      await menuItem(menu, /^Schedule(?!…)/).hover();
      await expect(menu.locator(".menu-flyout")).toBeVisible();
      await expect(menu.locator(".menu-flyout [role=menuitem]").evaluateAll((items) => items.map((item) => item.getAttribute("data-label")))).resolves.toEqual(["Today", "Tomorrow", "Later", "This weekend", "Next week", "Schedule…", "Reminder…", "Block time…", "Link event…"]);
      await page.keyboard.press("Escape");

      await openRowMenu(entryRow(page, unassigned.path));
      menu = page.getByRole("dialog");
      await expect(menu.getByRole("menuitem", { name: agentItems })).toHaveCount(1);
      await menuItem(menu, /^Start agent…/).click();
      const form = page.getByRole("dialog", { name: "Start agent" });
      await expect(form.getByLabel("Server")).toHaveValue("test");
      await form.getByLabel(/^Prompt/).fill("Look into it");
      await form.getByRole("button", { name: "Start agent", exact: true }).click();
      await expect(form).toHaveCount(0);
      await poll(() => started).toEqual([{ id: "opencode.start-agent", paths: [unassigned.path], input: { server: "test", agent: "", prompt: "Look into it" } }]);

      const assignedRow = entryRow(page, assigned.path);
      await page.locator(".row-with-actions [data-row-key]").first().focus();
      while (!await assignedRow.evaluate((element) => element.contains(document.activeElement))) await page.keyboard.press("j");
      await page.keyboard.press("Control+k");
      await page.getByPlaceholder("Search items and commands").fill("agent");
      const results = page.locator(".result-title");
      await expect(results.filter({ hasText: /^Assign agent…$/ })).toHaveCount(1);
      await page.getByPlaceholder("Search items and commands").fill("clear assignee");
      await expect(results.filter({ hasText: /^Clear assignee$/ })).toHaveCount(1);
      await page.keyboard.press("Escape");
      await expect(assignedRow.locator("[data-row-key]").first()).toBeFocused();
      await page.keyboard.press("y");
      await page.keyboard.press("a");
      await poll(() => page.evaluate(() => (window as unknown as { copied?: string }).copied)).toBe("Demo session");
      await page.keyboard.press("a");
      await page.keyboard.press("m");
      const message = page.getByRole("dialog", { name: "Message assignee" });
      await message.getByLabel("Message").fill("Carry on");
      await message.getByRole("button", { name: "Send", exact: true }).click();
      await poll(() => sent).toEqual([{ uri: "opencode://session/ses_aaaaaaaaaaaa", text: "Carry on" }]);
    });

    test("an agent's robot and Assignee field run its main action on click and list every action on right-click, main action first", async ({ page }) => {
      const dir = await newFolder("agent-actions");
      const agentTodo = await api.todo.create({ parentPath: dir.path, title: "An agent has it", position: "end" }, options);
      const sessionUri = "opencode://session/ses_aaaa";
      await api.todo.assign({ path: agentTodo.path, assignee: sessionUri }, options);
      await page.route("**/api/config", async (route) => {
        const response = await route.fetch();
        await route.fulfill({ response, json: { ...await response.json(), opencodeServers: ["test"] } });
      });
      await page.addInitScript(() => {
        Object.defineProperty(navigator, "clipboard", { value: { writeText: async (text: string) => { (window as unknown as { copied: string }).copied = text; } } });
        window.open = (url) => { (window as unknown as { opened: string[] }).opened = [...(window as unknown as { opened?: string[] }).opened ?? [], String(url)]; return null; };
      });
      const assignee = {
        uri: sessionUri,
        target: null,
        title: "Agent session",
        details: fakeSessionDetails(sessionUri, "Agent session", { state: "idle", activity: "Idle", serverId: "test", serverUrl: "https://test.example.com", open: "https://test.example.com/s/ses_aaaa" }),
      };
      const withAssignee = (value: unknown): void => {
        if (Array.isArray(value)) return value.forEach(withAssignee);
        if (!value || typeof value !== "object") return;
        const record = value as Record<string, unknown>;
        if (record.path === agentTodo.path && "assignee" in record) record.assignee = assignee;
        Object.values(record).forEach(withAssignee);
      };
      for (const route of ["**/api/list", "**/api/live", "**/api/get", "**/api/directory/list"]) {
        await page.route(route, async (request) => {
          const response = await request.fetch();
          const body = await response.json() as unknown;
          withAssignee(body);
          await request.fulfill({ response, json: body });
        });
      }
      const pluginsLoaded = page.waitForResponse(/\/api\/plugins\/commands$/);
      await page.goto(addressUrl(dir.path));
      await pluginsLoaded;

      const row = entryRow(page, agentTodo.path);
      await row.hover();
      const robot = row.getByRole("link", { name: "Open agent Agent session" });
      await robot.click({ button: "right" });
      const menu = page.getByRole("dialog", { name: "Agent" });
      await expect(menu.locator(".sheet-action")).toHaveText(["Open link", "Message assignee…", "Link details…", "Copy link"]);
      await expect(page.getByRole("dialog")).toHaveCount(1);
      await menuItem(menu, "Copy link").click();
      await poll(() => page.evaluate(() => (window as unknown as { copied?: string }).copied)).toBe(sessionUri);

      await row.hover();
      await robot.click();
      await poll(() => page.evaluate(() => (window as unknown as { opened?: string[] }).opened)).toEqual(["https://test.example.com/s/ses_aaaa"]);

      const pluginsReloaded = page.waitForResponse(/\/api\/plugins\/commands$/);
      await page.goto(addressUrl(agentTodo.path));
      await pluginsReloaded;
      await expect(page.locator(".assignee-pill")).toBeVisible();
      const fieldMenu = page.getByRole("dialog", { name: "Assignee" });
      await page.locator(".assignee-pill").click({ button: "right" });
      await expect(fieldMenu.locator(".sheet-action")).toHaveText(["Open link", "Message assignee…", "Link details…", "Copy link", "Assign agent…", "Clear assignee", "Start agent…", "Open in terminal"]);;
      await expect(page.locator(".assignee-pill")).toHaveAttribute("href", sessionUri);
      await page.keyboard.press("Escape");
      await page.locator(".assignee-pill").click();
      await poll(() => page.evaluate(() => (window as unknown as { opened?: string[] }).opened)).toEqual(["https://test.example.com/s/ses_aaaa"]);
    });
  });
});

test.describe("dragging", () => {
  test.describe("with a mouse", () => {
    desktop();

    test("reorders, nests, carries a folded section, moves a selected run, and Alt links", async ({ page }) => {
      const dir = await newFolder("mouse-drag");
      const inbox = await api.directory.create({ parentPath: dir.path, title: "inbox", position: "end" }, options);
      await api.file.createMany({ parentPath: dir.path, texts: ["One", "Two", "Three", "## Alpha section", "Alpha child", "# Rest", "Four", "Tail"], position: "end" }, options);
      await page.goto(addressUrl(dir.path));
      await fold(page, "Alpha section", "Alpha child");

      await dragOver(page, row(page, "One"), row(page, "Three"), 0.9);
      await page.mouse.up();
      await poll(() => texts(dir.path)).toEqual(["inbox", "Two", "Three", "One", "## Alpha section", "Alpha child", "# Rest", "Four", "Tail"]);

      await dragOver(page, row(page, "Four"), rowWithText(page, "inbox"), 0.65, 60);
      await expect(page.locator(".drop-into")).toHaveText(/inbox/);
      await page.mouse.up();
      await poll(() => texts(inbox.path)).toEqual(["Four"]);

      await dragOver(page, row(page, "Alpha section"), row(page, "Tail"), 0.9);
      await page.mouse.up();
      await poll(() => texts(dir.path)).toEqual(["inbox", "Two", "Three", "One", "# Rest", "Tail", "## Alpha section", "Alpha child"]);
      await expect(row(page, "Alpha child")).toHaveCount(0);

      await afterDrop(page);
      await selectRow(rowWithText(page, "Two"));
      await rowWithText(page, "Three").locator(".row-with-actions-main").click({ modifiers: ["Shift"] });
      await dragOver(page, row(page, "Three"), row(page, "One"), 0.9);
      await page.mouse.up();
      await poll(() => texts(dir.path)).toEqual(["inbox", "One", "Two", "Three", "# Rest", "Tail", "## Alpha section", "Alpha child"]);
      await page.keyboard.press("Escape");

      const project = await api.directory.create({ parentPath: "", title: `link-project-${Date.now()}`, position: "end" }, options);
      const linked = await api.todo.create({ parentPath: project.path, title: "Linked todo", position: "end" }, options);
      const hub = await newFolder("link-hub", ["## Now", "## Later"]);
      await api.symlink.create({ parentPath: hub.path, targetPath: project.path, name: "project", position: "end" }, options);
      await page.goto(addressUrl(hub.path));
      await page.getByRole("button", { name: "Expand project" }).click();
      await expect(rowWithText(page, "Linked todo")).toBeVisible();
      await page.keyboard.down("Alt");
      await dragOver(page, rowWithText(page, "Linked todo"), rowWithText(page, "Now"), 0.95);
      await expect(page.locator(".drag-ghost.drag-linking")).toBeVisible();
      await page.mouse.up();
      await page.keyboard.up("Alt");
      await poll(async () => (await api.list({ path: hub.path }, options)).entries[1]?.entryKind).toBe("symlink");
      expect((await api.list({ path: hub.path }, options)).entries[1]?.targetPath).toBe(linked.path);
      expect(await paths(project.path)).toEqual([linked.path]);
    });

    test("Indent nests a row under the folder above and opens it, and Outdent steps it back out", async ({ page }) => {
      const dir = await newFolder("indent");
      const inbox = await api.directory.create({ parentPath: dir.path, title: "inbox", position: "end" }, options);
      await api.file.createMany({ parentPath: dir.path, texts: ["One", "Two"], position: "end" }, options);
      await page.goto(addressUrl(dir.path));

      await openRowMenu(row(page, "One"));
      await tapAction(page, "Indent into inbox", "Arrange");
      await poll(() => texts(inbox.path)).toEqual(["One"]);
      await poll(() => texts(dir.path)).toEqual(["inbox", "Two"]);
      await expect(row(page, "One")).toBeVisible();

      await openRowMenu(row(page, "One"));
      await tapAction(page, "Outdent", "Arrange");
      await poll(() => texts(dir.path)).toEqual(["inbox", "One", "Two"]);
    });
  });

  test("with a finger, a long press picks a row up and drops it into a folder or between todos", async ({ page }) => {
    const dir = await newFolder("touch-drag", ["Keep", "Move me"]);
    const inbox = await api.directory.create({ parentPath: dir.path, title: "inbox", position: "end" }, options);
    await page.goto(addressUrl(dir.path));
    const moving = row(page, "Move me");
    const height = (await moving.boundingBox())?.height ?? 40;
    await touchHold(page, moving, [{ dx: 0, dy: height * 1.2 }, { dx: 50, dy: 0 }]);
    await poll(() => texts(inbox.path)).toEqual(["Move me"]);
    await poll(() => texts(dir.path)).toEqual(["Keep", "inbox"]);

    const todos = await newFolder("touch-gap", ["Touch text"]);
    const firstTouch = await api.todo.create({ parentPath: todos.path, title: "First touch todo", position: "end" }, options);
    await api.todo.create({ parentPath: todos.path, title: "Second touch todo", position: "end" }, options);
    await page.goto(addressUrl(todos.path));
    const source = await row(page, "Touch text").boundingBox();
    const target = await row(page, "Second touch todo").boundingBox();
    await touchHold(page, row(page, "Touch text"), [{ dx: 60, dy: target!.y + 2 - (source!.y + source!.height / 2) }]);
    await poll(() => texts(todos.path)).toEqual(["First touch todo", "Touch text", "Second touch todo"]);

    await touchHold(page, row(page, "First touch todo"));
    const sheet = page.getByRole("dialog", { name: "First touch todo" });
    await expect(sheet).toBeVisible();
    await sheet.getByRole("button", { name: "Tomorrow" }).tap();
    await poll(async () => (await api.todo.get({ path: firstTouch.path }, options)).schedule).not.toBeNull();
  });
});

test.describe("selection", () => {
  desktop();

  test("shift-clicks, Escape and the handle select runs, Cmd-click opens a new tab, and the toolbar acts in one undo step", async ({ page, context }) => {
    const dir = await newFolder("selection", ["First", "Middle", "Last", "After"]);
    const [, , last] = await paths(dir.path);
    const todos = await newFolder("selection-todos");
    const created: Array<Awaited<ReturnType<typeof api.todo.create>>> = [];
    for (const title of ["Selected one", "Selected two", "Opened three"]) created.push(await api.todo.create({ parentPath: todos.path, title, position: "end" }, options));
    const [one, two, three] = created as [typeof created[0], typeof created[0], typeof created[0]];
    const label = (text: string) => page.locator(".row-with-actions").filter({ has: page.getByText(text, { exact: true }) });
    const bar = page.getByRole("toolbar", { name: "Selection actions" });
    await page.goto(addressUrl(dir.path));

    await label("Middle").locator(".text-item-text").click({ modifiers: ["Shift"] });
    await expect(page.locator(".row-with-actions.selected")).toHaveCount(1);
    await label("After").locator(".text-item-text").click({ modifiers: ["Shift"] });
    await expect(page.locator(".row-with-actions.selected")).toHaveCount(3);
    await expect(label("First")).not.toHaveClass(/selected/);
    await page.keyboard.press("Escape");
    await expect(bar).toHaveCount(0);

    await label("First").locator(".text-item-text").click();
    await expect(editor(page)).toBeFocused();
    await editor(page).press("Escape");
    await expect(editor(page)).toHaveCount(0);
    await expect(bar).toContainText("1 selected");
    await expect(label("First")).toHaveClass(/selected/);
    await page.keyboard.press("Shift+ArrowDown");
    await expect(bar).toContainText("2 selected");
    await page.keyboard.press("ControlOrMeta+a");
    await expect(bar).toContainText("4 selected");
    await page.keyboard.press("Escape");
    await label("First").locator(".text-item-text").click();
    await editor(page).press("Escape");
    await label("Last").locator(".text-item-text").click({ modifiers: ["Shift"] });
    await expect(bar).toContainText("3 selected");
    await bar.getByRole("button", { name: "Done", exact: true }).click();
    await label("After").locator(".text-item-text").click({ modifiers: ["Shift"] });
    await expect(bar).toContainText("1 selected");
    await expect(label("First")).not.toHaveClass(/selected/);
    await page.keyboard.press("Escape");

    await label("Middle").hover();
    await label("Middle").getByRole("button", { name: "Actions for Middle" }).click();
    await expect(label("Middle")).toHaveClass(/selected/);
    await expect(menuItem(page.getByRole("dialog"), "Edit text")).toBeVisible();
    await page.keyboard.press("Escape");
    await label("Last").locator(".text-item-text").click({ modifiers: ["Shift"] });
    await expect(bar).toContainText("2 selected");
    await bar.getByRole("button", { name: "Copy", exact: true }).click();
    await expect(bar).toHaveCount(0);
    await openRowMenu(entryRow(page, last!));
    await tapAction(page, "Paste below", "Paste");
    await poll(() => texts(dir.path)).toEqual(["First", "Middle", "Last", "Middle", "Last", "After"]);

    await page.goto(addressUrl(todos.path));
    const opened = context.waitForEvent("page");
    await entryRow(page, three.path).locator(".row-with-actions-main").click({ modifiers: ["ControlOrMeta"] });
    await expect.poll(async () => routePathOf((await opened).url())).toBe(three.path);
    await expect(page).toHaveURL(new RegExp(`${todos.path}$`));
    await expect(bar).toHaveCount(0);
    await entryRow(page, one.path).locator(".todo-title > span").click();
    await entryRow(page, one.path).locator("input.rename-field").press("Escape");
    await expect(bar).toContainText("1 selected");
    await expect(entryRow(page, one.path)).toHaveClass(/selected/);
    await page.keyboard.press("Escape");
    await expect(bar).toHaveCount(0);
    await selectRow(entryRow(page, one.path));
    await entryRow(page, two.path).locator(".row-with-actions-main").click({ modifiers: ["Shift"] });
    await expect(bar).toContainText("2 selected");
    await bar.getByRole("button", { name: "Schedule" }).click();
    await tapAction(page, "Today");
    const today = todayLocalDate();
    const scheduleOf = async (path: string) => (await api.todo.get({ path }, options)).schedule;
    await poll(() => scheduleOf(one.path)).toMatchObject({ from: today, by: today });
    await poll(() => scheduleOf(two.path)).toMatchObject({ from: today, by: today });
    expect(await scheduleOf(three.path)).toBeNull();
    await undo(page);
    await poll(() => scheduleOf(one.path)).toBeNull();
    await poll(() => scheduleOf(two.path)).toBeNull();
    await redo(page);
    await poll(() => scheduleOf(two.path)).toMatchObject({ from: today, by: today });
    expect(await scheduleOf(three.path)).toBeNull();
  });

  test("in a query a shift-click range spans own entries and results, and the run reorders in the query's order", async ({ page }) => {
    const source = await newFolder("selection-source");
    const result = await api.todo.create({ parentPath: source.path, title: "Middle result", status: "ready", position: "end" }, options);
    const query = await api.query.create({ parentPath: "", title: `selection-view-${Date.now()}`, fields: { query: `type:todo directory:${source.path}` }, position: "end" }, options);
    const own: Array<typeof result> = [];
    for (const title of ["Own top", "Own first", "Own second", "Own last"]) own.push(await api.todo.create({ parentPath: query.path, title, position: "end" }, options));
    await api.reorder({ hostKind: "query", hostPath: query.path, path: result.path, relativeTo: own[2]!.path, position: "below" }, options);
    const shown = () => page.locator(".row-with-actions").evaluateAll((rows) => rows.map((element) => element.getAttribute("data-entry-path")));
    const bar = page.getByRole("toolbar", { name: "Selection actions" });
    await page.goto(addressUrl(query.path));
    await poll(shown).toEqual([own[0]!.path, own[1]!.path, own[2]!.path, result.path, own[3]!.path]);

    await entryRow(page, own[1]!.path).locator(".todo-title > span").click();
    await page.keyboard.press("Escape");
    await entryRow(page, own[3]!.path).locator(".row-with-actions-main").click({ modifiers: ["Shift"] });
    await expect(bar).toContainText("4 selected");
    await expect(entryRow(page, result.path)).toHaveClass(/selected/);
    await expect(page.locator(".row-with-actions.selected")).toHaveCount(4);
    await expect(bar.getByRole("button", { name: "Remove", exact: true })).toBeDisabled();

    await bar.getByRole("button", { name: "More" }).click();
    await tapAction(page, "Move up", "Arrange");
    await poll(shown).toEqual([own[1]!.path, own[2]!.path, result.path, own[3]!.path, own[0]!.path]);
    await expect(page.locator(".row-with-actions.selected")).toHaveCount(4);

    await dragOver(page, entryRow(page, own[2]!.path), entryRow(page, own[0]!.path), 0.9);
    await expect(page.locator(".drag-ghost")).toHaveAttribute("data-count", "4 items");
    await page.mouse.up();
    await poll(shown).toEqual([own[0]!.path, own[1]!.path, own[2]!.path, result.path, own[3]!.path]);
  });
});

test("a query shows its own entries with its results, keeps a manual order, and writes a group's value when dragging onto it", async ({ page }) => {
  const stamp = Date.now();
  const source = await newFolder("query-source");
  const alpha = await api.todo.create({ parentPath: source.path, title: "Alpha result", status: "ready", position: "end" }, options);
  const bravo = await api.todo.create({ parentPath: source.path, title: "Bravo result", status: "ready", position: "end" }, options);
  const charlie = await api.todo.create({ parentPath: source.path, title: "Charlie result", status: "backlog", position: "end" }, options);
  const query = await api.query.create({ parentPath: "", title: `view-${stamp}`, fields: { query: `type:todo directory:${source.path}` }, position: "end" }, options);
  const note = (await api.file.createMany({ parentPath: query.path, texts: ["Own note"], position: "end" }, options)).items[0]!;
  const physical = await paths(source.path);
  const resultOrder = async (path = query.path) => {
    const order = (await api.query.get({ path }, options)).query.frontmatter.order;
    return Array.isArray(order) ? order : [];
  };
  const shown = () => page.locator(".row-with-actions").evaluateAll((rows) => rows.map((element) => element.getAttribute("data-entry-path")));
  await page.goto(addressUrl(query.path));

  await poll(shown).toEqual([alpha.path, bravo.path, charlie.path, note.path]);
  await expect(page.getByText("Results", { exact: true })).toHaveCount(0);
  await expect(page.getByText("Contents", { exact: true })).toHaveCount(0);
  await expect(page.locator(".entry-list .chip.query-result")).toHaveCount(0);

  let releaseReorder = () => {};
  const reorderHeld = new Promise<void>((resolve) => { releaseReorder = resolve; });
  await page.route("**/api/reorder", async (route) => {
    await reorderHeld;
    await route.fallback();
  });
  await dragOver(page, rowWithText(page, "Charlie result"), rowWithText(page, "Alpha result"), 0.1);
  await page.mouse.up();
  await poll(shown, { timeout: 1000, whileRequestHeld: true }).toEqual([charlie.path, alpha.path, bravo.path, note.path]);
  releaseReorder();
  await poll(resultOrder).toEqual([`/${charlie.path}`, `/${alpha.path}`, `/${bravo.path}`, note.name]);
  await page.unroute("**/api/reorder");
  expect(await paths(source.path)).toEqual(physical);

  await dragOver(page, rowWithText(page, "Bravo result"), rowWithText(page, "Alpha result"), 0.1);
  await page.mouse.up();
  await afterDrop(page);
  await poll(resultOrder).toEqual([`/${charlie.path}`, `/${bravo.path}`, `/${alpha.path}`, note.name]);
  await openRowMenu(rowWithText(page, "Bravo result"));
  await tapAction(page, "Insert below", "Insert");
  await editor(page).press("Backspace");
  await editor(page).fill("Inserted after bravo");
  await editor(page).press("Escape");
  await expect(rowWithText(page, "Inserted after bravo")).toBeVisible();
  await poll(async () => (await resultOrder()).length).toBe(5);
  expect(await resultOrder()).toEqual([`/${charlie.path}`, `/${bravo.path}`, expect.stringMatching(/\.md$/), `/${alpha.path}`, note.name]);
  expect(await paths(source.path)).toEqual(physical);

  await openRowMenu(rowWithText(page, "Alpha result"));
  const sheet = page.getByRole("dialog", { name: "Alpha result" });
  await sheet.getByRole("button", { name: "More", exact: true }).tap();
  await expect(sheet.getByRole("button", { name: "Delete", exact: true })).toBeVisible();
  await expect(sheet.getByRole("button", { name: "Cut", exact: true })).toBeVisible();
  await expect(sheet.getByRole("button", { name: /^Remove/ })).toHaveCount(0);
  await page.keyboard.press("Escape");
  await expect(sheet).toHaveCount(0);

  const placed = await resultOrder();
  await openHeaderMenu(page);
  await tapAction(page, "Remove query");
  await poll(shown).toEqual([expect.stringMatching(/inserted-after-bravo\.md$/), note.path]);
  await openHeaderMenu(page);
  await Promise.all([
    page.waitForResponse((response) => new URL(response.url()).pathname === "/api/history/undo" && response.ok()),
    tapAction(page, /^Undo /),
  ]);
  await poll(resultOrder).toEqual(placed);

  const title = query.title ?? query.name;
  await openHeaderMenu(page);
  await tapAction(page, "Clear manual order");
  await poll(async () => (await resultOrder()).filter((key) => key.startsWith("/"))).toEqual([]);

  // Remove takes away the fact the query selects a match by, here its status, as one undo step (ORG-04).
  const backlogView = await api.query.create({ parentPath: "", title: `backlog-${stamp}`, fields: { query: `type:todo status:backlog directory:${source.path}` }, position: "end" }, options);
  await page.goto(addressUrl(backlogView.path));
  await openRowMenu(rowWithText(page, "Charlie result"));
  await tapAction(page, "Remove (Set ready)");
  await poll(async () => (await api.get({ path: charlie.path }, options)).frontmatter.status).toBe("ready");
  await expect(rowWithText(page, "Charlie result")).toHaveCount(0);
  await expect(page.getByText("Set Charlie result to Ready").first()).toBeVisible();
  await undo(page);
  await poll(async () => (await api.get({ path: charlie.path }, options)).frontmatter.status).toBe("backlog");

  const grouped = await api.query.create({ parentPath: "", title: `grouped-${stamp}`, fields: { query: `type:todo directory:${source.path}`, group: "status" }, position: "end" }, options);
  await page.goto(addressUrl(grouped.path));
  await dragOver(page, rowWithText(page, "Bravo result"), rowWithText(page, "Charlie result"), 0.5);
  await expect(page.locator(".drop-indicator")).toBeVisible();
  await page.mouse.up();
  await poll(async () => (await api.get({ path: bravo.path }, options)).frontmatter.status).toBe("backlog");
  await dragOver(page, rowWithText(page, "Charlie result"), rowWithText(page, "Bravo result"), 0.1);
  await expect(page.locator(".drop-indicator")).toBeVisible();
  await page.mouse.up();
  await poll(async () => {
    const order = await resultOrder(grouped.path);
    return order.indexOf(`/${charlie.path}`) < order.indexOf(`/${bravo.path}`);
  }).toBe(true);
  const backlog = page.locator(".group-label", { hasText: "Backlog" });
  await dragOver(page, rowWithText(page, "Bravo result"), backlog, 0.1);
  await expect(page.locator(".drop-indicator")).toBeVisible();
  await page.mouse.up();
  await poll(async () => (await api.get({ path: bravo.path }, options)).frontmatter.status).toBe("ready");
  await afterDrop(page);
  await dragOver(page, rowWithText(page, "Alpha result"), backlog, 0.9);
  await expect(page.locator(".drop-indicator")).toBeVisible();
  await page.mouse.up();
  await poll(async () => (await api.get({ path: alpha.path }, options)).frontmatter.status).toBe("backlog");
  await poll(async () => {
    const order = await resultOrder(grouped.path);
    return order.indexOf(`/${alpha.path}`) < order.indexOf(`/${charlie.path}`);
  }).toBe(true);

  const trip = await api.todo.create({ parentPath: "", title: `Trip ${stamp}`, status: "ready", position: "end" }, options);
  const leg = await api.todo.create({ parentPath: trip.path, title: "Book flights", status: "ready", position: "end" }, options);
  const undoInMore = async () => {
    await openHeaderMenu(page);
    await Promise.all([
      page.waitForResponse((response) => new URL(response.url()).pathname === "/api/history/undo" && response.ok()),
      tapAction(page, /^Undo /),
    ]);
  };
  await page.goto(addressUrl(trip.path));
  await expect(rowWithText(page, "Book flights")).toBeVisible();
  await expect(rowWithText(page, "Alpha result")).toHaveCount(0);
  await openHeaderMenu(page);
  await tapAction(page, "Add query…");
  await page.getByRole("textbox").fill(`type:todo directory:${source.path}`);
  await page.getByRole("button", { name: "Save" }).tap();
  await poll(shown).toEqual([alpha.path, bravo.path, charlie.path, leg.path]);

  await page.getByRole("button", { name: "New item" }).tap();
  await page.keyboard.type("Pack bags");
  await page.keyboard.press("Escape");
  await expect(rowWithText(page, "Pack bags")).toBeVisible();
  const packed = (await api.list({ path: trip.path }, options)).entries.find((entry) => entry.title === "Pack bags");
  expect(packed?.type).toBe("todo");
  expect(packed?.frontmatter.schedule).toBeUndefined();

  await undoInMore();
  await poll(shown).toEqual([alpha.path, bravo.path, charlie.path, leg.path]);

  await openHeaderMenu(page);
  await tapAction(page, "Remove query");
  await poll(shown).toEqual([leg.path]);
  await undoInMore();
  await poll(shown).toEqual([alpha.path, bravo.path, charlie.path, leg.path]);

  const loose = await newFolder("loose");
  const { workspaceRoot } = await api.config.get({}, options);
  for (const name of ["b", "a", "c"]) await writeFile(join(workspaceRoot, loose.path, `${name}.md`), `Note ${name}\n`);
  const looseOrder = [`${loose.path}/a.md`, `${loose.path}/b.md`, `${loose.path}/c.md`];
  await page.goto(addressUrl(loose.path));
  await poll(shown).toEqual(looseOrder);
  await openHeaderMenu(page);
  await tapAction(page, "Add sort");
  await page.getByRole("textbox").fill("-name");
  await page.getByRole("button", { name: "Save" }).tap();
  await poll(shown).toEqual([...looseOrder].reverse());
  expect((await api.get({ path: loose.path }, options)).frontmatter).toEqual({ sort: "-name" });
  await undoInMore();
  await poll(shown).toEqual(looseOrder);
});

test.describe("dropping into a row on a query page", () => {
  desktop();

  test("an own entry moves into a result todo, a result links into an own folder and keeps its place, and Undo reverses each", async ({ page }) => {
    const source = await newFolder("drop-source");
    const tidy = await api.todo.create({ parentPath: source.path, title: "Tidy result", position: "end" }, options);
    const plants = await api.todo.create({ parentPath: source.path, title: "Plants result", position: "end" }, options);
    const query = await api.query.create({ parentPath: "", title: `drop-view-${Date.now()}`, fields: { query: `type:todo directory:${source.path}` }, position: "end" }, options);
    const note = (await api.file.createMany({ parentPath: query.path, texts: ["Own note"], position: "end" }, options)).items[0]!;
    const inbox = await api.directory.create({ parentPath: query.path, title: "Own inbox", position: "end" }, options);
    const resultOrder = async () => {
      const order = (await api.query.get({ path: query.path }, options)).query.frontmatter.order;
      return Array.isArray(order) ? order : [];
    };
    const listed = async (path: string) => (await api.list({ path }, options)).entries.map((entry) => [entry.path, entry.entryKind, entry.targetPath]);
    const shown = () => page.locator(".row-with-actions").evaluateAll((rows) => rows.map((element) => element.getAttribute("data-entry-path")));
    await page.goto(addressUrl(query.path));
    await poll(async () => (await shown()).length).toBe(4);
    const initial = await shown();
    expect([...initial].sort()).toEqual([tidy.path, plants.path, note.path, inbox.path].sort());

    await dragOver(page, rowWithText(page, "Own note"), entryRow(page, tidy.path), 0.65, 60);
    await expect(page.locator(".drop-into")).toHaveText(/Tidy result/);
    await expect(page.locator(".drag-ghost.drag-linking")).toHaveCount(0);
    await page.mouse.up();
    await poll(() => texts(tidy.path)).toEqual(["Own note"]);
    expect(await paths(query.path)).not.toContain(note.path);
    await afterDrop(page);
    await undo(page);
    await poll(() => paths(tidy.path)).toEqual([]);
    expect(await paths(query.path)).toContain(note.path);

    await poll(shown).toEqual(initial);
    const orderBefore = await resultOrder();
    await dragOver(page, entryRow(page, plants.path), rowWithText(page, "Own inbox"), 0.65, 60);
    await expect(page.locator(".drop-into")).toHaveText(/Own inbox/);
    await expect(page.locator(".drag-ghost.drag-linking")).toHaveAttribute("data-link-label", "Link into Own inbox");
    await page.mouse.up();
    await poll(() => listed(inbox.path)).toEqual([[`${inbox.path}/${plants.name}`, "symlink", plants.path]]);
    expect(await paths(source.path)).toEqual([tidy.path, plants.path]);
    expect(await resultOrder()).toEqual(orderBefore);
    await poll(async () => (await shown()).filter((path) => !path?.startsWith(`${inbox.path}/`))).toEqual(initial);
    await expect(entryRow(page, `${inbox.path}/${plants.name}`)).toBeVisible();

    await afterDrop(page);
    await dragOver(page, entryRow(page, plants.path), rowWithText(page, "Own inbox"), 0.65, 60);
    await expect(page.locator(".drop-into")).toHaveCount(0);
    const home = await entryRow(page, plants.path).boundingBox();
    await page.mouse.move(home!.x + 120, home!.y + home!.height / 2, { steps: 8 });
    await page.mouse.up();
    await afterDrop(page);
    expect(await listed(inbox.path)).toHaveLength(1);

    await undo(page);
    await poll(() => listed(inbox.path)).toEqual([]);
    expect(await paths(source.path)).toEqual([tidy.path, plants.path]);
    expect(await resultOrder()).toEqual(orderBefore);

    const yesterday = new Date(Date.now() - 86_400_000).toLocaleDateString("en-CA");
    await api.todo.update({ path: plants.path, patch: { schedule: { from: yesterday, by: yesterday } } }, options);
    const due = await api.query.create({ parentPath: "", title: `due-view-${Date.now()}`, fields: { query: `type:todo directory:${source.path} due<=today` }, position: "end" }, options);
    const box = await api.directory.create({ parentPath: due.path, title: "Own box", position: "end" }, options);
    await page.goto(addressUrl(due.path));
    await expect(entryRow(page, plants.path)).toBeVisible();
    await dragOver(page, entryRow(page, plants.path), rowWithText(page, "Own box"), 0.65, 60);
    await expect(page.locator(".drop-into")).toHaveText(/Own box/);
    await page.mouse.up();
    await poll(() => listed(box.path)).toEqual([[`${box.path}/${plants.name}`, "symlink", plants.path]]);
    await expect(page.locator('.visually-hidden[role="status"]')).toHaveText(`Linked Plants result in Own box · Later in ${due.name}`);
    expect(await paths(source.path)).toEqual([tidy.path, plants.path]);
    expect((await api.todo.get({ path: plants.path }, options)).schedule?.by).not.toBe(yesterday);
  });
});

test.describe("navigation", () => {
  test("a nested path with an awkward name reloads as a real path, and an old ?path= link redirects to it", async ({ page }) => {
    const folder = await newFolder("route");
    const file = await api.file.create({ parentPath: folder.path, name: "100% #1 a+b? é.md", body: "Hello from an awkward name.\n", position: "end" }, options);
    const url = addressUrl(file.path);
    expect(url).toBe(`/${folder.path}/100%25%20%231%20a%2Bb%3F%20%C3%A9.md`);

    await page.goto(url);
    await expect(page.locator(".md-view")).toContainText("Hello from an awkward name");
    await page.reload();
    await expect(page.locator(".md-view")).toContainText("Hello from an awkward name");
    expect(new URL(page.url()).pathname).toBe(url);

    await page.goto(`/?path=${encodeURIComponent(file.path)}`);
    await expect(page.locator(".md-view")).toContainText("Hello from an awkward name");
    await poll(() => new URL(page.url()).pathname).toBe(url);
    expect(new URL(page.url()).search).toBe("");
  });

  test("on a phone Back and Forward restore routes, sections, aliases, and guard unsaved files", async ({ page }) => {
    const dir = await newFolder("nav", ["# A section", "Inside the section"]);
    const heading = (await api.list({ path: dir.path }, options)).entries[0]!;
    const target = await newFolder("alias-target");
    await api.symlink.create({ parentPath: dir.path, targetPath: target.path, name: "shortcut", position: "end" }, options);
    const first = await api.file.create({ parentPath: dir.path, name: "first.md", body: "original\n", position: "end" }, options);
    const second = await api.file.create({ parentPath: dir.path, name: "second.md", body: "original\n", position: "end" }, options);
    await page.goto(addressUrl(dir.path));

    await openRowMenu(rowWithText(page, "A section"));
    await page.getByRole("dialog", { name: "A section" }).getByRole("button", { name: "Zoom into section" }).tap();
    await poll(() => pathParam(page, "section")).toBe(heading.path);
    await openHeaderMenu(page);
    await expect(page.getByRole("dialog", { name: "A section" }).getByRole("button", { name: "Add to section" })).toBeVisible();
    await page.keyboard.press("Escape");

    let signalRead = () => {};
    let releaseRead = () => {};
    const readStarted = new Promise<void>((resolve) => { signalRead = resolve; });
    const readPaused = new Promise<void>((resolve) => { releaseRead = resolve; });
    let holding = true;
    // Holds the folder's first read on Back, whichever route brings it.
    const pageRead = /\/api\/(get|list)$/;
    await page.route(pageRead, async (route) => {
      const body: unknown = route.request().postDataJSON();
      if (holding && typeof body === "object" && body !== null && Reflect.get(body, "path") === dir.path) {
        holding = false;
        const response = await route.fetch();
        signalRead();
        await readPaused;
        await route.fulfill({ response });
        return;
      }
      await route.fallback();
    });
    await page.goBack();
    await readStarted;
    await poll(() => pathParam(page, "section"), { whileRequestHeld: true }).toBeNull();
    try {
      await page.goForward();
      await poll(() => pathParam(page, "section"), { whileRequestHeld: true }).toBe(heading.path);
    } finally {
      releaseRead();
    }
    await expect(page.getByText("Inside the section")).toBeVisible();
    await expect(page.getByRole("navigation", { name: "Location" })).toContainText("A section");
    await page.unroute(pageRead);
    await page.goBack();

    await page.locator(".row-with-actions").filter({ hasText: "shortcut" }).locator(".row-with-actions-main").tap();
    await poll(() => routePath(page)).toBe(target.path);
    await page.locator(".phone-trail").tap();
    await expect(page.getByRole("dialog", { name: "Location" })).toContainText("shortcut");
    await expect(page.getByRole("dialog", { name: "Location" })).toContainText(new RegExp(`Where it lives.*${target.name}`));
    await page.keyboard.press("Escape");
    await page.goBack();
    await poll(() => routePath(page)).toBe(dir.path);
    await expect(page.locator(".phone-path-name")).toContainText(dir.name);
    await page.goForward();
    await poll(() => routePath(page)).toBe(target.path);
    await expect(page.locator(".phone-path-name")).toContainText("shortcut");
    await page.locator(".phone-trail").tap();
    await expect(page.getByRole("dialog", { name: "Location" })).toContainText("shortcut");
    await page.keyboard.press("Escape");
    await page.getByRole("button", { name: "Show sidebar" }).tap();
    await page.getByRole("navigation", { name: "Sidebar" }).getByRole("button", { name: "Trash" }).tap();
    await expect(page.getByRole("navigation", { name: "Sidebar" })).toHaveCount(0);
    await expect(page.locator(".phone-path-name")).toContainText("Trash");

    await page.goto(addressUrl(dir.path));
    const openFile = (name: string) => page.locator(".row-with-actions").filter({ hasText: name }).locator(".item-main");
    await openFile("first.md").tap();
    await poll(() => routePath(page)).toBe(first.path);
    await page.getByRole("button", { name: "Edit", exact: true }).tap();
    const source = page.getByRole("textbox", { name: "File source" });
    await source.fill("back draft\n");
    await page.evaluate(() => window.history.back());
    await poll(() => routePath(page)).toBe(dir.path);
    await poll(async () => (await api.fs.read({ path: first.path }, options)).content).toBe("back draft\n");

    await openFile("second.md").tap();
    await page.getByRole("button", { name: "Edit", exact: true }).tap();
    await source.fill("mine\n");
    await api.fs.write({ path: second.path, content: "theirs\n" }, options);
    await page.evaluate(() => window.history.back());
    await poll(() => routePath(page)).toBe(dir.path);
    await poll(async () => (await api.fs.read({ path: second.path }, options)).content).toBe("theirs\nmine\n");
  });

  test.describe("on a desktop", () => {
    desktop();

    test("a row's title text edits and the rest of the row opens, as do its Open control and icon, with no Back button", async ({ page }) => {
      const dir = await newFolder("desktop-open", ["Plain text"]);
      const inner = await api.directory.create({ parentPath: dir.path, title: "inner", position: "end" }, options);
      const todo = await api.todo.create({ parentPath: dir.path, title: "Open me", position: "end" }, options);
      const deep = await api.todo.create({ parentPath: inner.path, title: "Deep todo", position: "end" }, options);
      await page.goto(addressUrl(dir.path));
      await expect(page.getByRole("button", { name: "Back" })).toHaveCount(0);

      await row(page, "Plain text").locator(".text-item-text").click();
      await expect(editor(page)).toBeFocused();
      await page.keyboard.press("Escape");
      const rename = entryRow(page, todo.path).locator("input.rename-field");
      await entryRow(page, todo.path).locator(".todo-title > span").click();
      await expect(rename).toBeFocused();
      await rename.fill("Opened me");
      await rename.press("Escape");
      await poll(async () => (await api.todo.get({ path: todo.path }, options)).title).toBe("Opened me");
      expect(routePath(page)).toBe(dir.path);

      const cursorAt = (locator: Locator) => locator.evaluate((element) => getComputedStyle(element).cursor);
      const folderRow = entryRow(page, inner.path).locator(".row.item");
      const folderTitle = folderRow.locator(".row-title span");
      expect(await cursorAt(folderTitle)).toBe("text");
      expect(await cursorAt(folderRow)).toBe("pointer");
      expect(await cursorAt(folderRow.locator(".row-title"))).toBe("pointer");
      const titleBox = (await folderTitle.boundingBox())!;
      const rowBox = (await folderRow.boundingBox())!;
      expect(titleBox.width).toBeLessThan(rowBox.width / 4);
      await folderTitle.click({ position: { x: titleBox.width / 2, y: titleBox.height / 2 } });
      await expect(entryRow(page, inner.path).locator("input.rename-field")).toBeFocused();
      await page.keyboard.press("Escape");
      expect(routePath(page)).toBe(dir.path);
      await folderRow.click({ position: { x: titleBox.x - rowBox.x + titleBox.width + 60, y: rowBox.height / 2 } });
      await poll(() => routePath(page)).toBe(inner.path);
      await page.goBack();
      await poll(() => routePath(page)).toBe(dir.path);
      const todoRow = entryRow(page, todo.path).locator(".row.item");
      await todoRow.click({ position: { x: rowBox.width / 2, y: (await todoRow.boundingBox())!.height / 2 } });
      await poll(() => routePath(page)).toBe(todo.path);
      await page.goBack();
      await poll(() => routePath(page)).toBe(dir.path);

      await entryRow(page, todo.path).hover();
      await entryRow(page, todo.path).locator(".open-pill").click();
      await poll(() => routePath(page)).toBe(todo.path);
      await page.goBack();
      await poll(() => routePath(page)).toBe(dir.path);

      await entryRow(page, inner.path).locator(".open-icon").click();
      await poll(() => routePath(page)).toBe(inner.path);
      await expect(entryRow(page, deep.path)).toBeVisible();
      await page.getByRole("navigation", { name: "Location" }).getByRole("button", { name: dir.name }).click();
      await poll(() => routePath(page)).toBe(dir.path);
    });

    test("a symlinked todo names its home in its expanded properties and on the opened view, and opens itself there", async ({ page }) => {
      const home = await newFolder("symlink-home");
      const today = await newFolder("symlink-today");
      const todo = await api.todo.create({ parentPath: home.path, title: "Linked todo", position: "end" }, options);
      await api.symlink.create({ parentPath: today.path, targetPath: todo.path, name: "linked", position: "end" }, options);
      await page.goto(addressUrl(today.path));

      const linked = page.locator(".row-with-actions").filter({ hasText: "Linked todo" });
      await linked.hover();
      await expect(linked.locator(".chip")).toHaveCount(0);
      await page.getByRole("button", { name: "Expand Linked todo" }).click();
      await page.locator(".todo-properties > .drawer-seam").click();
      const property = page.locator(".todo-properties .property").filter({ hasText: "Location" });
      const chip = property.getByRole("button", { name: `Open in ${home.name}` });
      await expect(chip).toContainText(home.name);
      await chip.click();
      await poll(() => routePath(page)).toBe(todo.path);
      await expect(page.locator(".topbar")).toContainText(home.name);
      await expect(page.locator(".topbar")).not.toContainText(today.name);

      await page.goBack();
      await poll(() => routePath(page)).toBe(today.path);
      await page.locator(".row-with-actions").filter({ hasText: "Linked todo" }).hover();
      await page.locator(".row-with-actions").filter({ hasText: "Linked todo" }).locator(".open-pill").click();
      await poll(() => routePath(page)).toBe(todo.path);
      await expect(page.locator(".topbar")).toContainText(today.name);
      const location = page.locator(".page-header .property").filter({ hasText: "Location" }).getByRole("button", { name: `Open in ${home.name}` });
      await expect(location).toContainText(home.name);
      await location.click();
      await poll(() => routePath(page)).toBe(todo.path);
      await expect(page.locator(".topbar")).toContainText(home.name);
      await expect(page.locator(".topbar")).not.toContainText(today.name);
      await page.goBack();
      await poll(() => routePath(page)).toBe(todo.path);
      await expect(page.locator(".topbar")).toContainText(today.name);
      await page.goBack();
      await poll(() => routePath(page)).toBe(today.path);
      await page.locator(".row-with-actions").filter({ hasText: "Linked todo" }).locator("[data-row-key]").first().focus();
      await page.keyboard.press("Enter");
      await poll(() => routePath(page)).toBe(todo.path);
      await expect(page.locator(".topbar")).toContainText(today.name);
      await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
      await page.keyboard.press("[");
      await poll(() => routePath(page)).toBe(today.path);

      const inlineLocation = page.locator(".todo-properties .property").filter({ hasText: "Location" });
      await expect(inlineLocation).toBeVisible();
      await page.locator(".todo-properties .drawer-seam").click();
      await expect(inlineLocation).toBeHidden();
      await page.locator(".row-with-actions").filter({ hasText: "Linked todo" }).hover();
      await page.locator(".row-with-actions").filter({ hasText: "Linked todo" }).locator(".open-pill").click();
      await poll(() => routePath(page)).toBe(todo.path);
      await expect(page.locator(".page-header .properties")).toBeHidden();
      await page.locator(".page-header .drawer-seam").click();
      await expect(page.locator(".page-header .property").filter({ hasText: "Location" })).toBeVisible();
    });

    test("a query match opens through its query, and its Location link opens it where it lives", async ({ page }) => {
      const home = await newFolder("match-home");
      const title = `Match ${Date.now()}`;
      const todo = await api.todo.create({ parentPath: home.path, title, position: "end" }, options);
      const view = await api.query.create({ parentPath: "", title: `match-view-${Date.now()}`, fields: { query: `type:todo directory:${home.path}` }, position: "end" }, options);
      await page.goto(addressUrl(view.path));

      const row = page.locator(".row-with-actions").filter({ hasText: title });
      await row.hover();
      await row.locator(".open-pill").click();
      await poll(() => routePath(page)).toBe(todo.path);
      await expect(page.locator(".topbar")).toContainText(view.name);
      await page.locator(".page-header .property").filter({ hasText: "Location" }).getByRole("button", { name: `Open in ${home.name}` }).click();
      await expect(page.locator(".topbar")).toContainText(home.name);
      await expect(page.locator(".topbar")).not.toContainText(view.name);
      await page.goBack();
      await poll(() => routePath(page)).toBe(todo.path);
      await expect(page.locator(".topbar")).toContainText(view.name);
      await page.goBack();

      await row.locator("[data-row-key]").first().focus();
      await page.keyboard.press("Enter");
      await poll(() => routePath(page)).toBe(todo.path);
      await expect(page.locator(".topbar")).toContainText(view.name);
    });

    test("an expanded todo's metadata starts hidden, and opening or closing one todo's leaves other todos' as they were", async ({ page }) => {
      const dir = await newFolder("metadata-per-todo");
      const first = await api.todo.create({ parentPath: dir.path, title: "First todo", position: "end" }, options);
      const second = await api.todo.create({ parentPath: dir.path, title: "Second todo", position: "end" }, options);
      await page.goto(addressUrl(dir.path));
      await page.getByRole("button", { name: "Expand First todo" }).click();
      await page.getByRole("button", { name: "Expand Second todo" }).click();
      const seams = page.locator(".todo-properties > .drawer-seam");
      const statuses = page.locator(".todo-field-row .property").filter({ hasText: "Status" });
      await expect(seams).toHaveCount(2);
      await expect(statuses).toHaveCount(0);
      await seams.nth(0).click();
      await seams.nth(1).click();
      await expect(statuses).toHaveCount(2);
      await seams.nth(0).click();
      await expect(statuses).toHaveCount(1);
      await entryRow(page, second.path).hover();
      await entryRow(page, second.path).locator(".open-pill").click();
      await poll(() => routePath(page)).toBe(second.path);
      await expect(page.locator(".page-header .properties")).toBeVisible();
      await page.goBack();
      await entryRow(page, first.path).hover();
      await entryRow(page, first.path).locator(".open-pill").click();
      await poll(() => routePath(page)).toBe(first.path);
      await expect(page.locator(".page-header .properties")).toBeHidden();
    });

    test("hovering a todo row shows its quiet chips without adding a line, its agent shows in its checkbox, and an unread reply is a standing chip until marked read", async ({ page }) => {
      const dir = await newFolder("row-summary");
      const long = await api.todo.create({
        parentPath: dir.path,
        title: "Follow up with the platform team about the authentication flow that leaves buyers at a dead end when step-up is unavailable",
        url: "https://example.com/pr/7",
        blocked: { reason: "Waiting on reviews" },
        position: "end",
      }, options);
      const later = await api.todo.create({ parentPath: dir.path, title: "Later", schedule: { from: "2099-01-02", by: "2099-01-02" }, position: "end" }, options);
      const working = await api.todo.create({ parentPath: dir.path, title: "Agent at work", review: { ask: "Approve the draft" }, position: "end" }, options);
      const blockedAtWork = await api.todo.create({ parentPath: dir.path, title: "Agent held up", blocked: { reason: "Waiting on CI" }, position: "end" }, options);
      const asking = await api.todo.create({ parentPath: dir.path, title: "Agent asking", review: { ask: "Approve the draft" }, position: "end" }, options);
      const reviewing = await api.todo.create({ parentPath: dir.path, title: "Agent done", review: { ask: "Approve the draft" }, position: "end" }, options);
      const replied = await api.todo.create({ parentPath: dir.path, title: "Agent replied", review: { ask: "Approve the push" }, position: "end" }, options);
      const waiting = await api.todo.create({ parentPath: dir.path, title: "Waiting on CI", review: { ask: "Comment /merge" }, blocked: { reason: "Waiting on CI" }, position: "end" }, options);
      const sessionLink = await api.file.create({ parentPath: dir.path, name: "demo.uri", body: "opencode://session/ses_link\n", position: "end" }, options);
      const unread = { at: 20, state: "watching", activity: "Watching gh pr checks --watch" };
      const sessions: Record<string, [string, string, typeof unread?]> = {
        [working.path]: ["working", "Running bun test"],
        [blockedAtWork.path]: ["working", "Running bun test"],
        [asking.path]: ["permission", "Permission required"],
        [reviewing.path]: ["idle", "Idle"],
        [replied.path]: ["replied", "Replied while watching gh pr checks --watch", unread],
        [waiting.path]: ["idle", "Idle"],
        [sessionLink.path]: ["replied", "Replied", { at: 30, state: "idle", activity: "Idle" }],
      };
      const live = ([state, activity, reply]: [string, string, typeof unread?]) => ({ availability: "available", state, activity, serverId: "test", ...(reply ? { reply } : {}) });
      const withSessions = (entries: Array<Record<string, unknown> & { path: string }>) => {
        for (const entry of entries) {
          const session = sessions[entry.path];
          if (!session) continue;
          if (entry.path === sessionLink.path) {
            entry.link = { ...entry.link as object, details: fakeSessionDetails("opencode://session/ses_link", "demo", live(session)) };
            continue;
          }
          entry.assignee = {
            uri: "opencode://session/ses_demo",
            target: null,
            title: "Demo session",
            details: fakeSessionDetails("opencode://session/ses_demo", "Demo session", live(session)),
          };
        }
      };
      await page.route("**/api/list", async (route) => {
        const response = await route.fetch();
        const body = await response.json() as { entries?: Array<Record<string, unknown> & { path: string }> };
        withSessions(body.entries ?? []);
        await route.fulfill({ response, json: body });
      });
      let releaseLive = () => {};
      let liveHeld = Promise.resolve();
      const holdLive = () => { liveHeld = new Promise<void>((resolve) => { releaseLive = resolve; }); };
      holdLive();
      await page.route("**/api/live", async (route) => {
        await liveHeld;
        const response = await route.fetch();
        const body = await response.json() as { items: Array<Record<string, unknown> & { path: string }> };
        withSessions(body.items);
        await route.fulfill({ response, json: body });
      });
      const views: unknown[] = [];
      await page.route("**/api/link/mark-read", async (route) => {
        views.push(route.request().postDataJSON());
        await route.fulfill({ json: { ok: true } });
      });
      const pluginsLoaded = page.waitForResponse(/\/api\/plugins\/commands$/);
      await page.goto(addressUrl(dir.path));
      await pluginsLoaded;

      const box = (path: string) => entryRow(page, path).locator(".todo-box");
      await expect(box(working.path)).toHaveClass(/agent-working/);
      await expect(box(working.path)).toHaveAttribute("title", "Agent working: Running bun test");
      await expect(box(blockedAtWork.path)).toHaveClass(/state-blocked/);
      await expect(box(blockedAtWork.path)).not.toHaveClass(/agent-/);
      await expect(box(blockedAtWork.path)).toHaveAttribute("title", "Blocked");
      await expect(box(asking.path)).toHaveClass(/agent-permission/);
      await expect(box(reviewing.path)).toHaveClass(/state-review/);
      await expect(box(reviewing.path)).not.toHaveClass(/agent-/);
      await expect(box(reviewing.path)).toHaveAttribute("title", "Your move");
      await expect(box(replied.path)).toHaveClass(/agent-watching/);
      await expect(box(replied.path)).toHaveAttribute("title", "Agent watching: Watching gh pr checks --watch");
      const replyChip = entryRow(page, replied.path).locator(".item-meta .chip.reply");
      await expect(replyChip).toBeVisible();
      await expect(replyChip).toHaveClass(/\bdot\b/);
      await expect(replyChip).toHaveText("");
      await expect(replyChip).toHaveAttribute("title", "Replied while watching gh pr checks --watch");
      await expect(replyChip).toHaveAttribute("role", "link");
      const linkChip = entryRow(page, sessionLink.path).locator(".item-meta .chip.reply");
      await expect(linkChip).toBeVisible();
      await expect(entryRow(page, sessionLink.path).locator(".link-shape")).toHaveCount(0);
      await expect(page.locator(".chip.reply")).toHaveCount(2);
      await expect(box(waiting.path)).toHaveClass(/state-blocked/);
      await expect(box(waiting.path)).not.toHaveClass(/agent-/);
      await expect(box(waiting.path)).toHaveAttribute("title", "Blocked");
      await expect(page.locator(".entry-list .chip.agent")).toHaveCount(0);
      await expect(entryRow(page, reviewing.path).locator(".item-meta .chip.review")).toHaveCount(0);
      await expect(entryRow(page, reviewing.path).locator(".row-hover .chip.review")).toHaveCount(1);
      await expect(entryRow(page, waiting.path).locator(".item-meta .chip.review")).toBeVisible();

      await openHeaderMenu(page);
      await tapAction(page, /^Attention/, /^Group by/);
      const groupOf = (path: string) => entryRow(page, path).evaluate((row) =>
        [...document.querySelectorAll(".group-label")].filter((label) => label.compareDocumentPosition(row) & Node.DOCUMENT_POSITION_FOLLOWING).at(-1)?.textContent?.trim() ?? null);
      await expect(page.locator(".group-label", { hasText: "Needs you" })).toBeVisible();
      expect(await groupOf(asking.path)).toContain("Needs you");
      expect(await groupOf(replied.path)).toContain("Needs you");
      expect(await groupOf(sessionLink.path)).toContain("Everything else");
      expect(await groupOf(reviewing.path)).toContain("Needs you");
      expect(await groupOf(working.path)).toContain("Working");
      expect(await groupOf(waiting.path)).toContain("Waiting");
      await openHeaderMenu(page);
      await tapAction(page, /^None/, /^Group by/);
      await expect(page.locator(".group-label")).toHaveCount(0);

      await openRowMenu(entryRow(page, working.path));
      await expect(menuItem(page.getByRole("dialog"), "Mark read")).toHaveCount(0);
      await page.keyboard.press("Escape");
      await openRowMenu(entryRow(page, replied.path));
      const menu = page.getByRole("dialog");
      await expect(menu.getByRole("menuitem").nth(1)).toHaveText(/^Mark read/);
      await expect(menu.getByRole("menuitem").first()).toHaveText(/^Message assignee…/);
      await menuItem(menu, "Mark read").click();
      await expect(replyChip).toHaveCount(0);
      await expect(box(replied.path)).toHaveClass(/agent-watching/);
      expect(views).toEqual([{ uri: "opencode://session/ses_demo", at: 20 }]);
      sessions[replied.path] = ["watching", "Watching gh pr checks --watch"];
      releaseLive();
      await expect(linkChip).toBeVisible();

      holdLive();
      await openRowMenu(entryRow(page, sessionLink.path));
      await menuItem(page.getByRole("dialog"), "Mark read").click();
      await expect(linkChip).toHaveCount(0);
      sessions[sessionLink.path] = ["idle", "Idle"];
      releaseLive();
      expect(views).toEqual([{ uri: "opencode://session/ses_demo", at: 20 }, { uri: "opencode://session/ses_link", at: 30 }]);

      const agentLink = entryRow(page, working.path).getByRole("link", { name: "Open agent Demo session" });
      await expect(agentLink).toBeHidden();
      await entryRow(page, working.path).hover();
      await expect(agentLink).toBeVisible();
      await agentLink.click({ button: "right" });
      const agentMenu = page.getByRole("dialog", { name: "Agent" });
      await expect(agentMenu.locator(".sheet-action")).toHaveText([/^Message assignee…/, /^Link details…/, /^Copy link/]);
      await page.keyboard.press("Escape");
      await expect(agentMenu).toHaveCount(0);
      await expect(page.getByRole("dialog")).toHaveCount(0);
      await expect(entryRow(page, later.path).locator(".agent-link")).toHaveCount(0);

      const target = entryRow(page, long.path);
      const before = await target.boundingBox();
      await expect(target.locator(".row-hover .chip.blocked")).toBeHidden();
      await target.hover();
      await expect(target.locator(".row-hover .chip.blocked")).toContainText("Waiting on reviews");
      await expect(target.locator(".row-hover .chip.url-chip")).toBeVisible();
      expect(await target.locator(".row-hover").evaluate((element) => getComputedStyle(element).position)).toBe("absolute");
      expect((await target.boundingBox())?.height).toBe(before?.height);

      const scheduled = entryRow(page, later.path);
      const shortBefore = await scheduled.boundingBox();
      await scheduled.hover();
      await expect(scheduled.locator(".row-hover .chip")).toBeVisible();
      expect((await scheduled.boundingBox())?.height).toBe(shortBefore?.height);
    });
  });
});

test.describe("a link to the workspace root", () => {
  desktop();

  test("is added from the root's menu, Copy as link, and Link to item, then opens with Up back and expands to the root's entries", async ({ page }) => {
    const dir = await newFolder("root-link");
    const rootName = (await api.config.get(options)).workspaceRoot.split("/").filter(Boolean).at(-1)!;
    const linkPath = `${dir.path}/${rootName}`;
    await page.goto(addressUrl(""));

    await openHeaderMenu(page);
    await tapAction(page, "Add to…");
    const chooser = page.getByRole("dialog");
    await chooser.getByPlaceholder("Search containers").fill(dir.name);
    await chooser.getByRole("button", { name: new RegExp(dir.name) }).first().click();
    await poll(async () => (await api.list({ path: dir.path }, options)).entries.map((entry) => [entry.path, entry.targetPath])).toEqual([[linkPath, ""]]);

    await openHeaderMenu(page);
    await tapAction(page, "Copy as link", "Copy as");
    await entryRow(page, dir.path).hover();
    await entryRow(page, dir.path).locator(".open-icon").click();
    await poll(() => routePath(page)).toBe(dir.path);
    const link = entryRow(page, linkPath);
    await expect(link).toContainText(rootName);
    await expect(link.locator(".alias-mark")).toHaveCount(1);
    await link.hover();
    await expect(link.locator(".symlink-chip")).toHaveCount(0);
    await openRowMenu(link);
    await tapAction(page, "Paste as link below", "Paste");
    await poll(async () => (await api.list({ path: dir.path }, options)).entries.map((entry) => entry.targetPath)).toEqual(["", ""]);

    await openRowMenu(link);
    await tapAction(page, "Link to item below…", "Insert");
    const picker = page.getByRole("dialog", { name: /Link to item/ });
    await picker.getByPlaceholder("Search items").fill(rootName);
    await picker.locator("button.result").filter({ hasText: rootName }).first().click();
    await poll(async () => (await api.list({ path: dir.path }, options)).entries.map((entry) => entry.targetPath)).toEqual(["", "", ""]);

    await link.locator("[data-row-key]").first().focus();
    await page.keyboard.press(".");
    await expect(page.locator(`.row-with-actions[data-entry-path="${dir.path}"]`).first()).toBeVisible();
    await expect(page.getByRole("navigation", { name: "Location" })).toContainText(dir.name);
    await expect(page.getByRole("navigation", { name: "Location" })).toContainText(rootName);
    await poll(() => page.evaluate(() => document.activeElement?.closest("[data-entry-path]")?.getAttribute("data-entry-path")?.includes("/") ?? null)).toBe(false);
    await page.keyboard.press(",");
    await poll(() => routePath(page)).toBe(dir.path);
    await poll(() => link.evaluate((element) => element.contains(document.activeElement))).toBe(true);

    await page.getByRole("button", { name: `Expand ${rootName}` }).first().click();
    await expect(page.locator(`.row-with-actions[data-entry-path="notes"]`)).toBeVisible();
    await expect(page.locator(`.row-with-actions[data-entry-path="${dir.path}"]`)).toBeVisible();
  });
});

test.describe("row cursor keys", () => {
  test.use({ viewport: { width: 1280, height: 800 }, hasTouch: false, isMobile: false });

  test("hjkl mirror the arrow keys with Alt and Shift, an Option letter is read by its physical key, and an editor keeps the letters", async ({ page }) => {
    const folder = await newFolder("hjkl", ["Alpha", "Beta", "Gamma"]);
    const [alpha] = await paths(folder.path);
    await page.goto(addressUrl(folder.path));
    const alphaRow = textItemRow(page, folder.path, alpha!);
    const optionKey = (key: string, code: string, shiftKey = false) => page.evaluate(([key, code, shiftKey]) => {
      document.activeElement!.dispatchEvent(new KeyboardEvent("keydown", { key, code, shiftKey, altKey: true, bubbles: true, cancelable: true }));
    }, [key, code, shiftKey] as const);
    await alphaRow.focus();
    await optionKey("∆", "KeyJ");
    await poll(() => texts(folder.path)).toEqual(["Beta", "Alpha", "Gamma"]);
    await optionKey("˚", "KeyK");
    await poll(() => texts(folder.path)).toEqual(["Alpha", "Beta", "Gamma"]);
    await optionKey("Ô", "KeyJ", true);
    await poll(() => texts(folder.path)).toEqual(["Beta", "Alpha", "Gamma"]);
    await optionKey("\uF8FF", "KeyK", true);
    await poll(() => texts(folder.path)).toEqual(["Alpha", "Beta", "Gamma"]);
    await page.keyboard.press("Alt+Shift+ArrowDown");
    await poll(() => texts(folder.path)).toEqual(["Beta", "Alpha", "Gamma"]);
    await page.keyboard.press("Alt+Shift+K");
    await poll(() => texts(folder.path)).toEqual(["Alpha", "Beta", "Gamma"]);
    await expect(alphaRow).toBeFocused();
    await page.keyboard.press("Shift+J");
    await expect(page.getByRole("toolbar")).toContainText("2 selected");
    await page.keyboard.press("Alt+j");
    await poll(() => texts(folder.path)).toEqual(["Gamma", "Alpha", "Beta"]);
    await expect(page.getByRole("toolbar")).toContainText("2 selected");
    await page.keyboard.press("Alt+k");
    await poll(() => texts(folder.path)).toEqual(["Alpha", "Beta", "Gamma"]);
    await expect(page.getByRole("toolbar")).toContainText("2 selected");
    await page.keyboard.press("Escape");
    await alphaRow.focus();
    await page.keyboard.press("Enter");
    await expect(editor(page)).toBeFocused();
    await page.keyboard.type("hjklJK");
    await expect(editor(page)).toHaveValue(/hjklJK$/);
    expect(await texts(folder.path)).toEqual(["Alpha", "Beta", "Gamma"]);
  });

  test("N adds an item wherever the page has focus, after a click on empty space or the header, and an editor keeps the letter", async ({ page }) => {
    const folder = await newFolder("add-key", ["Alpha", "Beta"]);
    await page.goto(addressUrl(folder.path));
    await expect(page.locator(".row.text-item", { hasText: "Beta" })).toBeVisible();
    for (const click of [() => page.mouse.click(1270, 790), () => page.locator(".page-header").click({ position: { x: 4, y: 4 } })]) {
      await click();
      await page.keyboard.press("n");
      await expect(page.locator(".row.draft")).toHaveCount(1);
      await page.keyboard.press("Escape");
      await expect(page.locator(".row.draft")).toHaveCount(0);
    }
    await page.locator(".row.text-item", { hasText: "Alpha" }).focus();
    await page.keyboard.press("Enter");
    await expect(editor(page)).toBeFocused();
    await page.keyboard.type("n");
    await expect(editor(page)).toHaveValue(/n$/);
    await expect(page.locator(".row.draft")).toHaveCount(0);
  });

  test("the row cursor takes the TUI's keys, Backspace is Delete, and an editor keeps every key", async ({ page }) => {
    await page.addInitScript(() => {
      Object.defineProperty(navigator, "clipboard", { value: { writeText: async (text: string) => { (window as unknown as { copied: string }).copied = text; } } });
    });
    const live = page.locator('.visually-hidden[role="status"]');
    const copied = () => page.evaluate(() => (window as unknown as { copied: string }).copied);
    const folder = await newFolder("keys", ["First", "Second"]);
    const inside = await api.directory.create({ parentPath: folder.path, title: "inside", position: "end" }, options);
    await api.file.createMany({ parentPath: inside.path, texts: ["Nested"], position: "end" }, options);
    const [first, second] = await paths(folder.path);
    await page.goto(addressUrl(folder.path));
    const firstRow = textItemRow(page, folder.path, first!);
    const secondRow = textItemRow(page, folder.path, second!);
    await expect(firstRow).toBeFocused();

    await page.keyboard.press("j");
    await expect(secondRow).toBeFocused();
    await page.keyboard.press("J");
    await expect(page.getByRole("toolbar")).toContainText("2 selected");
    await page.keyboard.press("Escape");
    await page.keyboard.press("g");
    await page.keyboard.press("g");
    await expect(page.locator(`[data-row-key="title:${folder.path}"]`)).toBeFocused();
    await page.keyboard.press("j");
    await expect(firstRow).toBeFocused();

    await page.keyboard.press("z");
    await page.keyboard.press("Shift+R");
    await expect(page.locator(".row.text-item", { hasText: "Nested" })).toBeVisible();
    await page.keyboard.press("z");
    await page.keyboard.press("Shift+M");
    await expect(page.locator(".row.text-item", { hasText: "Nested" })).toHaveCount(0);
    await page.keyboard.press(":");
    await expect(page.getByPlaceholder("Search items and commands")).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(firstRow).toBeFocused();

    await page.keyboard.press("G");
    await page.keyboard.press(".");
    await poll(() => routePath(page)).toBe(inside.path);
    await expect(page.locator(".row.text-item", { hasText: "Nested" })).toBeFocused();
    await page.keyboard.press("[");
    await poll(() => routePath(page)).toBe(folder.path);
    expect(await texts(folder.path)).toEqual(["First", "Second", "inside"]);

    await firstRow.focus();
    await page.keyboard.press("Enter");
    const field = page.locator("textarea.text-item-field");
    await expect(field).toBeFocused();
    await page.keyboard.press("End");
    await page.keyboard.type(" u:?H.zR");
    await page.keyboard.press("Backspace");
    await page.keyboard.press("Escape");
    await expect(firstRow).toBeFocused();
    await poll(() => texts(folder.path)).toEqual(["First u:?H.z", "Second", "inside"]);

    await page.keyboard.press("Backspace");
    await poll(() => texts(folder.path)).toEqual(["Second", "inside"]);
    await page.keyboard.press("u");
    await poll(() => texts(folder.path)).toEqual(["First u:?H.z", "Second", "inside"]);

    const todo = await api.todo.create({ parentPath: "", title: `cursor-fields-${Date.now()}`, position: "end" }, options);
    await api.todo.update({ path: todo.path, patch: { description: "Ship it", links: ["https://example.com/a", "https://example.com/b"] } }, options);
    await api.file.createMany({ parentPath: todo.path, texts: ["Child"], position: "end" }, options);
    await page.goto(addressUrl(todo.path));
    const drawerField = (name: string) => page.locator(`[data-row-key="field:${todo.path}:${name}"]`);
    await expect(page.locator(".row.text-item", { hasText: "Child" })).toBeFocused();
    await page.keyboard.press("ArrowUp");
    await expect(drawerField("links")).toBeFocused();
    await page.keyboard.press("k");
    await expect(drawerField("description")).toBeFocused();
    await page.keyboard.press("y");
    await page.keyboard.press("y");
    await poll(copied).toBe("Ship it");
    await page.keyboard.press("Shift+M");
    await expect(live).toHaveText("Add to… works on the title line");
    await page.keyboard.press("m");
    await expect(live).toHaveText("Move to… works on the title line");
    await page.keyboard.press("x");
    await expect(live).toHaveText("Complete works on the title line");
    await drawerField("description").click({ button: "right" });
    const fieldMenu = page.getByRole("dialog", { name: "Description" });
    await expect(fieldMenu.locator(".sheet-action")).toHaveText(["Editi", "CopyCtrl+C", "CutCtrl+X", "Add field aboveO", "Add field belowo", "Move upCtrl+Shift+↑", "Move downCtrl+Shift+↓", "ClearBackspace"]);
    await page.keyboard.press("Escape");
    await drawerField("description").focus();
    await page.keyboard.press("i");
    await expect(drawerField("description").locator("textarea, input")).toBeFocused();
    await page.keyboard.press("Escape");
    await drawerField("description").focus();
    await page.keyboard.press(":");
    await expect(page.locator(".search-panel-section", { hasText: 'Actions on "Description"' })).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(drawerField("description")).toBeFocused();
    await page.keyboard.press("Delete");
    await poll(async () => (await api.todo.get({ path: todo.path }, options)).description).toBeFalsy();
    await expect(drawerField("links")).toBeFocused();
    await page.keyboard.press("ArrowRight");
    await expect(page.locator(`[data-row-key^="field:${todo.path}:links:"]`)).toHaveCount(2);
    await page.keyboard.press("ArrowRight");
    await expect(drawerField("links:https://example.com/a")).toBeFocused();
    await page.keyboard.press("Delete");
    await poll(async () => (await api.todo.get({ path: todo.path }, options)).links).toEqual(["https://example.com/b"]);
    await expect(drawerField("links:https://example.com/b")).toBeFocused();
    await page.keyboard.press("h");
    await expect(drawerField("links")).toBeFocused();
    await expect(page.locator(`[data-row-key^="field:${todo.path}:links:"]`)).toHaveCount(0);
    await page.keyboard.press("j");
    await expect(page.locator(".row.text-item", { hasText: "Child" })).toBeFocused();

    const title = page.locator(`[data-row-key="title:${todo.path}"]`);
    await page.keyboard.press("ArrowUp");
    await expect(drawerField("links")).toBeFocused();
    await page.keyboard.press("ArrowLeft");
    await expect(title).toBeFocused();
    await page.keyboard.press("y");
    await page.keyboard.press("y");
    await expect(live).toHaveText(/^Copied cursor-fields-/);
    await expect(drawerField("links")).toBeVisible();
    await page.keyboard.press("ArrowLeft");
    await expect(drawerField("links")).toBeHidden();
    await expect(page.locator(".row.text-item", { hasText: "Child" })).toBeFocused();
    await page.keyboard.press("ArrowUp");
    await expect(title).toBeFocused();
    await page.keyboard.press("ArrowRight");
    await expect(drawerField("links")).toBeVisible();
    await expect(title).toBeFocused();
    await page.keyboard.press("ArrowDown");
    await expect(drawerField("status")).toBeFocused();

    const host = await newFolder("cursor-inline-fields");
    const inline = await api.todo.create({ parentPath: host.path, title: "Inline todo", position: "end" }, options);
    await api.todo.update({ path: inline.path, patch: { description: "word ".repeat(80).trim(), next: "Short" } }, options);
    await page.goto(addressUrl(host.path));
    await page.getByRole("button", { name: "Expand Inline todo" }).click();
    await page.locator(".todo-properties > .drawer-seam:not(.open)").click();
    const inlineRow = page.locator(`[data-row-key="directory:${host.path}:entry:${inline.path}"]`);
    const inlineField = (name: string) => page.locator(`[data-row-key="field:directory:${host.path}:entry:${inline.path}:${name}"]`);
    await expect(inlineField("status")).toBeVisible();
    await inlineRow.focus();
    await expect(inlineRow).toBeFocused();
    await page.keyboard.press("ArrowDown");
    await expect(inlineField("status")).toBeFocused();
    await page.keyboard.press("ArrowDown");
    await expect(inlineField("description")).toBeFocused();
    await page.keyboard.press("y");
    await page.keyboard.press("y");
    await poll(copied).toBe("word ".repeat(80).trim());
    await page.keyboard.press("m");
    await expect(live).toHaveText("Move to… works on the title line");
    await inlineField("description").click({ button: "right" });
    await expect(page.getByRole("dialog", { name: "Description" }).locator(".sheet-action")).toHaveText(["Editi", "CopyCtrl+C", "CutCtrl+X", "Expandl", "Add field aboveO", "Add field belowo", "Move upCtrl+Shift+↑", "Move downCtrl+Shift+↓", "ClearBackspace"]);
    await page.keyboard.press("Escape");
    await inlineField("description").focus();
    await page.keyboard.press(":");
    await expect(page.locator(".search-panel-section", { hasText: 'Actions on "Description"' })).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(inlineField("description")).toBeFocused();
    await page.keyboard.press("ArrowRight");
    await expect(inlineField("description").getByRole("button", { name: "Collapse description" })).toHaveAttribute("aria-expanded", "true");
    await page.keyboard.press("ArrowLeft");
    await expect(inlineField("description").getByRole("button", { name: "Expand description" })).toHaveAttribute("aria-expanded", "false");
    await page.keyboard.press("Space");
    await expect(inlineField("description").getByRole("button", { name: "Collapse description" })).toBeVisible();
    await page.keyboard.press("Space");
    await page.keyboard.press("ArrowDown");
    await expect(inlineField("next")).toBeFocused();
    await page.keyboard.press("ArrowLeft");
    await expect(inlineRow).toBeFocused();
    await expect(inlineRow.getByRole("button", { name: "Expand Inline todo" })).toBeVisible();
    await page.keyboard.press("ArrowRight");
    await page.keyboard.press("ArrowDown");
    await page.keyboard.press("ArrowDown");
    await page.keyboard.press("ArrowDown");
    await expect(inlineField("next")).toBeFocused();
    await page.keyboard.press("d");
    await page.keyboard.press("d");
    await poll(async () => (await api.todo.get({ path: inline.path }, options)).next).toBeFalsy();
    await poll(copied).toBe("Short");

    const ordered = await api.todo.create({ parentPath: host.path, title: "Ordered todo", position: "end" }, options);
    await api.todo.update({ path: ordered.path, patch: { description: "Ship it", schedule: { from: "2099-01-02", by: "2099-01-02" } } }, options);
    await page.goto(addressUrl(ordered.path));
    const orderedField = (name: string) => page.locator(`[data-row-key="field:${ordered.path}:${name}"]`);
    const orderedNames = () => page.locator(`[data-row-key^="field:${ordered.path}:"]`).evaluateAll((rows) => rows.map((row) => row.getAttribute("data-row-key")!.split(":").at(-1)));
    await orderedField("description").focus();
    await page.keyboard.press("Alt+k");
    await expect(orderedField("description")).toBeFocused();
    await poll(orderedNames).toEqual(["status", "description", "schedule"]);
    await page.keyboard.press("Alt+k");
    await poll(orderedNames).toEqual(["description", "status", "schedule"]);
    await expect(orderedField("description")).toBeFocused();
    await page.keyboard.press("Alt+k");
    await expect(live).toHaveText("Description can't move further up");
    await poll(async () => (await api.get({ path: ordered.path }, options)).frontmatter.fieldOrder).toEqual(["description", "status", "schedule"]);
    await undo(page);
    await poll(orderedNames).toEqual(["status", "description", "schedule"]);
    await redo(page);
    await poll(orderedNames).toEqual(["description", "status", "schedule"]);
    await page.reload();
    await poll(orderedNames).toEqual(["description", "status", "schedule"]);
    await orderedField("schedule").focus();
    await page.keyboard.press("ArrowUp");
    await expect(orderedField("status")).toBeFocused();
    await page.keyboard.press("Shift+O");
    await menuItem(page.getByRole("dialog"), "URL").click();
    await poll(orderedNames).toEqual(["description", "url", "status", "schedule"]);
    await expect(page.locator(`[data-row-key="field:${ordered.path}:url"] input`)).toBeFocused();
    await page.keyboard.type("https://example.com/new");
    await page.keyboard.press("Enter");
    await poll(async () => (await api.todo.get({ path: ordered.path }, options)).url).toBe("https://example.com/new");
    await expect(orderedField("url")).toBeFocused();
    await page.keyboard.press("Alt+j");
    await poll(orderedNames).toEqual(["description", "status", "url", "schedule"]);
    await page.keyboard.press("o");
    await menuItem(page.getByRole("dialog"), "Next action").click();
    await poll(orderedNames).toEqual(["description", "status", "url", "next", "schedule"]);
    await page.keyboard.press("Escape");
    const orderedRow = page.locator(`[data-row-key="directory:${host.path}:entry:${ordered.path}"]`);
    await page.goto(addressUrl(host.path));
    await page.getByRole("button", { name: "Expand Ordered todo" }).click();
    await page.locator(".todo-properties > .drawer-seam:not(.open)").click();
    const orderedInline = (name: string) => page.locator(`[data-row-key="field:directory:${host.path}:entry:${ordered.path}:${name}"]`);
    await expect(orderedInline("description")).toBeVisible();
    await orderedRow.focus();
    await page.keyboard.press("ArrowDown");
    await page.keyboard.press("ArrowDown");
    await page.keyboard.press("ArrowDown");
    await expect(orderedInline("url")).toBeFocused();
    await page.keyboard.press("Alt+j");
    await poll(async () => (await api.get({ path: ordered.path }, options)).frontmatter.fieldOrder).toEqual(["description", "status", "schedule", "url", "next"]);
    await expect(orderedRow).toBeVisible();

    const dragHandle = async (from: Locator, to: Locator, where: "above" | "below") => {
      await from.hover();
      const handle = (await from.locator(".row-handle").boundingBox())!;
      const target = (await to.boundingBox())!;
      await page.mouse.move(handle.x + handle.width / 2, handle.y + handle.height / 2);
      await page.mouse.down();
      await page.mouse.move(handle.x + handle.width / 2, handle.y + 20, { steps: 4 });
      await page.mouse.move(target.x + 40, where === "above" ? target.y + 3 : target.y + target.height - 3, { steps: 8 });
      await page.mouse.up();
    };
    const listed = await api.todo.create({ parentPath: host.path, title: "Listed todo", position: "end" }, options);
    await api.todo.update({ path: listed.path, patch: { description: "Ship it", links: ["https://example.com/a", "https://example.com/b", "https://example.com/c"] } }, options);
    await page.goto(addressUrl(listed.path));
    const listedField = (name: string) => page.locator(`[data-row-key="field:${listed.path}:${name}"]`);
    const listedNames = () => page.locator(`[data-row-key^="field:${listed.path}:"]:not([data-field-parent])`).evaluateAll((rows) => rows.map((row) => row.getAttribute("data-row-key")!.split(":").at(-1)));
    const listedLinks = async () => (await api.todo.get({ path: listed.path }, options)).links;
    await poll(listedNames).toEqual(["status", "description", "links"]);
    await dragHandle(listedField("description"), listedField("status"), "above");
    await poll(listedNames).toEqual(["description", "status", "links"]);
    await undo(page);
    await poll(listedNames).toEqual(["status", "description", "links"]);
    await listedField("status").hover();
    await listedField("status").getByRole("button", { name: "Add below Status" }).click();
    await menuItem(page.getByRole("dialog"), "URL").click();
    await expect(listedField("url").locator("input")).toBeFocused();
    await page.keyboard.type("https://example.com/hover");
    await page.keyboard.press("Enter");
    await poll(listedNames).toEqual(["status", "url", "description", "links"]);
    await poll(async () => (await api.todo.get({ path: listed.path }, options)).url).toBe("https://example.com/hover");

    await listedField("links").focus();
    await page.keyboard.press("ArrowRight");
    await expect(page.locator(`[data-row-key^="field:${listed.path}:links:"]`)).toHaveCount(3);
    await page.keyboard.press("ArrowRight");
    await expect(listedField("links:https://example.com/a")).toBeFocused();
    await page.keyboard.press("o");
    await expect(listedField("links:+").locator("input")).toBeFocused();
    await page.keyboard.type("https://example.com/new");
    await page.keyboard.press("Enter");
    await poll(listedLinks).toEqual(["https://example.com/a", "https://example.com/new", "https://example.com/b", "https://example.com/c"]);
    await expect(listedField("links:https://example.com/new")).toBeFocused();
    await page.keyboard.press("Alt+j");
    await poll(listedLinks).toEqual(["https://example.com/a", "https://example.com/b", "https://example.com/new", "https://example.com/c"]);
    await poll(() => page.locator(`[data-row-key^="field:${listed.path}:links:https:"]`).evaluateAll((rows) => rows.map((row) => row.getAttribute("data-row-key")!.split(":links:")[1]))).toEqual(["https://example.com/a", "https://example.com/b", "https://example.com/new", "https://example.com/c"]);
    await expect(listedField("links:https://example.com/new")).toBeFocused();
    await page.keyboard.press("Delete");
    await poll(listedLinks).toEqual(["https://example.com/a", "https://example.com/b", "https://example.com/c"]);
    await expect(page.locator(`[data-row-key^="field:${listed.path}:links:"]`)).toHaveCount(3);
    await expect(listedField("links:https://example.com/c")).toBeFocused();
    await page.keyboard.press("Shift+O");
    await page.keyboard.press("Escape");
    await expect(page.locator(`[data-row-key^="field:${listed.path}:links:"]`)).toHaveCount(3);
    await expect(listedField("links:https://example.com/c")).toBeFocused();
    await page.keyboard.press("Alt+j");
    await expect(live).toHaveText("Link can't move further down");
    await dragHandle(listedField("links:https://example.com/c"), listedField("links:https://example.com/a"), "above");
    await poll(listedLinks).toEqual(["https://example.com/c", "https://example.com/a", "https://example.com/b"]);
    await page.reload();
    await poll(listedLinks).toEqual(["https://example.com/c", "https://example.com/a", "https://example.com/b"]);

    await page.goto(addressUrl(host.path));
    await page.getByRole("button", { name: "Expand Listed todo" }).click();
    await page.locator(".todo-properties > .drawer-seam:not(.open)").click();
    const listedInline = (name: string) => page.locator(`[data-row-key="field:directory:${host.path}:entry:${listed.path}:${name}"]`);
    await expect(listedInline("description")).toBeVisible();
    await dragHandle(listedInline("description"), listedInline("status"), "above");
    await poll(async () => (await api.get({ path: listed.path }, options)).frontmatter.fieldOrder).toEqual(["description", "status", "url", "links"]);
    await undo(page);
    await poll(async () => (await api.get({ path: listed.path }, options)).frontmatter.fieldOrder).toEqual(["status", "url", "description", "links"]);
    await page.locator(`[data-row-key="directory:${host.path}:entry:${listed.path}"]`).focus();
    for (let step = 0; step < 4; step++) await page.keyboard.press("ArrowDown");
    await expect(listedInline("links")).toBeFocused();
    await page.keyboard.press("ArrowRight");
    await page.keyboard.press("ArrowRight");
    await page.keyboard.press("Shift+O");
    await expect(page.locator(`[data-row-key^="field:directory:${host.path}:entry:${listed.path}:links:"] input`)).toBeFocused();
    await page.keyboard.type("https://example.com/inline");
    await page.keyboard.press("Escape");
    await poll(listedLinks).toEqual(["https://example.com/inline", "https://example.com/c", "https://example.com/a", "https://example.com/b"]);

    const full = await api.todo.create({ parentPath: host.path, title: "Full todo", position: "end" }, options);
    await api.todo.update({ path: full.path, patch: { assignee: "https://agent.test/a", description: "All", next: "Next", url: "https://example.com", links: ["https://example.com/a"], reminder: { at: "2099-01-02T09:00:00Z" }, schedule: { from: "2099-01-02", by: "2099-01-02" }, review: { ask: "Look" }, blocked: { reason: "Waiting" } } }, options);
    await api.listing.update({ path: full.path, field: "sort", value: "name" }, options);
    await api.listing.update({ path: full.path, field: "group", value: "status" }, options);
    await page.goto(addressUrl(full.path));
    await page.locator(`[data-row-key="field:${full.path}:group"]`).focus();
    await page.keyboard.press("o");
    await expect(live).toHaveText("No fields to add");

    const crowded = await newFolder("cursor-filtered", ["Kept"]);
    await api.todo.create({ parentPath: crowded.path, title: "Finished", status: "done", position: "end" }, options);
    await page.goto(`/?path=${encodeURIComponent(crowded.path)}`);
    const filtered = page.locator(".filtered-row");
    await expect(page.locator(".row.text-item", { hasText: "Kept" })).toBeFocused();
    await page.keyboard.press("ArrowDown");
    await expect(filtered).toBeFocused();
    await page.keyboard.press("Enter");
    await expect(filtered).toContainText("Hide 1 filtered");
    await expect(filtered).toBeFocused();
    await page.keyboard.press("ArrowDown");
    await expect(row(page, "Finished")).toBeFocused();
    await page.keyboard.press("ArrowUp");
    await page.keyboard.press("Space");
    await expect(filtered).toContainText("Show 1 filtered");
    await expect(filtered).toBeFocused();

    const home = await newFolder("cursor-location-home");
    const shortcuts = await newFolder("cursor-location-shortcuts");
    const away = await api.todo.create({ parentPath: home.path, title: "Away todo", position: "end" }, options);
    await api.symlink.create({ parentPath: shortcuts.path, targetPath: away.path, name: "away", position: "end" }, options);
    await page.goto(addressUrl(shortcuts.path));
    await page.getByRole("button", { name: "Expand Away todo" }).click();
    await page.locator(".todo-properties > .drawer-seam:not(.open)").click();
    const awayLocation = page.locator('[data-row-key$=":location"]');
    const awayRow = page.locator(`[data-row-key="directory:${shortcuts.path}:entry:${shortcuts.path}/away"]`);
    await awayRow.focus();
    await expect(awayRow).toBeFocused();
    await page.keyboard.press("ArrowDown");
    await expect(awayLocation).toBeFocused();
    await page.keyboard.press("y");
    await page.keyboard.press("y");
    await poll(copied).toBe(home.path);
    await page.keyboard.press("Delete");
    await expect(live).toContainText("Location can't be removed");
    await page.keyboard.press("Alt+j");
    await poll(async () => (await api.get({ path: away.path }, options)).frontmatter.fieldOrder).toEqual(["status", "location"]);
    await expect(awayLocation).toBeFocused();
    await page.keyboard.press("Enter");
    await poll(() => routePath(page)).toBe(away.path);
    await expect(page.locator(".topbar")).toContainText(home.name);
    await expect(page.locator(".topbar")).not.toContainText(shortcuts.name);

    const bare = await api.todo.create({ parentPath: host.path, title: "Bare todo", position: "end" }, options);
    await page.goto(addressUrl(host.path));
    await page.getByRole("button", { name: "Expand Bare todo" }).click();
    await page.locator(".todo-properties > .drawer-seam:not(.open)").click();
    await expect(page.locator(`[data-row-key="field:directory:${host.path}:entry:${bare.path}:status"]`)).toBeVisible();
    const bareRow = page.locator(`[data-row-key="directory:${host.path}:entry:${bare.path}"]`);
    await bareRow.focus();
    await expect(bareRow).toBeFocused();
    await page.keyboard.press("ArrowDown");
    await expect(page.locator(`[data-row-key="field:directory:${host.path}:entry:${bare.path}:status"]`)).toBeFocused();
    await page.keyboard.press("ArrowDown");
    await expect(page.locator(`[data-row-key="ghost:directory:${host.path}:entry:${bare.path}"]`)).toBeFocused();
    await page.keyboard.press("Enter");
    await expect(page.locator("textarea.text-item-field, input.rename-field")).toBeFocused();
  });
});

test.describe("layouts", () => {
  test.use({ viewport: { width: 1280, height: 800 }, hasTouch: false, isMobile: false });

  test("the layout is one device choice: grids keep their keys and menus, and disclosure waits for Document", async ({ page }) => {
    const folder = await newFolder("layouts", ["# Top", "First text item", "", "Second text item", "Third text item"]);
    await api.file.create({ parentPath: folder.path, name: "note.md", body: "A **bold** word\n", position: "end" }, options);
    await api.directory.create({ parentPath: folder.path, title: "inside", position: "end" }, options);
    await api.file.createMany({ parentPath: `${folder.path}/inside`, texts: ["Nested"], position: "end" }, options);
    await page.goto(addressUrl(folder.path));
    await entryRow(page, `${folder.path}/inside`).getByRole("button", { name: "Expand inside" }).click();
    await expect(page.getByText("Nested")).toBeVisible();

    await openHeaderMenu(page);
    await tapAction(page, /List/, /^View as/);
    await expect(page.getByText("Nested")).toHaveCount(0);
    await expect(page.locator(".row.item", { hasText: "second-text-item.md" })).toBeVisible();
    await expect(page.locator(".row.item", { hasText: "untitled.md" })).toBeVisible();
    await expect(page.locator(".row.text-item")).toHaveCount(0);

    await openHeaderMenu(page);
    await tapAction(page, /^Status/, /^Group by/);
    await expect(page.locator(".group-label", { hasText: "No status" })).toBeVisible();
    await page.reload();
    await expect(page.locator(".group-label", { hasText: "No status" })).toBeVisible();
    const elsewhere = await newFolder("ungrouped", ["Elsewhere"]);
    await page.goto(addressUrl(elsewhere.path));
    await expect(page.locator(".row.item", { hasText: "elsewhere.md" })).toBeVisible();
    await expect(page.locator(".group-label")).toHaveCount(0);
    await page.goto(addressUrl(folder.path));
    await openHeaderMenu(page);
    await tapAction(page, /^None/, /^Group by/);
    await expect(page.locator(".group-label")).toHaveCount(0);

    await openHeaderMenu(page);
    await tapAction(page, /Cards/, /^View as/);
    await page.reload();
    const first = page.locator(".tile", { hasText: "first-text-item.md" });
    await expect(first).toBeVisible();
    await expect(page.locator(".tile", { hasText: "top.md" })).toBeVisible();
    await expect(page.locator(".tile", { hasText: "second-text-item.md" })).toBeVisible();
    await expect(page.locator(".tile", { hasText: "note.md" })).toContainText("A bold word");
    expect(await first.locator("button.tile-title > span").evaluate((element) => getComputedStyle(element).cursor)).toBe("text");
    expect(await first.locator("button.tile-title").evaluate((element) => getComputedStyle(element).cursor)).toBe("pointer");

    await first.click({ button: "right" });
    await expect(page.getByRole("menuitem", { name: "Remove (Delete item)" })).toBeVisible();
    await page.keyboard.press("Escape");

    await search(page, "View as Document");
    await page.getByRole("button", { name: "View as Document" }).click();
    await expect(page.getByText("Nested")).toBeVisible();
    expect(await page.evaluate(() => localStorage.getItem("ori:layout"))).toBe("document");

    const dated = await newFolder("dated");
    const early = await api.todo.create({ parentPath: dated.path, title: "Early task", position: "end" }, options);
    const late = await api.todo.create({ parentPath: dated.path, title: "Late task", position: "end" }, options);
    await api.todo.create({ parentPath: early.path, title: "Early child", position: "end" }, options);
    await api.todo.update({ path: early.path, patch: { schedule: { from: "2099-01-02", by: "2099-01-02" } } }, options);
    await api.todo.update({ path: late.path, patch: { schedule: { from: "2099-02-03", by: "2099-02-03" } } }, options);
    const upcoming = await api.query.create({ parentPath: "", title: `dated-${Date.now()}`, fields: { query: `type:todo directory:${dated.path}`, sort: "schedule.next", group: "schedule.next" }, position: "end" }, options);
    await page.goto(addressUrl(upcoming.path));
    const listed = () => page.locator(".group-label, .row .item-title, .row.text-item").evaluateAll((elements) => elements.map((element) => element.classList.contains("group-label") ? element.querySelector(".count")?.previousSibling?.textContent : element.textContent?.trim()));
    await poll(listed).toEqual(["Jan 2, 2099", "Early task", "Feb 3, 2099", "Late task"]);
    await page.getByRole("button", { name: "Expand Early task" }).click();
    await row(page, "Early task").focus();
    await page.keyboard.press("o");
    await editor(page).fill("Note under early");
    await page.keyboard.press("Escape");
    await poll(listed).toEqual(["Jan 2, 2099", "Early task", "Early child", "Note under early", "Feb 3, 2099", "Late task"]);
  });

  test("Document shows an item as content or as a file, the folder stores it, and Undo restores it", async ({ page }) => {
    const folder = await newFolder("display", ["A paragraph"]);
    const plan = await api.file.create({ parentPath: folder.path, name: "plan.md", body: "# Plan\n\n| a | b |\n| - | - |\n| 1 | 2 |\n\n- [x] done\n", position: "end" }, options);
    await api.file.create({ parentPath: folder.path, name: "other.md", body: "# Other\n\nMore text\n", position: "end" }, options);
    const display = async () => (await api.list({ path: folder.path }, options)).display;
    await page.goto(addressUrl(folder.path));

    await page.locator(".row.item", { hasText: "plan.md" }).click({ button: "right" });
    await page.getByRole("menuitem", { name: "Show as content" }).click();
    await expect(page.locator(".content-row table")).toContainText("1");
    await expect(page.locator(".content-row input[type=checkbox]")).toBeChecked();
    await poll(display).toEqual({ items: { "a-paragraph.md": "content", "plan.md": "content" } });

    await page.locator(".content-row h1").click();
    await page.locator("textarea.content-field").press("Control+End");
    await page.keyboard.type("More text");
    await page.keyboard.press("Escape");
    await poll(async () => (await api.fs.read({ path: plan.path }, options)).content).toContain("More text");
    await expect(page.locator(".content-row")).toContainText("More text");
    await undo(page);
    await expect(page.locator(".content-row")).not.toContainText("More text");

    await page.locator(".row.text-item", { hasText: "A paragraph" }).click({ button: "right" });
    await page.getByRole("menuitem", { name: "Show as file" }).click();
    await expect(page.locator(".row.item", { hasText: "a-paragraph.md" })).toBeVisible();
    await undo(page);
    await poll(display).toEqual({ items: { "a-paragraph.md": "content", "plan.md": "content" } });

    await openHeaderMenu(page);
    await page.getByRole("menuitem", { name: "Show Markdown as content here" }).click();
    await expect(page.locator(".content-row")).toHaveCount(2);
    await poll(display).toEqual({ default: "content", items: {} });
    await undo(page);
    await expect(page.locator(".content-row")).toHaveCount(1);
    await poll(display).toEqual({ items: { "a-paragraph.md": "content", "plan.md": "content" } });

    await search(page, "View as List");
    await page.getByRole("button", { name: "View as List" }).click();
    await expect(page.locator(".content-row")).toHaveCount(0);
  });

  test("text is a Markdown file in content mode: it composes, flips, renames, and is a file in List", async ({ page }) => {
    const folder = await newFolder("standard", ["# Plan", "First line"]);
    const names = async () => (await api.list({ path: folder.path }, options)).entries.map((entry) => entry.name);
    const display = async () => (await api.list({ path: folder.path }, options)).display;
    expect(await names()).toEqual(["plan.md", "first-line.md"]);
    await page.goto(addressUrl(folder.path));
    await expect(page.locator(".row.text-item.heading", { hasText: "Plan" })).toBeVisible();

    await page.locator(".row.text-item .text-item-text", { hasText: "First line" }).click();
    await expect(editor(page)).toBeFocused();
    await page.keyboard.press("End");
    await page.keyboard.press("Enter");
    await expect(editor(page)).toHaveValue("");
    await page.keyboard.type("Second line");
    await page.keyboard.press("Escape");
    await poll(names).toEqual(["plan.md", "first-line.md", "second-line.md"]);
    await poll(display).toEqual({ items: { "plan.md": "content", "first-line.md": "content", "second-line.md": "content" } });

    await page.locator(".row.text-item.heading", { hasText: "Plan" }).click({ button: "right" });
    await page.getByRole("menuitem", { name: "Show as file" }).click();
    await expect(page.locator(".row.item", { hasText: "plan.md" })).toBeVisible();
    await undo(page);
    await expect(page.locator(".row.text-item.heading", { hasText: "Plan" })).toBeVisible();

    await page.locator(".row.text-item", { hasText: "Second line" }).click({ button: "right" });
    await page.getByRole("menuitem", { name: "Rename file" }).click();
    await page.locator("input.rename-field").fill("kept.md");
    await page.keyboard.press("Escape");
    await poll(names).toEqual(["plan.md", "first-line.md", "kept.md"]);
    await expect(page.locator(".row.text-item", { hasText: "Second line" })).toBeVisible();

    await page.locator(".row.text-item .text-item-text", { hasText: "Second line" }).click();
    await expect(editor(page)).toBeFocused();
    await page.keyboard.press("End");
    await page.keyboard.press("Shift+Enter");
    await page.keyboard.type("Third line");
    await page.keyboard.press("Escape");
    await expect(page.locator(".content-row")).toContainText("Third line");
    await page.locator(".content-row p").first().click();
    await expect(page.locator("textarea.content-field")).toBeFocused();
    await page.keyboard.press("Control+End");
    await page.keyboard.press("Enter");
    await page.keyboard.type("Fourth line");
    await page.keyboard.press("Escape");
    await poll(async () => (await api.fs.read({ path: `${folder.path}/kept.md` }, options)).content).toMatch(/Third line\n+Fourth line/);
    await poll(names).toEqual(["plan.md", "first-line.md", "kept.md"]);

    await search(page, "View as List");
    await page.getByRole("button", { name: "View as List" }).click();
    await expect(page.locator(".row.item", { hasText: "plan.md" })).toBeVisible();
    await expect(page.locator(".row.item", { hasText: "first-line.md" })).toBeVisible();
    await expect(page.locator(".row.text-item")).toHaveCount(0);
    await search(page, "View as Document");
    await page.getByRole("button", { name: "View as Document" }).click();
  });
});

test.describe("frames", () => {
  test.use({ viewport: { width: 1280, height: 800 }, hasTouch: false, isMobile: false });

  /** Each frame's contents rows, recorded on every animation frame in which they changed: a row is its wrapper element, which a draft and the entry it becomes share (ORI-217). */
  type Shown = { id: number; text: string; glyph: string; dim: number; top: number; editing: boolean };
  const record = () => {
    const ids = new WeakMap<Element, number>();
    let next = 0;
    const frames: Shown[][] = [];
    let last = "";
    const state = window as unknown as { frames: Shown[][]; recording: boolean };
    state.frames = frames;
    state.recording = true;
    const sample = () => {
      if (!state.recording) return;
      const rows = [...document.querySelectorAll(".entry-list .row-with-actions")].map((row) => {
        if (!ids.has(row)) ids.set(row, next++);
        const field = row.querySelector<HTMLInputElement | HTMLTextAreaElement>("textarea, input.rename-field");
        const label = row.querySelector(".item-title, .text-item-text");
        return { id: ids.get(row)!, text: field?.value ?? label?.textContent?.trim() ?? "", glyph: row.querySelector(".glyph")?.className ?? "", dim: Math.min(...[row.querySelector(".glyph"), row].flatMap((shown) => shown ? [Number(getComputedStyle(shown).opacity)] : [1])), top: Math.round(row.getBoundingClientRect().top), editing: field !== null };
      });
      const key = JSON.stringify(rows);
      if (key !== last) frames.push(rows);
      last = key;
      requestAnimationFrame(sample);
    };
    requestAnimationFrame(sample);
  };

  test("a todo keeps one row from its first key to its saved entry, and edited rows show their new text from the frame their editor closes: no row vanishes, changes glyph or moves", async ({ page }) => {
    const folder = await newFolder("frames", ["Groceries"]);
    await api.todo.create({ parentPath: folder.path, title: "Call the bank", position: "end" }, options);
    await api.todo.create({ parentPath: folder.path, title: "Pay rent", position: "end" }, options);
    await page.goto(addressUrl(folder.path));
    const bank = page.locator(".row-with-actions", { hasText: "Call the bank" });
    await expect(bank).toBeVisible();
    await settled(page);
    // Slow writes, so the frames between leaving an editor and the reload that shows its save are drawn.
    for (const write of ["todo/create", "file/create-many", "rename", "fs/write"]) await page.route(`**/api/${write}`, async (route) => { await page.waitForTimeout(300); await route.continue(); });
    await page.evaluate(record);

    await bank.hover();
    await bank.locator("[data-component~='add-control']").click();
    await page.keyboard.type("Buy milk");
    await page.keyboard.press("Enter");
    await page.keyboard.press("Enter");
    await page.keyboard.press("Escape");
    await poll(() => texts(folder.path)).toEqual(["Groceries", "Call the bank", "Buy milk", "", "Pay rent"]);
    await settled(page);
    await page.locator(".row-with-actions", { hasText: "Buy milk" }).locator(".item-title").click();
    await page.keyboard.press("End");
    await page.keyboard.type(" now");
    await page.keyboard.press("Escape");
    await poll(() => texts(folder.path)).toContain("Buy milk now");
    await settled(page);
    await page.locator(".row-with-actions", { hasText: "Groceries" }).locator(".text-item-text").click();
    await expect(editor(page)).toBeFocused();
    await page.keyboard.press("End");
    await page.keyboard.type(" list");
    await page.keyboard.press("Escape");
    await poll(() => texts(folder.path)).toContain("Groceries list");
    await settled(page);
    await page.waitForTimeout(100);
    const frames = await page.evaluate(() => {
      const state = window as unknown as { frames: Shown[][]; recording: boolean };
      state.recording = false;
      return state.frames;
    });

    const at = (frame: Shown[], id: number) => frame.find((row) => row.id === id);
    const ids = [...new Set(frames.flat().map((row) => row.id))];
    for (const id of ids) {
      const shown = frames.map((frame) => at(frame, id) !== undefined);
      const first = shown.indexOf(true);
      const last = shown.lastIndexOf(true);
      expect(shown.slice(first, last + 1), `row ${frames[first]!.find((row) => row.id === id)!.text} vanished and came back`).not.toContain(false);
    }
    const milk = frames.flat().find((row) => row.text === "Buy milk" && !row.editing)!.id;
    const since = frames.findIndex((frame) => at(frame, milk)?.text === "Buy milk" && !at(frame, milk)!.editing);
    const kept = frames.slice(since).map((frame) => at(frame, milk));
    expect(kept, "the todo's row stays from its submission on").not.toContain(undefined);
    expect(new Set(kept.map((row) => row!.glyph)).size, "the todo's glyph never changes").toBe(1);
    expect(new Set(kept.map((row) => row!.dim)).size, "the todo's glyph never dims while its title saves").toBe(1);
    expect(new Set(kept.map((row) => row!.top)).size, "the todo's row never moves").toBe(1);
    /** What a row shows in every frame after its editor's last one. */
    const afterEditor = (rows: Shown[]) => [...new Set(rows.slice(rows.findLastIndex((row) => row.editing) + 1).map((row) => row.text))];
    expect(afterEditor(kept.map((row) => row!)), "after its editor closes the todo shows only its new title").toEqual(["Buy milk now"]);
    const groceries = frames.map((frame) => at(frame, frames[0]![0]!.id)!);
    expect(afterEditor(groceries), "after its editor closes the text shows only its new text").toEqual(["Groceries list"]);
    for (let index = 1; index < frames.length; index++) {
      const [before, after] = [frames[index - 1]!, frames[index]!];
      // Rows move only when one is added or taken away, or retyped, as Enter in an empty todo makes it a text (EDT-06).
      if (before.map((row) => row.id).join() !== after.map((row) => row.id).join() || after.some((row) => row.glyph !== at(before, row.id)!.glyph)) continue;
      for (const row of after) expect(row.top, `row ${row.text} jumped in frame ${index}`).toBe(at(before, row.id)!.top);
    }
  });

  test("a heading draft draws its marker, text and font where the saved heading does (ORI-238)", async ({ page }) => {
    const folder = await newFolder("frames-heading", ["Alpha"]);
    await page.goto(addressUrl(folder.path));
    const alpha = page.locator(".row-with-actions", { hasText: "Alpha" });
    await expect(alpha).toBeVisible();
    await settled(page);
    await alpha.hover();
    await alpha.locator("[data-component~='add-control']").click();
    await page.keyboard.type("## side");
    const draft = page.locator(".row.draft");
    await expect(draft.locator(".heading-marker")).toHaveText("##");
    await expect(editor(page)).toHaveValue("side");
    /** Where a heading row puts its marker and its text, and the row's font, top and height. */
    const laidOut = (row: Locator) => row.evaluate((element) => {
      const marker = element.querySelector(".heading-marker")!.getBoundingClientRect();
      const text = element.querySelector(".text-item-field, .text-item-text")!;
      const font = getComputedStyle(text);
      return { marker: [marker.left, marker.top, marker.width], text: text.getBoundingClientRect().left, font: [font.fontSize, font.fontWeight, font.lineHeight, font.fontFamily], top: element.getBoundingClientRect().top, height: element.getBoundingClientRect().height };
    });
    const drafted = await laidOut(draft);
    await page.keyboard.press("Escape");
    await poll(() => texts(folder.path)).toEqual(["Alpha", "## side"]);
    await settled(page);
    const saved = await laidOut(page.locator(".row.text-item.heading", { hasText: "side" }));
    expect(drafted).toEqual(saved);
  });
});

