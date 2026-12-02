import { RGBA, type ColorInput, type TerminalColors } from "@opentui/core";

type ColorName =
  | "background"
  | "header"
  | "itemHeader"
  | "panel"
  | "selected"
  | "selectedText"
  | "fileGutter"
  | "fileContent"
  | "text"
  | "bright"
  | "dim"
  | "dimmer"
  | "moss"
  | "amber"
  | "red"
  | "blue"
  | "cyan"
  | "overlay"
  | "border"
  | "inlineLinkBackground";

// Tints of the terminal background, so they follow its light or dark theme.
// They stay transparent until the terminal reports its colors.
const itemHeader = RGBA.fromInts(0, 0, 0, 0);
const fileContent = RGBA.fromInts(0, 0, 0, 0);
const fileGutter = RGBA.fromInts(0, 0, 0, 0);
const TINTS = [
  { color: itemHeader, amount: 0.08 },
  { color: fileContent, amount: 0.08 },
  { color: fileGutter, amount: 0.13 },
];

/**
 * Recolors the tints in place. Renderables hold these RGBA instances, so the
 * next frame picks up the change without a React render.
 */
export function applyTerminalPalette(colors: TerminalColors): void {
  if (!colors.defaultBackground || !colors.defaultForeground) return;
  const background = RGBA.fromHex(colors.defaultBackground);
  const foreground = RGBA.fromHex(colors.defaultForeground);
  for (const { color, amount } of TINTS) {
    color.r = background.r + (foreground.r - background.r) * amount;
    color.g = background.g + (foreground.g - background.g) * amount;
    color.b = background.b + (foreground.b - background.b) * amount;
    color.a = 1;
  }
}

export const COLORS: Record<ColorName, ColorInput> = {
  background: "transparent",
  header: "transparent",
  itemHeader,
  panel: "transparent",
  selected: RGBA.fromIndex(8),
  selectedText: RGBA.fromIndex(15),
  fileContent,
  fileGutter,
  text: RGBA.defaultForeground(),
  bright: RGBA.defaultForeground(),
  dim: RGBA.fromIndex(8),
  dimmer: RGBA.fromIndex(8),
  moss: RGBA.fromIndex(2),
  amber: RGBA.fromIndex(3),
  red: RGBA.fromIndex(1),
  // Bright blue: index 4 is unreadable against dark backgrounds.
  blue: RGBA.fromIndex(12),
  cyan: RGBA.fromIndex(14),
  overlay: RGBA.defaultBackground(),
  border: RGBA.fromIndex(8),
  inlineLinkBackground: RGBA.fromValues(128, 128, 128, 0.18),
};
