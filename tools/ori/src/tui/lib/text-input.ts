import { TextAttributes, type ColorInput } from "@opentui/core";
import { COLORS } from "./theme";

/**
 * Shared styling for the `<input>` renderables ori uses for every inline edit:
 * draft rows, the Location line rename, and the command bar query.
 *
 * The renderable paints its own background, so callers pass the background of
 * the row it sits in to keep the cursor line flush with its surroundings. It is
 * always rendered focused, so the focused colors are the ones that show; the
 * unfocused pair is set to match rather than fall back to the transparent
 * default during the frame where focus is still moving.
 */
export function textInputStyle(
  backgroundColor: ColorInput,
  textColor: ColorInput = COLORS.text,
) {
  return {
    flexGrow: 1,
    backgroundColor,
    focusedBackgroundColor: backgroundColor,
    textColor,
    focusedTextColor: textColor,
    cursorColor: textColor,
    selectionBg: COLORS.border,
    selectionFg: COLORS.selectedText,
    attributes: TextAttributes.BOLD,
  } as const;
}
