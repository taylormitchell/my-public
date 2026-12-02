# Workspace migrations

Owns workspace schema versions, explicit upgrades, held steps, the newer-version write guard, and what each version's step changes.

## Shared rules

**MIG-01 Explicit upgrades.** When a workspace's stored schema version is behind, the client shows a modal listing each pending migration's name and one-line description, with an affected count when cheap. Run applies the pending steps; Not now dismisses the prompt until the next launch. A pending marker remains visible, and Run migrations reopens the prompt. A held step is not pending and gets no prompt (MIG-07). Why: DEC-51.

**MIG-02 Durable progress.** Successful steps advance the tracked version. An interrupted step can be rerun, including on another host, without converting records twice. A migration is not an undo step. The result reports the number of changed records; a failure keeps the last completed version and shows the error. Why: DEC-51.

**MIG-03 Newer workspaces.** A service refuses writes when the stored version is newer than it understands, with an error asking the user to update Ori. Reading continues. Why: DEC-51.

**MIG-04 Headless upgrades.** `ori migrate` previews by default, `--dry-run` previews explicitly, and `--apply` runs the steps. A preview reports pending steps and affected records without changing anything. Why: DEC-51.

**MIG-06 Standard files.** Version 2 turns each `.block` into a Markdown file in content mode, named from its first words, and each `.link` into a `.uri` file with the same stem. Blank texts stay files (`untitled.md`, `untitled-2.md`). Text, order, and what Document shows do not change. Ori reads and writes only the standard forms at every version, so a remaining `.block` or `.link` file, such as one restored from trash, is a plain text file. Trash is left alone ([model.md](../foundations/model.md) MOD-07, MOD-18, [links-and-symlinks.md](links-and-symlinks.md) LNK-12). Why: ORI-70b, ORI-87.

**MIG-07 Held steps.** A step can be held while a rollout across hosts is under way. A held step counts toward the version Ori understands, so writes on a workspace that has taken it are allowed, but it is not pending: no client prompts for it or shows the marker, and it runs only when `ori migrate --apply` is given `--include-held`. The version 3 step is held (MIG-08). Why: ORI-93.

**MIG-08 Directory folders and comments.** Version 3 moves each directory's Ori data into its `.ori/` folder ([model.md](../foundations/model.md) MOD-19): each `.ori.json` becomes `.ori/meta.json`, and each entry file of a `log/` folder becomes a comment with the same file name, fields, and text, keeping its time, summary, author, and body. A file whose name does not start with a date, such as a document kept in `log/`, gets its time as a name prefix, from its `createdAt`, else when Git first added it, else its modified time. A `log/` folder left empty is removed from its directory's order; one holding anything else stays as an ordinary folder, and the result names it. References to the moved files are rewritten ([model.md](../foundations/model.md) MOD-12). The root gains an empty `.ori/settings.json` when it has none. Every page lists the same entries in the same order, and former log entries show in the Comments section ([comments.md](comments.md) COM-04). Trash is left alone. Why: ORI-92, ORI-93, DEC-65, ORI-94.

**MIG-09 Query folders.** Version 4 turns each legacy query folder into a plain folder with a query ([model.md](../foundations/model.md) MOD-03, MOD-10), removing its query type, `id`, title, and an empty description; every other field stays, so each query lists the same results with the same sort and group. A folder with a query shows its name (PRE-03), so a query whose title differs from its name changes label, and the preview names each one. A todo with a query is left as it is. Trash is left alone, and a restored legacy query reads as a folder with a query. The step is not held. Why: ORI-129.

## Client profiles

### TUI

MIG-01: The pending marker is in the status line.

### Web

MIG-01: Command search offers Run migrations.
