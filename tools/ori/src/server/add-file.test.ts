import { tmpdir } from "node:os";
import { expect, test } from "bun:test";
import { mkdir, mkdtemp, readFile, readdir, rm } from "node:fs/promises";
import { join } from "node:path";
import { createOriApplication } from "./app";
import { OriItemSchema } from "./contracts";

test("a binary file added to a folder is a plain workspace file of any size, under the first free name", async () => {
  const root = await mkdtemp(join(tmpdir(), "ori-add-binary-"));
  const application = createOriApplication({ root });
  const add = async (name: string, bytes: Uint8Array, parentPath = "trip") =>
    OriItemSchema.parse(await (await application.app.request(`/fs/add?parentPath=${parentPath}&name=${encodeURIComponent(name)}`, { method: "POST", headers: { "content-type": "application/octet-stream" }, body: Buffer.from(bytes) })).json());
  try {
    await mkdir(join(root, "trip"));
    const photo = new Uint8Array(6 * 1024 * 1024).map((_, index) => index % 251);
    const first = await add("photo.png", photo);
    const second = await add("photo.png", Uint8Array.of(1, 2, 3));

    expect(first.path).toBe("trip/photo.png");
    expect(second.path).toBe("trip/photo (2).png");
    expect(Buffer.compare(await readFile(join(root, "trip", "photo.png")), Buffer.from(photo))).toBe(0);
    expect([...(await readFile(join(root, "trip", "photo (2).png")))]).toEqual([1, 2, 3]);
    expect((await readdir(join(root, "trip"))).sort()).toEqual(["photo (2).png", "photo.png"]);
    expect((await application.dependencies.repository.getItem("trip/photo.png"))?.entryKind).toBe("file");
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
