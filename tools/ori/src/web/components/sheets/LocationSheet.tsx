import { useOriStore } from "../../../client/store";
import { displayTitle } from "../../../client/types";
import type { LocationLevel } from "../../lib/sheet";
import { FieldBlockView } from "../todos/FieldRows";
import { BottomSheet } from "../ui/BottomSheet";
import { Icon } from "../ui/Icon";

/** The route and, when it crossed a link, where the opened item lives. */
export function LocationSheet({ route, physical, onClose }: { route: LocationLevel[]; physical: LocationLevel[] | null; onClose(): void }) {
  const level = (entry: LocationLevel, depth: number) => (
    <button
      key={entry.key}
      type="button"
      className={`sheet-action location-level${entry.current ? " current" : ""}`}
      style={{ paddingLeft: 10 + depth * 18 }}
      aria-current={entry.current ? "location" : undefined}
      onClick={() => {
        onClose();
        if (!entry.current) entry.run();
      }}
    >
      <Icon name={entry.icon} size={18} />
      <span className="sheet-action-label">{entry.label}</span>
      {entry.current ? <span className="sheet-action-hint">Here</span> : null}
    </button>
  );
  return (
    <BottomSheet title="Location" onClose={onClose}>
      {physical ? <p className="search-panel-section">Via link</p> : null}
      <div className="sheet-section">{route.map(level)}</div>
      {physical ? <>
        <p className="search-panel-section">Where it lives</p>
        <div className="sheet-section">{physical.map(level)}</div>
      </> : null}
    </BottomSheet>
  );
}

/** A phone's view of the opened todo's fields, starting under the grabber. */
export function DetailsSheet({ path, onClose }: { path: string; onClose(): void }) {
  const todo = useOriStore((state) => state.itemsByPath[path]);
  if (!todo) return null;
  return (
    <BottomSheet title={displayTitle(todo)} head={<></>} onClose={onClose}>
      <div className="location-details"><FieldBlockView item={todo} open cursor={false} /></div>
    </BottomSheet>
  );
}
