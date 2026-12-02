# One query order

Query metadata now has one `order` array. Its storage and clear semantics are
owned by [QUERIES.md](QUERIES.md). `resultOrder` is no longer read by clients or
query evaluation.

Run the explicit, idempotent migration from `tools/ori`:

```sh
bun run migrate:query-order --root /path/to/workspace
bun run migrate:query-order --root /path/to/workspace --apply
```

The first command reports planned changes. Apply uses Ori's mutation service,
metadata writer, scoped mutation coordination and index invalidation. It walks
directories without following symlinks and skips nested repositories, dependencies,
test artifacts, cache and trash. Unknown metadata is retained.

For each legacy query, the migration reads physical children in their old `order`,
reconstructs the old combined snapshot with entry-slot refilling and insertion
of missing own entries, then writes exact keys: own basenames and slash-prefixed
workspace result paths. It retains temporarily nonmatching reference slots so
their visible relative arrangement and future placements survive. It deletes
`resultOrder`; a second run makes no changes. No current query evaluation or
read path performs this conversion implicitly.

The older directory-metadata migration still recognizes its historical inputs
(`childOrder` and `resultOrder`) internally, but converts its final query output
to this format too.
