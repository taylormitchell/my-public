import { readdir, readFile, writeFile, lstat } from "node:fs/promises";
import { join, resolve } from "node:path";

/**
 * Remove legacy `childOrder` from typed todo metadata after the directory
 * metadata migration. `order` is the only physical ordering field; a
 * `childOrder` entry is only dropped when it is already in `order` or names a
 * child directory that no longer exists. Dry-run by default; pass --apply.
 */

const SKIP = new Set([".git", "node_modules", "tree", ".ori"]);

async function* metadataFiles(dir: string): AsyncGenerator<string> {
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    if (entry.isSymbolicLink()) continue;
    const path = join(dir, entry.name);
    if (entry.isDirectory()) {
      if (!SKIP.has(entry.name)) yield* metadataFiles(path);
    } else if (entry.name === ".ori.json") {
      yield path;
    }
  }
}

async function main(): Promise<void> {
  const args = process.argv.slice(2);
  const apply = args.includes("--apply");
  const workspace = args.find((arg) => !arg.startsWith("-"));
  if (!workspace) throw new Error("workspace argument is required");
  const root = resolve(workspace);
  let stripped = 0;
  let unsafe = 0;
  for await (const file of metadataFiles(root)) {
    const metadata = JSON.parse(await readFile(file, "utf8")) as Record<string, unknown>;
    if (metadata.type !== "todo" || !Array.isArray(metadata.childOrder)) continue;
    const order = new Set(Array.isArray(metadata.order) ? metadata.order : []);
    const dir = join(file, "..");
    const blocking: string[] = [];
    for (const name of metadata.childOrder) {
      if (typeof name !== "string" || order.has(name)) continue;
      const exists = await lstat(join(dir, name)).then((s) => s.isDirectory(), () => false);
      if (exists) blocking.push(name);
    }
    if (blocking.length > 0) {
      unsafe++;
      console.log(`UNSAFE ${file}: childOrder names children missing from order: ${blocking.join(", ")}`);
      continue;
    }
    delete metadata.childOrder;
    if (apply) await writeFile(file, `${JSON.stringify(metadata, null, 2)}\n`);
    stripped++;
  }
  console.log(`${apply ? "Stripped" : "Would strip"} childOrder from ${stripped} file(s); ${unsafe} unsafe.`);
  if (unsafe > 0) process.exitCode = 2;
}

await main();
