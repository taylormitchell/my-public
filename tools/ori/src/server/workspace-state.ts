import { mkdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { acquireIndexWriteLock } from "./index-lock";

export async function withWorkspaceStateWrite<T>(root: string, write: () => Promise<T>): Promise<T> {
  const lock = await acquireIndexWriteLock(join(root, ".ori/cache/state-write.sqlite"));
  try {
    const result = await write();
    lock.commit();
    return result;
  } catch (error) {
    lock.rollback();
    throw error;
  }
}

export async function readWorkspaceJson(root: string, path: string): Promise<unknown> {
  try {
    return JSON.parse(await readFile(join(root, path), "utf8"));
  } catch (error) {
    if (error instanceof Error && Reflect.get(error, "code") === "ENOENT") return {};
    throw error;
  }
}

export async function writeWorkspaceJson(root: string, path: string, value: unknown): Promise<void> {
  const destination = join(root, path);
  await mkdir(dirname(destination), { recursive: true });
  const temporary = `${destination}.${crypto.randomUUID()}.tmp`;
  try {
    await writeFile(temporary, `${JSON.stringify(value, null, 2)}\n`);
    await rename(temporary, destination);
  } finally {
    await rm(temporary, { force: true });
  }
}
