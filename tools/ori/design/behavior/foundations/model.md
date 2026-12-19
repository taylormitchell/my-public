# Durable model

Owns what Ori's durable data means. Every client and headless surface shares one service; a client may present these rules differently but never produces a different durable outcome. Directory order, placement, reference rewriting, trash, and settings are decided by `core/ori-data` and held by its tests and the property suite.

## Shared rules

**MOD-01 Filesystem authority.** The workspace filesystem is the only source of truth; indexes, hydrated details, and client caches are derived, rebuildable without loss, and lose to the filesystem on disagreement.

**MOD-03 Classification.** A directory is a todo only when its metadata declares that type, otherwise it is a folder, so a `README.md` or other child never changes what a directory is. A query is not a type: a folder or todo with a `query` field has a query. Invalid typed metadata makes an error entry that is still shown and structurally editable, so one bad file never hides its siblings.

**MOD-04 Identity.** A path identifies an item until a rename or move changes it, and a todo also keeps a todo ID that survives both. A text's identity is its file, not its content or position, so editing, flipping its display, or moving it never makes it a different text.

**MOD-07 Text codec.** A text's raw text is authoritative: saving normalizes line endings and stores one trailing newline that editors never see, and every other file keeps its exact bytes. A new text is named from its first words once, and later edits do not rename it. Why: ORI-06.

**MOD-09 Sections.** A heading's section is the run of entries after it up to the next heading of equal or lower level, and boundaries ignore visibility, filtering, and folds. A section owns nothing: moving or removing a heading moves or removes only that text, except that a folded heading's row stands for its section, so moving it carries the section (PLC-11). Why: ORI-204.

**MOD-11 Links and symlinks.** A symlink is a placement of another item: commands about placement act on the symlink, and commands about content act on the target. A missing target makes it unavailable, not invisible. Why: ORI-07.

**MOD-14 Recoverable deletion.** Every deletion moves the entry to trash and never follows a symlink; the only permanent deletion is Delete permanently on a trash entry, after confirmation. Why: ORI-18, ORI-167.

**MOD-16 Online service.** Every mutation goes through a reachable Ori service, and there is no offline queue: when the service is unreachable, clients keep what they show and unsaved drafts and refuse new mutations with a clear message.

**MOD-17 Synchronization.** Each machine runs its own service over its own checkout and exchanges changes through Git outside Ori, so clients mention the delay only where it affects an outcome.
