# Search and visibility

Owns what pages leave out (ignored, hidden, and filtered items), Save view as query, find in page, and item search.

## State

The `hidden` and `filter` expressions are workspace settings ([model.md](../foundations/model.md) MOD-15) in the query language. By default `hidden` drops dot entries and `filter` folds done and closed todos. Neither touches comments ([comments.md](comments.md) COM-04, COM-12). Show hidden and revealed filtered rows are session state ([state-and-persistence.md](../foundations/state-and-persistence.md) ST-06).

## Shared rules

**VIS-01 Three layers.** Ignored items are excluded by workspace ignore rules (WSP-09) and no surface shows them. Hidden items are those the `hidden` expression does not keep; every collection omits them unless Show hidden is on. Filtered items are those `hidden` keeps that the `filter` expression does not keep; every collection folds them behind a filtered row. A collection is any list of rows, such as a directory listing (opened or inline), a section, or a query's Contents or Results. Both expressions judge an entry by its link target, except that a dot-named entry is hidden by its own name.

**VIS-02 Show hidden.** Show hidden reveals hidden items in every collection and in item search for the session, marking each row hidden; Hide hidden items reverses it. It reveals every entry a collection leaves out for any reason, including the blank texts the List and other non-document layouts drop, so a file that exists and is not ignored always shows with Show hidden on. No file name, `index.html` included, hides an entry except through the `hidden` expression. Storage metadata is never shown ([model.md](../foundations/model.md) MOD-03). Why: ORI-200.

**VIS-03 Opening something hidden.** Visibility rules never block explicit navigation: opening a hidden or filtered item through an address, link, or search result shows it normally, with its location marked hidden when it is.

**VIS-04 Filtered rows.** Each collection with filtered items shows one filtered row after its visible rows, stating how many. Activating it reveals them in place, marked filtered, and again folds them; the choice is per collection and lasts for the session. Counts and section membership include filtered items ([disclosure.md](../patterns/disclosure.md) DIS-11). Inline expansions and a query's Contents and Results each have their own filtered row.

**VIS-05 Configuring the rules.** Filter… opens the facet chooser to edit `filter`, with counts scoped to the query's results on a query page and to the workspace elsewhere; each row is off, keep matching, or keep not matching, and custom predicates are validated and rejected with the reason. Clear filter sets `filter` to empty. Configure hidden items… opens the chooser for `hidden` with workspace-wide counts, each row dropped or not. Saving writes the workspace setting for every client and is one undo step ([undo-history.md](../patterns/undo-history.md) UND-02). The chooser offers no rows for retired fields such as tags and checklist items ([todos.md](todos.md) TDO-15). While the filter differs from the default, every client shows that a filter is active, with Clear filter one step away. Why: ORI-22, ORI-28.

**VIS-06 Save view as query.** Save view as query… creates a query in the saved views destination that reproduces the current page: a `directory:` predicate (or the query page's own expression) plus the filter's predicates that differ from the default. The user gives the title; the new query opens.

**VIS-07 Find in page.** A client may use Ori's own find or the platform's ([platform-adaptations.md](../platform-adaptations.md) PA-21); with the platform's, its semantics apply. Ori's find searches the text the page currently shows, not folded, collapsed, or filtered-away content, and not other pages. Focus moves to the first match as the user types; Enter keeps it; Escape returns to the start; next and previous wrap. A match in text that cannot take focus, such as a heading, is highlighted and focus goes to the first focusable row below it ([queries.md](queries.md) QRY-06). All lowercase ignores case; any uppercase makes it case-sensitive. With no match, a message says so. Why: ORI-01, DEC-43.

**VIS-08 Item search.** Item search finds items anywhere by name, title, path, and the links they hold (a todo's URL and links, a link entry's URI). A pasted link finds items holding the same page, ignoring scheme, `www.`, trailing slash, query string, fragment, and pull request or issue tab; a number from a link, alone or with other path segments (`widgets 456`), finds items holding a link with all of them. A pasted link's exact match ranks first, then same page, then exact name and number matches, then prefixes, with recently and frequently opened items higher. Rows show glyph, label, and parent path. Texts are not listed. Hidden items appear only with Show hidden; ignored items and trash never. Choosing a result performs Open with a physical route ([navigation.md](../patterns/navigation.md) NAV-03), and the page the user left becomes the first recent item. Item choosers use the same search. Why: ORI-158, ORI-177.

## Client profiles

### TUI

VIS-05: Each facet row cycles through off, keep matching, and keep not matching; the status line shows an active filter.

### Web

VIS-05: The facet chooser is fullscreen with a search field at the top. Facets are grouped by field, each with Only and Hide toggles and a count; the raw expression is not shown. Predicates in the expression when it opens are pinned under Active and rows keep their place. Reset restores the default filter.

VIS-07: Find in page is the browser's; there is no in-app find field (PA-21).

### Web desktop

VIS-05: An active filter shows as Clear filter in the header menu's View submenu; the top bar has no filter mark (ORI-173).
