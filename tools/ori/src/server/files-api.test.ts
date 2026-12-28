import { expect, test } from "bun:test";
import { mkdir, mkdtemp, readFile, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createOriServer } from "./http";

test("the files API reads, lists, saves, moves and trashes files, and stays inside the workspace", async () => {
  const home = await mkdtemp(join(tmpdir(), "ori-files-api-"));
  const root = join(home, "my");
  await mkdir(join(root, "trip"), { recursive: true });
  await writeFile(join(home, "secret.txt"), "secret");
  await symlink("../../secret.txt", join(root, "trip", "out.txt"));
  const app = createOriServer({ root });
  const files = (path: string, init?: RequestInit) => app.request(`/api/files/${path}`, init);
  try {
    const page = "trip/list%20%231.html";
    const created = await files(page, { method: "PUT", body: "<p>one</p>" });
    expect([created.status, created.headers.get("Location")]).toEqual([201, `/api/files/${page}`]);
    const read = await files(page);
    expect([read.headers.get("Content-Type"), await read.text()]).toEqual(["text/html; charset=utf-8", "<p>one</p>"]);

    const save = (body: string) => files(page, { method: "PUT", body, headers: { "If-Match": read.headers.get("ETag")! } });
    expect((await save("<p>two</p>")).status).toBe(200);
    expect((await save("<p>lost</p>")).status).toBe(412);
    expect(await readFile(join(root, "trip", "list #1.html"), "utf8")).toBe("<p>two</p>");

    expect((await files("trip/?name=a.bin", { method: "POST", body: Uint8Array.of(0, 255) })).status).toBe(201);
    expect((await files("trip/?name=a.bin", { method: "POST", body: Uint8Array.of(0, 254), headers: { Origin: "https://example.com" } })).status).toBe(403);
    expect((await files("trip/a.bin", { method: "PATCH", body: JSON.stringify({ path: "b.bin" }) })).status).toBe(200);
    expect((await files("b.bin", { method: "DELETE" })).status).toBe(204);
    expect((await files("b.bin")).status).toBe(404);

    expect((await files("trip")).headers.get("Location")).toBe("./trip/");
    expect((await (await files("trip/")).json() as Array<{ name: string; kind: string }>).map(({ name, kind }) => [name, kind]).sort()).toEqual([["list #1.html", "file"], ["out.txt", "link"]]);
    expect((await files("trip/out.txt")).status).toBe(404);
    expect((await files("trip%2F..%2F..%2Fsecret.txt")).status).toBe(400);
  } finally {
    await rm(home, { recursive: true, force: true });
  }
});
