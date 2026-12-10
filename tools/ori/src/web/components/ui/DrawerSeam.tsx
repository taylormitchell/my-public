import type { Node } from "../../../client/screen-types";
import { stamp } from "../entries/ScreenRow";
import { Icon } from "./Icon";

/** The invisible edge under a metadata section: hover or focus reveals a divider with a chevron, and a click opens or closes the section. `node` stamps it from the screen tree; the page header, which the tree does not yet draw, passes none. */
export function DrawerSeam({ open, place, onToggle, node }: { open: boolean; place: "page" | "inline"; onToggle(): void; node?: Node }) {
  const label = open ? "Hide metadata" : "Show metadata";
  const marks = node ? stamp(node) : { "data-component": "metadata-drawer", "data-variant": `place:${place} state:${open ? "open" : "closed"}`, "data-action": "toggle" };
  return (
    <button type="button" className={`drawer-seam${open ? " open" : ""}`} {...marks} aria-expanded={open} aria-label={label} title={label} onClick={onToggle}>
      <span className="drawer-seam-line" />
      <Icon name="chevron" size={14} />
    </button>
  );
}
