import { Icon } from "../ui/Icon";
import { openSearch, useAddTextItem } from "./actions";

/** A phone's bottom bar (ORI-177): the search pill, and New item where the page can add. It gives way to the keyboard and the selection toolbar. */
export function PhoneBar() {
  const addTextItem = useAddTextItem();
  return (
    <div className="phone-bar">
      <button type="button" className="search-pill glass" data-component="item-search" aria-label="Search" onClick={openSearch}>
        <Icon name="search" size={18} />
        <span>Search</span>
      </button>
      {addTextItem ? (
        <button type="button" className="add-button glass" aria-label="New item" onClick={addTextItem}>
          <Icon name="plus" size={24} />
        </button>
      ) : null}
    </div>
  );
}
