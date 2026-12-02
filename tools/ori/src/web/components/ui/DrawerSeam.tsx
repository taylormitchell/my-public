import { Icon } from "./Icon";

/** The invisible edge under a metadata section: hover or focus reveals a divider with a chevron, and a click opens or closes the section. */
export function DrawerSeam({ open, place, onToggle }: { open: boolean; place: "page" | "inline"; onToggle(): void }) {
  const label = open ? "Hide metadata" : "Show metadata";
  return (
    <button type="button" className={`drawer-seam${open ? " open" : ""}`} data-component="metadata-drawer" data-variant={`place:${place} state:${open ? "open" : "closed"}`} data-action="toggle" aria-expanded={open} aria-label={label} title={label} onClick={onToggle}>
      <span className="drawer-seam-line" />
      <Icon name="chevron" size={14} />
    </button>
  );
}
