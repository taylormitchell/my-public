import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { isFlatLayout, parseLayout, type Layout } from "../../shared/layout";

const LOCATION_FILE = ".ori/cache/last-location.json";

export async function readLastLocation(root: string): Promise<string | null> {
  try {
    const value: unknown = JSON.parse(
      await readFile(join(root, LOCATION_FILE), "utf8"),
    );
    if (
      typeof value !== "object" ||
      value === null ||
      !("path" in value) ||
      typeof value.path !== "string"
    ) {
      return null;
    }
    return value.path;
  } catch {
    return null;
  }
}

/** The TUI shows Document and List; Cards and Icons fall back to List. */
export async function readLastLayout(root: string): Promise<Layout> {
  try {
    const value: unknown = JSON.parse(await readFile(join(root, LOCATION_FILE), "utf8"));
    const layout = typeof value === "object" && value !== null && "layout" in value ? parseLayout(value.layout) : null;
    return layout && isFlatLayout(layout) ? "list" : "document";
  } catch {
    return "document";
  }
}

export async function writeLastLocation(
  root: string,
  path: string,
  layout: Layout,
): Promise<void> {
  const destination = join(root, LOCATION_FILE);
  const temporary = `${destination}.${process.pid}.tmp`;
  await mkdir(dirname(destination), { recursive: true });
  await writeFile(temporary, `${JSON.stringify({ path, layout }, null, 2)}\n`, "utf8");
  await rename(temporary, destination);
}
