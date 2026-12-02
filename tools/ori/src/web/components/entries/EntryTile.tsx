import { useEffect, useRef, type MouseEvent } from "react";
import { runRowAction } from "../../lib/actions";
import { useOriStore } from "../../../client/store";
import { displayTitle, isDirectoryItem, type OriItem } from "../../../client/types";
import { hasQuerySource } from "../../../shared/directory";
import { displayKind } from "../../../shared/item-display";
import { store } from "../../lib/api";
import { useCompose } from "../../lib/compose";
import { useDesktop } from "../../lib/desktop";
import { canOpenRow, canRenameRow, renameValue } from "../../lib/item";
import { keepKeyboardOpen } from "../../lib/keyboard";
import { remoteFilePath } from "../../../shared/remote-file";
import { ItemImage } from "../ui/ItemImage";
import type { ItemRow } from "../../../client/rows";
import { tilePreview } from "../../lib/tile-preview";
import { Icon } from "../ui/Icon";
import { caretFromPoint } from "./InlineText";
import { clickedTitleText, ItemGlyph, ItemMeta, PhoneChips } from "./ItemRowView";
import { RenameField } from "./RenameField";
import { draftInsertion } from "../../lib/row-actions";
import { RowGutter } from "./RowGutter";

const NON_SURFACE = "button, a, input, [role=link], [data-no-select]";

/** What a card's preview needs is read only once the card is near the screen. */
function useLoadWhenVisible(item: OriItem, needed: boolean) {
  const element = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const tile = element.current;
    if (!tile || !needed) return;
    const observer = new IntersectionObserver((entries) => {
      if (!entries.some((entry) => entry.isIntersecting)) return;
      observer.disconnect();
      void store.getState().loadExpansion(item.path);
    }, { rootMargin: "200px" });
    observer.observe(tile);
    return () => observer.disconnect();
  }, [item.path, needed]);
  return element;
}

/** An entry as a cell of a grid. Its title edits and its icon opens, as on a row, and the rest of the tile opens. */
export function ItemTile({ row }: { row: ItemRow }) {
  const caret = useCompose((state) => (state.editing?.key === row.key ? state.editing.caret : null));
  const cards = useOriStore((state) => state.layout === "cards");
  const preview = useOriStore((state) => cards ? tilePreview(state, row.item) : null);
  const desktop = useDesktop();
  const item = row.item;
  const image = displayKind(item) === "image";
  const element = useLoadWhenVisible(item, cards && !image && preview === null && (item.entryKind === "file" || (isDirectoryItem(item) && !hasQuerySource(item))));
  const title = displayTitle(item);
  const deferred = row.todo?.deferred ?? false;
  const editable = canRenameRow(row) && (desktop || item.type === "todo");
  const openable = canOpenRow(row);
  const startEditing = (event: MouseEvent) => {
    event.stopPropagation();
    if (desktop && !clickedTitleText(event)) {
      if (openable) void runRowAction("item.open", [row]);
      return;
    }
    keepKeyboardOpen();
    useCompose.getState().edit(row.key, event.detail === 0 ? renameValue(item).length : caretFromPoint(event.clientX, event.clientY, renameValue(item).length));
  };
  return (
    <div
      ref={element}
      className={`tile item type-${item.type}${deferred ? " deferred" : ""}`}
      data-row-key={row.key}
      onClick={caret === null ? (event) => {
        if (event.target instanceof Element && event.target.closest(NON_SURFACE)) return;
        void runRowAction("item.open", [row]);
      } : undefined}
    >
      <RowGutter row={row} />
      <div className="tile-head">
        <ItemGlyph row={row} desktop={desktop} opens={desktop && openable && item.type !== "todo"} flat />
        {caret !== null ? (
          <RenameField
            item={item}
            path={row.symlink && item.type !== "todo" ? row.entryPath : item.path}
            editKey={row.key}
            caret={caret}
            className="rename-field"
            point={draftInsertion(row, "below")}
          />
        ) : (
          <div className="item-main tile-title-row">
            {editable ? (
              <button type="button" className="item-title tile-title" aria-label={item.type === "todo" ? `Edit title ${title}` : `Rename ${title}`} onClick={startEditing}>
                <span data-raw-start={0}>{title}</span>
              </button>
            ) : (
              <span className="item-title tile-title">{title}</span>
            )}
          </div>
        )}
      </div>
      {cards && image ? <ItemImage className="tile-image" path={row.entryPath} remote={remoteFilePath(item.link?.uri ?? "")} sizes="(max-width: 600px) 50vw, 320px" alt="" loading="lazy" draggable={false} /> : cards && preview ? <p className="tile-preview">{preview}</p> : null}
      {cards && desktop ? <ItemMeta row={row} /> : cards ? <PhoneChips row={row} meta /> : null}
      {desktop && openable && cards ? (
        <button
          type="button"
          className="open-pill"
          tabIndex={-1}
          aria-label={`Open ${title}`}
          data-no-gesture
          data-no-select
          onClick={(event) => {
            event.stopPropagation();
            void runRowAction("item.open", [row]);
          }}
        ><Icon name="open" size={14} />Open</button>
      ) : null}
    </div>
  );
}
