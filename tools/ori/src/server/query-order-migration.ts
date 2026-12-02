import { queryOrderKey } from "../shared/query-order";

/** Reconstructs the old entry-slot refill before encoding exact positions. */
export function migrateQueryOrder(entryPaths: string[], snapshot: string[], parentPath: string): string[] {
  const entries = new Set(entryPaths);
  const slots = [...new Set(snapshot)];
  const placedEntries = entryPaths.filter((path) => slots.includes(path));
  let index = 0;
  const layout = slots.map((path) => entries.has(path) ? placedEntries[index++]! : path);
  if (!slots.length) return entryPaths.map((path) => queryOrderKey(path, entryPaths));
  for (const [at, path] of entryPaths.entries()) {
    if (slots.includes(path)) continue;
    const previous = entryPaths[at - 1];
    const position = previous === undefined ? -1 : layout.indexOf(previous);
    layout.splice(position + 1, 0, path);
  }
  return layout.map((path) => {
    const slash = path.lastIndexOf("/");
    return (slash === -1 ? "" : path.slice(0, slash)) === parentPath ? path.slice(slash + 1) : `/${path}`;
  });
}
