import { parseDirectoryText } from "../shared/directory";
import { OriRepositoryError } from "./repository-error";
import type { RustFiles } from "./rust/files";

type HeadingPlacement = { parentPath?: string; relativeTo?: string; position?: string; heading?: string };

/**
 * Fills in the API's default placement: the top of the parent, or directly
 * below `relativeTo` when only an anchor is given. Turns `heading` into a placement directly below that heading, at the top of
 * its section. The heading is named by its text item path or its text, with or
 * without the `#` markers, and must be a direct child of the parent.
 */
export async function resolvePlacement<T extends HeadingPlacement>(
  files: RustFiles,
  input: T,
): Promise<Omit<T, "heading" | "position"> & { position: "top" | "above" | "below" | "end" }> {
  const { heading, position, ...rest } = input;
  if (heading === undefined) {
    const resolved = (position ?? (input.relativeTo === undefined ? "top" : "below")) as "top" | "above" | "below" | "end";
    if ((resolved === "above" || resolved === "below") && input.relativeTo === undefined) {
      throw new OriRepositoryError(`position "${resolved}" needs relativeTo; use "top" or "end" to place without an anchor`);
    }
    return { ...rest, position: resolved };
  }
  if (input.relativeTo !== undefined) throw new OriRepositoryError("Pass heading or relativeTo, not both");
  if (input.position !== undefined && input.position !== "top") {
    throw new OriRepositoryError("heading places at the top of its section; use relativeTo with above or below to place elsewhere");
  }
  const parentPath = input.parentPath ?? "";
  const entries = await files.listChildren(parentPath);
  const headings = entries.flatMap((entry) => {
    if (entry.rawText === null || entry.rawText === undefined) return [];
    const presentation = parseDirectoryText(entry.rawText);
    return presentation.kind === "heading" ? [{ path: entry.path, text: presentation.text }] : [];
  });
  const wanted = heading.trim();
  const byPath = headings.find((entry) => entry.path === wanted);
  const label = parseDirectoryText(wanted);
  const text = (label.kind === "heading" ? label.text : wanted).toLowerCase();
  const matches = byPath ? [byPath] : headings.filter((entry) => entry.text.toLowerCase() === text);
  if (matches.length === 0) {
    const available = headings.map((entry) => entry.text).join(", ") || "none";
    throw new OriRepositoryError(`No heading "${wanted}" in ${parentPath || "."}. Headings: ${available}`);
  }
  if (matches.length > 1) {
    throw new OriRepositoryError(`Heading "${wanted}" is ambiguous in ${parentPath || "."}; pass its text item path: ${matches.map((entry) => entry.path).join(", ")}`);
  }
  return { ...rest, relativeTo: matches[0]!.path, position: "below" as const };
}
