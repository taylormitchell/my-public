import type { RailSegment } from "./types";

export function rowPrefix(depth: number, rails: RailSegment[] = []): string {
  const characters = Array.from({ length: 1 + depth * 2 }, () => " ");
  for (const rail of rails) {
    const column = rail.depth * 2;
    if (column >= characters.length) continue;
    characters[column] = railGlyph(rail.position);
  }
  return characters.join("");
}

export function fileLinePrefix(
  depth: number,
  rails: RailSegment[] = [],
): string {
  const characters = Array.from({ length: fileLineIndentWidth(depth) }, () => " ");
  for (const rail of rails) {
    const column = rail.depth * 2;
    if (column >= characters.length) continue;
    characters[column] = railGlyph(rail.position);
  }
  return characters.join("");
}

export function fileLineIndentWidth(depth: number): number {
  return Math.max(0, depth * 2 - 1);
}

function railGlyph(position: RailSegment["position"]): string {
  switch (position) {
    case "start":
      return "╭";
    case "middle":
      return "│";
    case "end":
      return "└";
    case "single":
      return "─";
  }
}
