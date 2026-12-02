import { tmpdir } from "node:os";
import { join } from "node:path";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { expect, test } from "bun:test";
import { createOriApplication } from "./app";
import { normalizeLink } from "./search-links";

test("a link normalizes to the page it names", () => {
  const page = "github.com/acme/widgets/issues/123";
  for (const variant of [
    "https://github.com/acme/widgets/issues/123",
    "http://github.com/acme/widgets/issues/123/",
    "https://www.GitHub.com/Acme/widgets/issues/123?foo=bar#issuecomment-1",
    "https://github.com/acme/widgets/issues/123/timeline",
    "github.com/acme/widgets/issues/123",
    "(https://github.com/acme/widgets/issues/123).",
  ]) {
    expect(normalizeLink(variant)?.page).toBe(page);
  }
  expect(normalizeLink("https://github.com/acme/widgets/pull/456/files")?.page).toBe("github.com/acme/widgets/pull/456");
  expect(normalizeLink("https://chat.example.com/archives/C0123456789/p1700000000000000?thread_ts=1&cid=C0")).toMatchObject({
    page: "chat.example.com/archives/c0123456789/p1700000000000000",
    full: "chat.example.com/archives/c0123456789/p1700000000000000?thread_ts=1&cid=c0",
  });
  expect(normalizeLink("opencode://my-pc/session/ses_1/")?.page).toBe("opencode://my-pc/session/ses_1");
  expect(normalizeLink("123")).toBeNull();
  expect(normalizeLink("notes/idea.md")).toBeNull();
});

async function workspace() {
  const root = await mkdtemp(join(tmpdir(), "ori-search-links-"));
  await mkdir(join(root, ".ori"));
  await writeFile(join(root, ".ori", "settings.json"), "{}\n");
  const application = createOriApplication({ root });
  const post = async <T>(path: string, body: unknown): Promise<T> => {
    const response = await application.app.request(path, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    });
    const json = await response.json();
    if (response.status !== 200) throw new Error(`${path} ${response.status}: ${JSON.stringify(json)}`);
    return json as T;
  };
  const search = async (query: string) =>
    (await post<{ items: Array<{ path: string }> }>("/search", { query })).items.map((item) => item.path);
  return { root, post, search, async dispose() { await application.dispose(); await rm(root, { recursive: true, force: true }); } };
}

test("search finds items by the links they hold, ranking a pasted link first", async () => {
  const { root, post, search, dispose } = await workspace();
  try {
    await post("/todo/create", { parentPath: "", title: "Fix the login bug", url: "https://github.com/acme/widgets/issues/123" });
    await post("/todo/create", {
      parentPath: "",
      title: "Land the address PR",
      url: "https://github.com/acme/widgets/pull/456",
      links: ["https://chat.example.com/archives/C0123456789/p1700000000000000 (the thread)"],
    });
    await post("/todo/create", { parentPath: "", title: "Github acme widgets 123 notes" });
    await post("/todo/create", { parentPath: "", title: "Other widgets work", url: "https://github.com/acme/widgets/pull/457" });
    await writeFile(join(root, "design.uri"), "https://docs.google.com/document/d/abc123/edit\n");
    await post("/index/refresh", {});

    const owner = "fix-the-login-bug";
    const address = "land-the-address-pr";
    expect((await search("https://github.com/acme/widgets/issues/123"))[0]).toBe(owner);
    expect((await search("http://github.com/acme/widgets/issues/123/?x=1#top"))[0]).toBe(owner);
    expect((await search("https://github.com/acme/widgets/pull/456/files"))[0]).toBe(address);
    expect(await search("https://github.com/acme/widgets/pull/456/files")).not.toContain("other-widgets-work");
    expect((await search("https://chat.example.com/archives/C0123456789/p1700000000000000?thread_ts=1"))[0]).toBe(address);
    expect(await search("123")).toEqual(expect.arrayContaining([owner, "github-acme-widgets-123-notes"]));
    expect((await search("widgets 456"))[0]).toBe(address);
    expect((await search("widgets#456"))[0]).toBe(address);
    expect(await search("checkout 456")).not.toContain(address);
    expect((await search("https://docs.google.com/document/d/abc123/edit"))[0]).toBe("design.uri");
  } finally {
    await dispose();
  }
});
