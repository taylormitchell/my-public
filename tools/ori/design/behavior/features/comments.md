# Comments

Owns comments on directories: the Comments section, About, and comments in queries.

## State

A comment is a dated note on one directory, stored as one file in its `.ori/comments/` folder. A folder, a todo, a query, and the root can have comments; files have none. It is an item with a path but never an entry: it has no place in the directory's order, never appears among its rows, and is not listed by item search. A comment about a child is a comment on the directory with About naming the child (COM-10). Why: ORI-91, DEC-60.

## Shared rules

**COM-02 No open or resolved state.** A comment is never completed, resolved, or closed; work that needs doing is a todo or a decision (DCN-02). A directory's comments form one thread: an agent treats a comment from Taylor newer than its own latest there as unhandled, and replying with a comment handles it (AGT-08). Why: ORI-91.

**COM-04 The Comments section.** A directory page with comments ends with a Comments section that starts folded and shows the count, so comments inform without crowding the entries. The workspace `hidden` and `filter` expressions never touch comments, and a directory with none shows no section. Why: ORI-91, DEC-61, ORI-98, ORI-105.

**COM-10 About.** About names one child entry of the comment's directory by its exact name, and renaming the child rewrites it. When the child is moved elsewhere, removed, or deleted, the comment stays and About keeps the old name as plain text that opens nothing, and it resolves again if an entry with that name returns. Why: ORI-91, DEC-63, ORI-94.

**COM-11 Comments move with their directory.** Moving, renaming, copying, removing, and restoring a directory carries its comments, and comment links follow the move. Why: ORI-91, DEC-63.

**COM-12 Comments in queries.** A query returns comments only when it has a positive `type:comment` predicate, and `hidden` and `filter` never drop them. Why: ORI-91, DEC-64, ORI-156.
