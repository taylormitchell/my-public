# Saved queries

This document owns the intent behind saved queries: how a page lists its own entries with its results, and how a page shapes what is created in it. The query language is in [docs/QUERIES.md](../../../docs/QUERIES.md).

## Shared rules

**QRY-04 Sort and group.** Any folder or todo can save a sort and a group for its listing, with or without a query. A Group by choice on this device overrides the saved group while it is set and never changes it. Why: ORI-75.

**QRY-05 One list and manual order.** A query shows its own entries and its results as one list, and one order owns each placed item's position. Anything unplaced comes first, so a newly matching item shows at the top, and reading never rewrites the order. Why: ORI-32, ORI-75, ORI-133, ORI-141.

**QRY-10 Physical contents.** Placing an entry in a query's folder never makes it a result: an item is a result only by matching. Delete, Copy and Move of the folder carry only its physical children. Why: ORI-129, ORI-213.

**QRY-12 A result is not a placement.** A result row is the matched item itself, as a symlink shows its target, so every command that changes the item acts on the item. Remove and Cut undo the fact the query selects the result by and never touch the item; Delete deletes the item. Why: DEC-22, ORI-128, ORI-141, ORI-210, ORI-212, ORI-213, ORI-227.

**QRY-13 Pages fill empty fields.** A page fills the empty fields of what you create in it so that it fits what you are looking at. It fills once, when the item is created or gains its type, and never changes the type you chose or overwrites a value; a constraint it cannot write is not an error, the check decides. Remove is the mirror: it takes a fact away and never adds one, so it never completes, closes or books an item to push it out of the page. Why: ORI-79, ORI-129, ORI-210, ORI-212.

**QRY-14 Fit, move, and fallback.** When what you created fits the page's query, it goes to its real home (the Todos destination, or the folder a Parent group chose) and is a real result. When it does not fit it stays an own entry at the same position, silently, and nothing the fill wrote is removed. A todo with a query fills nothing and moves nothing. Why: ORI-79, ORI-129.

**QRY-15 Recent activity.** A todo's activity time moves when it is created, completed, changed or commented, so a query on it shows what moved recently without listing comments as rows. Its touched time also moves while the agent assigned to it works, though nothing on the todo changes. Why: ORI-85, ORI-91, DEC-64, ORI-156, ORI-192.

**QRY-19 Recently opened.** An item's opened time moves when the user opens its page, on any device, and never for what an agent, a script or a client's own loading reads, so a view sorted by it shows the user's own things in a workspace agents write to all day. Why: ORI-247.

**QRY-17 Remove query.** Remove query leaves exactly the physical folder or todo, with its sort, group and children's order; no result is deleted, because results were never stored in it. Why: ORI-129.

## Failure and recovery

An expression that cannot be evaluated shows the error in place of results with the drawer still editable. A failed save of any field keeps its editor open.
