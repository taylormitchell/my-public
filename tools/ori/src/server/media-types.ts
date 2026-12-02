import { extname } from "node:path";
import { IMAGE_MEDIA_TYPES } from "../shared/item-display";

const RAW_MEDIA_TYPES: Record<string, string> = {
  ...Object.fromEntries(Object.entries(IMAGE_MEDIA_TYPES).map(([extension, type]) => [`.${extension}`, type])),
  ".html": "text/html; charset=utf-8",
  ".htm": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json",
  ".txt": "text/plain; charset=utf-8",
  ".md": "text/plain; charset=utf-8",
  ".wasm": "application/wasm",
  ".woff": "font/woff",
  ".woff2": "font/woff2",
  ".mp3": "audio/mpeg",
  ".mp4": "video/mp4",
  ".m4a": "audio/mp4",
  ".pdf": "application/pdf",
  ".wav": "audio/wav",
  ".ogg": "audio/ogg",
  ".mov": "video/quicktime",
  ".webm": "video/webm",
  ".heic": "image/heic",
  ".heif": "image/heif",
  ".zip": "application/zip",
  ".csv": "text/csv; charset=utf-8",
  ".yaml": "text/plain; charset=utf-8",
  ".yml": "text/plain; charset=utf-8",
};

/** The media type a file is served with, from its name. */
export function rawMediaType(name: string): string {
  return RAW_MEDIA_TYPES[extname(name).toLowerCase()] ?? "application/octet-stream";
}

/** The extensions Ori shows and edits as text (the engine's `TEXT_EXTENSIONS`). */
const TEXT_EXTENSIONS = new Set(["", ".c", ".conf", ".cpp", ".css", ".csv", ".block", ".go", ".h", ".html", ".ini", ".java", ".js", ".json", ".jsx", ".link", ".md", ".mts", ".py", ".rs", ".sh", ".sql", ".toml", ".ts", ".tsx", ".txt", ".uri", ".xml", ".yaml", ".yml"]);

/** Whether a file with this name is text Ori can show and edit as text. */
export function isEditableTextName(name: string): boolean {
  const dot = name.lastIndexOf(".");
  return TEXT_EXTENSIONS.has(dot <= 0 ? "" : name.slice(dot).toLowerCase());
}
