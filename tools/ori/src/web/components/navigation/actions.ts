import { useOriStore } from "../../../client/store";
import { isDirectoryItem } from "../../../client/types";
import { startDraftAtTop } from "../../lib/compose";
import { keepKeyboardOpen } from "../../lib/keyboard";
import { useLocation } from "../../lib/location";
import { resolvePaletteTargets } from "../../lib/palette-targets";
import { useSheet } from "../../lib/sheet";

export function openSearch(): void {
  const targets = resolvePaletteTargets();
  keepKeyboardOpen();
  useSheet.getState().open({ kind: "command", targets });
}

/** The New text item action for the open view, or null where nothing can be added. */
export function useAddTextItem(): (() => void) | null {
  const current = useOriStore((state) => state.itemsByPath[state.currentPath]);
  const trash = useLocation((state) => state.view === "trash");
  if (trash || current === undefined || !isDirectoryItem(current) || current.type === "error") return null;
  return () => startDraftAtTop(current.path);
}
