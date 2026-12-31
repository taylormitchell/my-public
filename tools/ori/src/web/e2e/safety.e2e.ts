import { expect, poll, test, type Page, type Route } from "./fixtures";
import { addressUrl } from "../../shared/address";
import { activate, api, editText, textItemRow, entryRow, menuItem, newFolder, openHeaderMenu, openRowMenu, options, paths, redo, search, selectRow, tapAction, texts, undo } from "./helpers";

const editor = (page: Page) => page.locator("textarea.text-item-field");
const recover = (page: Page) => page.getByRole("button", { name: "Recover draft" });

test("an unfinished draft comes back after a reload only when the user asks for it", async ({ page }) => {
  const dir = await newFolder("recover");
  const created = await api.file.createMany({ parentPath: dir.path, texts: ["Original"], position: "end" }, options);
  const textItemPath = created.items[0]!.path;
  const file = await api.file.create({ parentPath: dir.path, name: "plan.md", body: "original\r\n", position: "end" }, options);

  await page.goto(addressUrl(dir.path));
  await editText(textItemRow(page, dir.path, textItemPath));
  await editor(page).fill("Recovered text item");
  await page.reload();
  await expect(recover(page)).toBeVisible();
  expect((await api.fs.read({ path: textItemPath }, options)).content).toBe("Original\n");
  await recover(page).tap();
  await expect(editor(page)).toHaveValue("Recovered text item");
  await expect(editor(page)).toBeFocused();
  await page.keyboard.press("Escape");
  await poll(async () => (await api.fs.read({ path: textItemPath }, options)).content).toBe("Recovered text item\n");

  await page.getByRole("button", { name: "New item" }).tap();
  await editor(page).fill("typed but unsaved");
  await page.reload();
  await recover(page).tap();
  await expect(editor(page)).toHaveValue("typed but unsaved");
  await page.keyboard.press("Escape");
  await poll(() => texts(dir.path)).toEqual(["typed but unsaved", "Recovered text item", "plan.md"]);

  await page.goto(addressUrl(dir.path));
  await expect(page.getByRole("button", { name: "plan.md", exact: true })).toBeVisible();
  await openHeaderMenu(page);
  await tapAction(page, "Rename");
  await page.locator("input.page-title-field").fill("recovered-name");
  await page.reload();
  await expect(page.getByRole("button", { name: "plan.md", exact: true })).toBeVisible();
  await openHeaderMenu(page);
  await tapAction(page, "Rename");
  await recover(page).tap();
  await expect(page.locator("input.page-title-field")).toHaveValue("recovered-name");
  await page.keyboard.press("Escape");
  await poll(() => paths("")).toContain("recovered-name");
});

test("edits that collide with outside changes keep the user's text until they choose", async ({ page }) => {
  const dir = await newFolder("conflicts", ["Local", ""]);
  const [local, blank] = (await api.list({ path: dir.path }, options)).entries;
  const failures: string[] = [];
  await page.goto(addressUrl(dir.path));

  await editText(textItemRow(page, dir.path, local!.path));
  await editor(page).fill("Mine");
  await api.fs.write({ path: local!.path, content: "Remote\n" }, options);
  await page.keyboard.press("Escape");
  await expect(page.locator(".row.text-item.editing [role=alert]")).toContainText("changed");
  expect((await api.fs.read({ path: local!.path }, options)).content).toBe("Remote\n");
  await page.getByRole("button", { name: "Replace with mine" }).tap();
  await expect(editor(page)).toHaveCount(0);
  await poll(async () => (await api.fs.read({ path: local!.path }, options)).content).toBe("Mine\n");

  await editText(textItemRow(page, dir.path, blank!.path));
  await editor(page).pressSequentially("/fol");
  await page.keyboard.press("Enter");
  await editor(page).fill("Trip Ideas");
  await api.fs.write({ path: blank!.path, content: " \n" }, options);
  await page.keyboard.press("Escape");
  const pending = page.locator(".row.draft", { hasText: "Trip Ideas" });
  await expect(pending).toContainText("Trip Ideas");
  await expect(pending.getByRole("button", { name: "Retry", exact: true })).toBeVisible();
  expect(await paths(dir.path)).toEqual([local!.path, blank!.path]);
  const retried = page.waitForResponse((response) => response.url().endsWith("/api/file/replace-blank") && response.request().method() === "POST");
  await pending.getByRole("button", { name: "Retry", exact: true }).tap();
  expect((await retried).status()).toBe(409);
  await expect(pending).toContainText("Trip Ideas");
  expect((await api.fs.read({ path: blank!.path }, options)).content).toBe(" \n");

  const fresh = await newFolder("failed-create");
  let attempts = 0;
  await page.route("**/api/file/create-many", async (route: Route) => {
    attempts++;
    if (attempts === 1) { failures.push(route.request().url()); await route.abort(); } else await route.continue();
  });
  await page.goto(addressUrl(fresh.path));
  await page.getByRole("button", { name: "New item" }).tap();
  await editor(page).fill("first");
  await page.keyboard.press("Enter");
  await editor(page).fill("second");
  await page.keyboard.press("Escape");
  await expect(page.getByRole("button", { name: "Retry", exact: true })).toBeVisible();
  expect(await paths(fresh.path)).toEqual([]);
  await page.getByRole("button", { name: "Retry", exact: true }).tap();
  await poll(() => texts(fresh.path)).toEqual(["first", "second"]);
  expect(failures).toHaveLength(1);

  const draft = await api.file.create({ parentPath: fresh.path, name: "draft.md", body: "original\n", position: "end" }, options);
  await page.goto(addressUrl(draft.path));
  await page.getByRole("button", { name: "Edit", exact: true }).tap();
  const fileSource = page.getByRole("textbox", { name: "File source" });
  await expect(fileSource).toHaveValue("original\n");
  let heldRead: { route: Route; response: Awaited<ReturnType<Route["fetch"]>> } | null = null;
  let holding = true;
  await page.route("**/api/fs/read", async (route) => {
    const body: unknown = route.request().postDataJSON();
    if (holding && typeof body === "object" && body !== null && Reflect.get(body, "path") === draft.path) {
      holding = false;
      heldRead = { route, response: await route.fetch() };
      return;
    }
    await route.continue();
  });
  await api.file.createMany({ parentPath: fresh.path, texts: ["Elsewhere"], position: "end" }, options);
  await poll(() => heldRead !== null, { timeout: 10_000, whileRequestHeld: true }).toBe(true);
  await fileSource.fill("edited\n");
  await fileSource.press("ControlOrMeta+s");
  await poll(async () => (await api.fs.read({ path: draft.path }, options)).content, { whileRequestHeld: true }).toBe("edited\n");
  const stale = heldRead as { route: Route; response: Awaited<ReturnType<Route["fetch"]>> } | null;
  await stale!.route.fulfill({ response: stale!.response });
  await expect(fileSource).toHaveValue("edited\n");
  await fileSource.fill("edited twice\n");
  await poll(async () => (await api.fs.read({ path: draft.path }, options)).content).toBe("edited twice\n");
  await expect(page.getByRole("alert")).toHaveCount(0);
});

test("a file saves itself: its page and other open pages show each edit, both sides of an outside change stay, and offline typing is kept", async ({ page, context }) => {
  const dir = await newFolder("autosave");
  const file = await api.file.create({ parentPath: dir.path, name: "note.md", body: "one\r\n\r\ntwo\r\n", position: "end" }, options);
  const stored = async () => (await api.fs.read({ path: file.path }, options)).content;
  const other = await context.newPage();
  await other.goto(addressUrl(file.path));
  await page.goto(addressUrl(file.path));
  await page.bringToFront();
  const source = page.getByRole("textbox", { name: "File source" });
  const edit = page.getByRole("button", { name: "Edit", exact: true });
  const rendered = page.locator(".md-view");

  // A slow connection: what was typed shows at once, and typing goes on during the save.
  await page.route("**/api/fs/write", async (route) => { await new Promise((done) => setTimeout(done, 700)); await route.continue(); });
  await edit.tap();
  await source.press("ControlOrMeta+End");
  await page.keyboard.type("three");
  await page.keyboard.press("Escape");
  await expect(rendered).toContainText("three", { timeout: 300 });
  await edit.tap();
  await source.press("ControlOrMeta+End");
  await page.keyboard.type(" four", { delay: 150 });
  await expect(source).toHaveValue("one\n\ntwo\nthree four");
  await poll(stored, { timeout: 8_000 }).toBe("one\r\n\r\ntwo\r\nthree four");
  await expect(other.locator(".md-view")).toContainText("three four");
  await expect(page.locator(".draft-notice, .file-toolbar")).toHaveCount(0);

  // A change from elsewhere joins the typing without moving the caret, and Undo takes back only the typing.
  await page.keyboard.type("!");
  await api.fs.write({ path: file.path, content: "ONE\r\n\r\ntwo\r\nthree four" }, options);
  await poll(stored, { timeout: 8_000 }).toBe("ONE\r\n\r\ntwo\r\nthree four!");
  await expect(source).toHaveValue("ONE\n\ntwo\nthree four!");
  await page.keyboard.type("?");
  await expect(source).toHaveValue("ONE\n\ntwo\nthree four!?");
  await page.keyboard.press("Escape");
  await poll(stored).toBe("ONE\r\n\r\ntwo\r\nthree four!?");

  // Several saves of one editing are one undo step.
  await page.keyboard.press("ControlOrMeta+z");
  await poll(stored).toBe("ONE\r\n\r\ntwo\r\nthree four");
  await expect(rendered).toContainText("three four");
  await expect(rendered).not.toContainText("!");

  // Without a connection the typing is kept over a reload, and saved once there is one.
  await page.unroute("**/api/fs/write");
  await page.route("**/api/fs/write", (route) => route.abort());
  await edit.tap();
  await source.press("ControlOrMeta+End");
  await page.keyboard.type(" offline");
  await page.keyboard.press("ControlOrMeta+s");
  await expect(page.getByRole("alert").first()).toContainText("Not saved yet");
  await page.reload();
  await expect(rendered).toContainText("offline");
  expect(await stored()).not.toContain("offline");
  await page.unroute("**/api/fs/write");
  await poll(stored).toBe("ONE\r\n\r\ntwo\r\nthree four offline");
  await expect(page.getByRole("alert")).toHaveCount(0);
  expect(await page.evaluate(() => Object.keys(localStorage).filter((key) => key.startsWith("ori:file-draft")))).toEqual([]);

  // A running page shows the text it was just given.
  const html = await api.file.create({ parentPath: dir.path, name: "page.html", body: "<p>before</p>", position: "end" }, options);
  await page.goto(addressUrl(html.path));
  await edit.tap();
  await source.press("ControlOrMeta+a");
  await page.keyboard.type("after");
  await page.keyboard.press("Escape");
  await expect(page.frameLocator("iframe.html-view").locator("body")).toHaveText("after");
  await other.close();
});

test("undo and redo restore the same entries with the same identities", async ({ page, context }) => {
  const dir = await newFolder("history");
  await page.goto(addressUrl(dir.path));
  await page.getByRole("button", { name: "New item" }).tap();
  await editor(page).fill("Undo identity");
  await page.keyboard.press("Escape");
  await poll(() => texts(dir.path)).toEqual(["Undo identity"]);
  const [made] = await paths(dir.path);
  await undo(page);
  await poll(() => paths(dir.path)).toEqual([]);
  await redo(page);
  await poll(() => paths(dir.path)).toEqual([made]);
  await page.keyboard.press("Control+z");
  await poll(() => paths(dir.path)).toEqual([]);
  await page.keyboard.press("Control+Shift+z");
  await poll(() => paths(dir.path)).toEqual([made]);

  const blank = await newFolder("replace", [""]);
  const blankPath = (await paths(blank.path))[0]!;
  await page.goto(addressUrl(blank.path));
  await editText(textItemRow(page, blank.path, blankPath));
  await editor(page).pressSequentially("/fil");
  await page.keyboard.press("Enter");
  await expect(editor(page)).toHaveAttribute("placeholder", "File name");
  await editor(page).fill("agenda.txt");
  await page.keyboard.press("Escape");
  await poll(() => paths(blank.path)).toEqual([`${blank.path}/agenda.txt`]);
  await openHeaderMenu(page);
  await page.getByRole("dialog").getByRole("button", { name: "Undo Replace blank text item", exact: true }).tap();
  await poll(() => paths(blank.path)).toEqual([blankPath]);
  await openHeaderMenu(page);
  await tapAction(page, "Redo Replace blank text item");
  await poll(() => paths(blank.path)).toEqual([`${blank.path}/agenda.txt`]);

  const source = await newFolder("cut-source");
  const destination = await newFolder("cut-destination");
  const first = await api.todo.create({ parentPath: source.path, title: "First cut", position: "end" }, options);
  const middle = await api.todo.create({ parentPath: source.path, title: "Middle keep", position: "end" }, options);
  const last = await api.todo.create({ parentPath: source.path, title: "Last cut", position: "end" }, options);
  const ids = await Promise.all([first, last].map(async (todo) => (await api.todo.get({ path: todo.path }, options)).id));
  const movedPaths = [first, last].map((todo) => `${destination.path}/${todo.path.split("/").at(-1)}`);
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await page.goto(addressUrl(source.path));
  await selectRow(entryRow(page, first.path));
  await entryRow(page, last.path).locator(".row-with-actions-main").tap();
  const bar = page.getByRole("toolbar", { name: "Selection actions" });
  await expect(bar).toContainText("2 selected");
  await bar.getByRole("button", { name: "More" }).tap();
  await tapAction(page, "Cut");
  await poll(() => paths(source.path)).toEqual([middle.path]);
  await search(page, destination.name);
  await page.getByRole("button", { name: new RegExp(destination.name) }).tap();
  await openHeaderMenu(page);
  await tapAction(page, "Paste inside", "Paste");
  await poll(() => paths(destination.path)).toEqual(movedPaths);
  expect(await Promise.all(movedPaths.map(async (path) => (await api.todo.get({ path }, options)).id))).toEqual(ids);

  await undo(page);
  await poll(() => paths(destination.path)).toEqual([]);
  await undo(page);
  await poll(() => paths(source.path)).toEqual([first.path, middle.path, last.path]);
  expect(await Promise.all([first, last].map(async (todo) => (await api.todo.get({ path: todo.path }, options)).id))).toEqual(ids);
  await redo(page);
  await poll(() => paths(source.path)).toEqual([middle.path]);
  await redo(page);
  await poll(() => paths(destination.path)).toEqual(movedPaths);
  expect(await Promise.all(movedPaths.map(async (path) => (await api.todo.get({ path }, options)).id))).toEqual(ids);
});

test("Delete is instant and reversible, and Trash can restore or permanently delete", async ({ page }) => {
  const dir = await newFolder("remove", ["Immediate removal", "Keep in place", "Rejected removal", "Trash preview text"]);
  const [immediate, keep, rejected, trashed] = (await api.list({ path: dir.path }, options)).entries.map((entry) => entry.path) as [string, string, string, string];
  const listed = () => page.locator(".row-with-actions[data-entry-path]").evaluateAll((rows) => rows.map((row) => row.getAttribute("data-entry-path")));
  await page.goto(addressUrl(dir.path));

  async function removeHeld(path: string, rejection = false) {
    await openRowMenu(entryRow(page, path));
    const held: Route[] = [];
    let removal: Route | undefined;
    let holding = true;
    await page.route("**/api/get", (route) => holding ? void held.push(route) : route.continue());
    await page.route("**/api/view/remove", (route) => holding ? void (removal = route) : route.continue());
    await page.evaluate((path) => {
      document.addEventListener("click", () => requestAnimationFrame(() => {
        document.documentElement.dataset.removeFrame = String(document.querySelectorAll(`.row-with-actions[data-entry-path="${CSS.escape(path)}"]`).length);
      }), { once: true });
    }, path);
    await tapAction(page, "Remove (Delete item)");
    await expect(page.locator("html")).toHaveAttribute("data-remove-frame", "0");
    await poll(() => Boolean(removal), { whileRequestHeld: true }).toBe(true);
    expect(await paths(dir.path)).toContain(path);
    holding = false;
    await Promise.all(held.map(async (route) => route.fulfill({ response: await route.fetch() })));
    if (rejection) await removal!.fulfill({ status: 400, json: { error: "Removal rejected for this entry" } });
    else await removal!.fulfill({ response: await removal!.fetch() });
    await page.unroute("**/api/get");
    await page.unroute("**/api/view/remove");
  }

  await removeHeld(immediate);
  await poll(() => paths(dir.path)).not.toContain(immediate);
  await undo(page);
  await expect(entryRow(page, immediate)).toBeVisible();
  expect(await paths(dir.path)).toEqual([immediate, keep, rejected, trashed]);

  await removeHeld(rejected, true);
  await expect(entryRow(page, rejected)).toBeVisible();
  await expect(page.getByText("Removal rejected for this entry", { exact: true }).first()).toBeVisible();
  expect(await listed()).toEqual([immediate, keep, rejected, trashed]);

  await openRowMenu(entryRow(page, trashed));
  await tapAction(page, "Remove (Delete item)");
  await poll(() => paths(dir.path)).not.toContain(trashed);
  await search(page, "Open trash");
  await page.getByRole("button", { name: "Open trash" }).tap();
  await poll(() => new URL(page.url()).searchParams.get("view")).toBe("trash");
  const trashRow = page.locator(".trash-row").filter({ hasText: trashed });
  await trashRow.locator(".trash-row-main").tap();
  await expect(page.getByRole("dialog", { name: `Preview ${trashed.split("/").at(-1)}` })).toContainText("Trash preview text");
  await page.keyboard.press("Escape");
  await openRowMenu(trashRow);
  await page.getByRole("dialog", { name: trashed.split("/").at(-1) }).getByRole("button", { name: "Restore" }).tap();
  await poll(() => paths(dir.path)).toContain(trashed);
  expect((await api.fs.read({ path: trashed }, options)).content).toBe("Trash preview text\n");

  await page.goto(addressUrl(dir.path));
  await openRowMenu(entryRow(page, trashed));
  await tapAction(page, "Remove (Delete item)");
  await poll(() => paths(dir.path)).not.toContain(trashed);
  await search(page, "Open trash");
  await page.getByRole("button", { name: "Open trash" }).tap();
  await openRowMenu(page.locator(".trash-row").filter({ hasText: trashed }));
  await tapAction(page, "Delete permanently");
  const confirmation = page.getByRole("dialog", { name: "Delete permanently" });
  await expect(confirmation).toContainText(`/${trashed}`);
  await expect(confirmation.getByRole("button", { name: "Cancel" })).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(page.locator(".trash-row").filter({ hasText: trashed })).toBeVisible();
  await openRowMenu(page.locator(".trash-row").filter({ hasText: trashed }));
  await tapAction(page, "Delete permanently");
  await page.getByRole("dialog", { name: "Delete permanently" }).getByRole("button", { name: "Delete permanently" }).tap();
  await poll(async () => (await api.trash.list(options)).entries.some((entry) => entry.originalPath === trashed)).toBe(false);
});

test("Remove takes a row that lives elsewhere off the page and never touches its item; Delete and dd act on the item itself", async ({ page }) => {
  const dir = await newFolder("membership");
  const source = await api.directory.create({ parentPath: dir.path, title: "source", position: "end" }, options);
  const yesterday = new Date(Date.now() - 86_400_000).toLocaleDateString("en-CA");
  const due = await api.todo.create({ parentPath: source.path, title: "Due chore", position: "end" }, options);
  await api.todo.update({ path: due.path, patch: { schedule: { from: yesterday, by: yesterday } } }, options);
  const other = await api.todo.create({ parentPath: source.path, title: "Other due chore", position: "end" }, options);
  await api.todo.update({ path: other.path, patch: { schedule: { from: yesterday, by: yesterday } } }, options);
  const old = await api.todo.create({ parentPath: source.path, title: "Old chore", position: "end" }, options);
  const sub = await api.todo.create({ parentPath: old.path, title: "Sub chore", position: "end" }, options);
  const today = await api.query.create({ parentPath: dir.path, title: "today", fields: { query: `type:todo directory:${source.path} due<=today -status:done` }, position: "end" }, options);
  const recent = await api.query.create({ parentPath: dir.path, title: "recent", fields: { query: `type:todo directory:${source.path} -status:done` }, position: "end" }, options);
  const links = await api.directory.create({ parentPath: dir.path, title: "links", position: "end" }, options);
  await api.symlink.create({ parentPath: links.path, targetPath: old.path, name: "old", position: "end" }, options);
  const live = page.locator('.visually-hidden[role="status"]');
  const row = (text: string) => page.locator(".row[data-row-key]").filter({ has: page.getByText(text, { exact: true }) });
  const focus = async (text: string) => {
    await expect(row(text)).toBeVisible();
    await row(text).evaluate((element: HTMLElement) => { element.tabIndex = 0; element.focus(); });
    await expect(row(text)).toBeFocused();
  };
  const lives = async () => paths(source.path);
  const by = async (path: string) => (await api.todo.get({ path }, options)).schedule?.by;

  await page.goto(addressUrl(today.path));
  await focus("Due chore");
  await page.keyboard.press("d");
  await page.keyboard.press("d");
  await poll(() => by(due.path)).not.toBe(yesterday);
  await expect(live).toContainText("Paste places a link");
  expect(await lives()).toEqual(expect.arrayContaining([due.path, other.path, old.path]));
  await focus("Other due chore");
  await page.keyboard.press("ControlOrMeta+Backspace");
  await poll(lives).not.toContain(other.path);
  await undo(page);
  await poll(lives).toContain(other.path);

  await page.goto(addressUrl(recent.path));
  await expect(live).toContainText("Opened");
  await focus("Old chore");
  await page.keyboard.press("Backspace");
  await expect(live).toContainText("Can't remove Old chore here");
  await page.keyboard.press("ArrowRight");
  await focus("Sub chore");
  await page.keyboard.press("Backspace");
  await expect(live).toContainText("Can't remove Sub chore here");
  expect(await paths(old.path)).toContain(sub.path);
  await page.keyboard.press("ControlOrMeta+Backspace");
  await poll(() => paths(old.path)).not.toContain(sub.path);
  await focus("Old chore");
  await page.keyboard.press("d");
  await page.keyboard.press("d");
  await poll(lives).not.toContain(old.path);
  await undo(page);
  await poll(lives).toContain(old.path);

  await page.goto(addressUrl(links.path));
  await focus("Old chore");
  await page.keyboard.press("ControlOrMeta+Backspace");
  await poll(() => paths(links.path)).toEqual([]);
  expect(await lives()).toContain(old.path);

  await page.goto(addressUrl(source.path));
  await focus("Old chore");
  await page.keyboard.press("ControlOrMeta+Backspace");
  await poll(lives).not.toContain(old.path);
});
