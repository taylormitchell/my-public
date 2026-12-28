# Search and visibility

Owns what pages leave out (ignored, hidden and filtered items), find in page, and item search. The `hidden` and `filter` expressions are workspace settings ([model.md](../foundations/model.md)) in the query language: by default `hidden` drops dot entries and `filter` folds done and closed todos. Show hidden and revealed filtered rows are session state.

## Shared rules

**VIS-01 Three layers.** Ignored items are never shown; hidden items are omitted unless Show hidden is on; filtered items are folded behind a filtered row in every collection. Visibility rules never block explicit navigation: opening a hidden or filtered item through an address, link or search result shows it normally.

**VIS-02 Show hidden.** Show hidden reveals every entry a collection leaves out for any reason, so a file that exists and is not ignored always shows. No file name, `index.html` included, hides an entry except through the `hidden` expression. Why: ORI-200.

**VIS-05 Configuring the rules.** Saving the `filter` or `hidden` rules writes the workspace setting for every client. While the filter differs from the default, every client shows that a filter is active, with Clear filter one step away. Why: ORI-22, ORI-28.

**VIS-07 Find in page.** Find in page searches only what the page currently shows, not folded, collapsed or filtered-away content and not other pages; a client that uses the platform's find follows the platform's semantics. Why: ORI-01, DEC-43.

**VIS-08 Item search.** Item search finds items anywhere by name, title, path and the links they hold, so a pasted link finds the items already holding that page, and a pasted Ori address finds the item it opens. Texts and trash never appear, and hidden items only with Show hidden. Why: ORI-158, ORI-177.
