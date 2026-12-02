import { remoteFilePath } from "./remote-file";

export type ItemDisplay = "content" | "file";

/** What a directory stores: a default for its Markdown files and each item that differs. */
export type DirectoryDisplay = { default?: ItemDisplay; items: Record<string, ItemDisplay> };

/** The kinds of entry that can be flipped; everything else has one way to show. */
export type DisplayKind = "markdown" | "text" | "image";

const TEXT = /\.(txt|text)$/i;
const IMAGE = /\.(png|jpe?g|gif|webp|avif|svg|bmp|ico)$/i;

export const IMAGE_MEDIA_TYPES: Record<string, string> = {
  png: "image/png",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  gif: "image/gif",
  webp: "image/webp",
  avif: "image/avif",
  svg: "image/svg+xml",
  bmp: "image/bmp",
  ico: "image/x-icon",
};

export function displayKind(item: { name: string; type: string; entryKind: string; link?: { uri?: string } | null }): DisplayKind | null {
  if (item.entryKind !== "file" || item.type === "error") return null;
  if (item.type === "link") return IMAGE.test(remoteFilePath(item.link?.uri ?? "") ?? "") ? "image" : null;
  if (item.name.toLowerCase().endsWith(".md")) return "markdown";
  if (TEXT.test(item.name)) return "text";
  return IMAGE.test(item.name) ? "image" : null;
}

function parseItemDisplay(value: unknown): ItemDisplay | undefined {
  return value === "content" || value === "file" ? value : undefined;
}

/** Reads a directory's stored `display`; anything malformed counts as unset, and siblings keep working. */
export function parseDirectoryDisplay(value: unknown): DirectoryDisplay {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return { items: {} };
  const stored = Object.fromEntries(Object.entries(value));
  const items = typeof stored.items === "object" && stored.items !== null && !Array.isArray(stored.items)
    ? Object.entries(stored.items).flatMap(([name, display]) => {
        const parsed = parseItemDisplay(display);
        return parsed ? [[name, parsed] as const] : [];
      })
    : [];
  const fallback = parseItemDisplay(stored.default);
  return { ...(fallback ? { default: fallback } : {}), items: Object.fromEntries(items) };
}

export function defaultDisplay(kind: DisplayKind, display: DirectoryDisplay): ItemDisplay {
  return kind === "markdown" ? display.default ?? "file" : "file";
}

export function resolveDisplay(kind: DisplayKind, name: string, display: DirectoryDisplay): ItemDisplay {
  return display.items[name] ?? defaultDisplay(kind, display);
}

/** The directory with `name` showing as `value`, storing only what differs from its default. */
export function placeDisplay(display: DirectoryDisplay, kind: DisplayKind, name: string, value: ItemDisplay): DirectoryDisplay {
  const { [name]: _, ...items } = display.items;
  return { ...display, items: value === defaultDisplay(kind, display) ? items : { ...items, [name]: value } };
}

/** The directory's default for Markdown files; overrides it now equals are no longer differences. */
export function placeDefaultDisplay(display: DirectoryDisplay, value: ItemDisplay): DirectoryDisplay {
  const items = Object.fromEntries(Object.entries(display.items).filter(([name, item]) => !(name.toLowerCase().endsWith(".md") && item === value)));
  const { default: _, ...rest } = display;
  return { ...rest, ...(value === "content" ? { default: value } : {}), items };
}

export function withDirectoryDisplay<Metadata extends Record<string, unknown>>(metadata: Metadata, display: DirectoryDisplay): Record<string, unknown> {
  const { display: _, ...rest } = metadata;
  const hasItems = Object.keys(display.items).length > 0;
  if (!display.default && !hasItems) return rest;
  return { ...rest, display: { ...(display.default ? { default: display.default } : {}), ...(hasItems ? { items: display.items } : {}) } };
}

export function entryDisplay(metadata: Record<string, unknown>, name: string): ItemDisplay | null {
  return parseDirectoryDisplay(metadata.display).items[name] ?? null;
}

/** Sets or clears one entry's override as it stands, the way an order entry travels: unchanged, even where it now equals the default, so Undo returns it exactly. */
export function withEntryDisplay(metadata: Record<string, unknown>, name: string, value: ItemDisplay | null): Record<string, unknown> {
  const display = parseDirectoryDisplay(metadata.display);
  if ((display.items[name] ?? null) === value) return metadata;
  const { [name]: _, ...items } = display.items;
  return withDirectoryDisplay(metadata, { ...display, items: value ? { ...items, [name]: value } : items });
}

export function renameEntryDisplay(metadata: Record<string, unknown>, from: string, to: string): Record<string, unknown> {
  const value = entryDisplay(metadata, from);
  return value ? withEntryDisplay(withEntryDisplay(metadata, from, null), to, value) : metadata;
}
