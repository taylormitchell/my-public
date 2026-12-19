import type { Node } from "../../../client/screen-types";
import { stamp } from "../entries/ScreenRow";
import { Icon } from "./Icon";

/** The invisible edge under a metadata section: hover or focus reveals a divider with a chevron, and a click opens or closes the section. The screen tree's drawer `node` stamps it. PA-49: web desktop opens and closes a todo's metadata section from this hover-only seam under it; web phone keeps its details sheet (ORI-150). Reason: a hover control costs no space. */
export function DrawerSeam({ open, onToggle, node }: { open: boolean; onToggle(): void; node: Node }) {
  const label = open ? "Hide metadata" : "Show metadata";
  return (
    <button type="button" className={`drawer-seam${open ? " open" : ""}`} {...stamp(node)} aria-expanded={open} aria-label={label} title={label} onClick={onToggle}>
      <span className="drawer-seam-line" />
      <Icon name="chevron" size={14} />
    </button>
  );
}
