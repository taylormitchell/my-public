# Workspace, settings, and local capabilities

Owns the workspace as a whole: discovery, destinations, settings, local capabilities, hosts, lifecycle, and headless surfaces; launch targets and Go to commands are owned by [navigation.md](../patterns/navigation.md) NAV-13 and NAV-14.

## State

The workspace is the nearest ancestor of the starting directory whose `.ori/` holds `settings.json`, or the configured default workspace. Other directories' `.ori/` folders never mark a workspace ([model.md](../foundations/model.md) MOD-19). Settings are durable shared state ([model.md](../foundations/model.md) MOD-15).

## Shared rules

**WSP-01 Discovery and initialization.** Every client and headless surface resolves the same workspace by the same rules. Initializing creates the directory and an empty `.ori/settings.json`, and is a local operation offered by the CLI and SDK.

**WSP-02 Destinations.** The workspace has four destinations: workspace root, todos, saved views, and notes. The last three default to the default destination, which defaults to the root. Commands that create without a placement use them: new todos from headless surfaces, and a todo made in a page that fits its query ([queries.md](queries.md) QRY-14), go to todos; Create query and Save view as query go to saved views; Quick note goes to notes ([creation.md](creation.md) NEW-10). Go to commands open them ([navigation.md](../patterns/navigation.md) NAV-13). Destinations follow renames and moves ([model.md](../foundations/model.md) MOD-12). A destination that does not exist yet is created as a plain folder the first time something is created in it, in the same undo step; a path that holds a file is an error and nothing is created.

**WSP-03 Settings content.** Settings hold the `hidden` and `filter` expressions, the four destinations, the agent servers Ori may contact, the ordered favourites (WSP-04), and the ignored paths (WSP-09). Unknown settings survive every edit.

**WSP-04 Editing settings and favourites.** Every interactive client edits every setting: visibility with the facet chooser ([search-and-visibility.md](search-and-visibility.md) VIS-05), and destinations, agent servers, the display settings, and each plugin's declared settings (MOD-15) in a Workspace settings page whose server list is an inline text field that saves on exit, including Escape ([editing.md](../patterns/editing.md) EDT-04). The page draws a plugin's settings from what it declares, under the plugin's name, so a plugin needs no settings page of its own. Invalid values (a destination outside the workspace, a malformed expression) are rejected with the field named and nothing is written. Each change is one undo step ([undo-history.md](../patterns/undo-history.md) UND-02).

Favourites are an ordered list of root-relative item paths shared by every client and device ([platform-adaptations.md](../platform-adaptations.md) PA-37). Add to favourites and Remove from favourites are offered for any item entry and the opened item, not for texts, the root, or a selection. Adding appends, and a path is listed once. A favourite follows its item and the item's ancestors when renamed or moved (MOD-12), and undoing the rename or move restores the earlier path. A favourite whose item is in trash or gone stays, dim with its last path segment, removable, and works again on restore. Reordering and removal are one undo step each. Why: ORI-60.

**WSP-05 Local capabilities.** Some commands need more than the shared service, and each is offered only when the running client has what it needs. Edit source (open an item's native source, such as a file, a todo's or query's metadata, or a link file, in the external editor, and reload on close) and Edit settings file need filesystem access and a terminal editor. The other capabilities are attaching the OpenCode terminal interface ([agents.md](agents.md) AGT-06), the system opener ([links-and-symlinks.md](links-and-symlinks.md) LNK-08), terminal clipboard writes ([clipboard.md](clipboard.md) CLP-05), and starting in the working directory or continuing at the last location ([navigation.md](../patterns/navigation.md) NAV-14). When unavailable, the command says why ([commands-and-choosers.md](../patterns/commands-and-choosers.md) CMD-09); counterparts are in [platform-adaptations.md](../platform-adaptations.md).

File opening and editing never depend on local capabilities ([files.md](files.md) FIL-05, FIL-09). A client without them has no route to a todo's or query's metadata source, unknown metadata keys, a link entry's stored URI, upvotes, or unknown settings (PA-26).

An external editor writes the filesystem directly, so Ori cannot version-check those writes and a change saved elsewhere meanwhile can be overwritten. The client reloads on exit and treats the result as an external change ([async-and-recovery.md](../patterns/async-and-recovery.md) ASY-03); these writes are not undo steps ([undo-history.md](../patterns/undo-history.md) UND-03). Why: ORI-02, DEC-30.

**WSP-06 Multiple hosts.** Each machine's Ori edits that machine's checkout. Changes reach other machines through synchronization outside Ori and then appear like any external change ([async-and-recovery.md](../patterns/async-and-recovery.md) ASY-03). Clients do not claim a change is visible elsewhere until then.

**WSP-07 Application lifecycle.** Quitting commits an active inline editor first; a failed commit cancels the quit with the error. Closing with unsaved document editor changes warns first.

**WSP-08 Headless surfaces.** The CLI, the SDK and scripts, the agent tools, and scheduled jobs use the same service and domain rules as the clients; what they offer that clients do not is a deliberate boundary, not a gap. The CLI reads and writes a directory or text file as an editable document, calls any service operation, manages the index, and initializes a workspace. Agent tools default comment authorship and assignment to the calling session, and do not advertise tags or checklists ([todos.md](todos.md) TDO-15). The reminder and Due today jobs have no client control or status ([scheduling-and-reminders.md](scheduling-and-reminders.md) SCH-07, SCH-09). The Node build of the CLI cannot reach OpenCode servers, so session links there show as unavailable ([agents.md](agents.md) AGT-02).

For clones where Ori is not installed, Ori builds standalone tools (a README and a Node 18+ script with `help`, `check`, `complete`, and `reopen`) to `tools/ori/dist/standalone/`. `check` validates data and detects introduced mistakes against a Git baseline, and never repairs or authorizes; `complete` and `reopen` apply the service's completion rules, including repeat and reminder advancement.

The document text form lists a directory's visible entries as lines, and writing it plans changes through the same service. Reading and writing a document keeps spacers exactly where they are ([model.md](../foundations/model.md) MOD-07). Service inputs preserve legacy tag and checklist values but do not offer them. Why: ORI-06, ORI-13, ORI-19, DEC-53, DEC-57.

**WSP-09 Ignored paths.** Settings may list `ignore` patterns in `.gitignore` syntax, and `gitignore` (on by default) adds everything Git ignores when the workspace is its repository's root, or, when the workspace holds a `.tide-id`, everything `tide ignored` lists (Tide's own policy, with `.tideignore`), falling back to Git when that fails. Ignored paths are invisible to Ori: never listed, opened, searched, queried, or scanned for links, like `.git/` and `node_modules/`. Links inside ignored files are not rewritten when their targets move. Why: ORI-33.

**WSP-11 Sync health of a device's own copy.** A client that keeps its own synced copy of the workspace says when that copy may be behind, on its Home screen and nowhere else, and shows nothing while sync is healthy. When no sync has completed for 3 hours it shows how long ago the last one did; when a change made on the device has not been sent for 15 minutes it shows how many changes are waiting, with the time of the last sync. Activating it syncs at once, shows that it is syncing, and says why when the sync fails; it goes away once a sync succeeds. A sync that runs over a minute says how long it has run, and one that runs again after a failure says why the last attempt failed, so a sync that never ends does not look healthy. A sync whose store has not answered for a minute while the client runs is cancelled and run again once, so a stuck sync never holds up the syncs after it. The changes waiting to be sent go out at the start of every sync, before what it downloads, so a long download never holds them back. Why: ORI-198, ORI-214.

**WSP-12 Pull to refresh syncs.** On a client that keeps its own synced copy, pulling down on any Ori page first runs a sync, and then reloads the page, so what other devices changed shows when the pull ends. While the sync runs the pull stays open and the page says it is syncing; a pull that finds a sync already running waits for it instead of starting another. When the sync fails the page says "Couldn't sync:" and the reason, as WSP-11 does. Why: ORI-211.

**WSP-10 Backend choice.** When the deployment offers several named backends, the active name is visible and Workspace settings has a Backend field to select another. Choosing one remembers it in this browser profile and reloads the whole page; the first configured backend is the default, including when a remembered name is no longer offered. State and drafts from one backend never become another's. The choice stays available when the selected service is unreachable, and the control says switching reloads Ori. With no list or one entry, no backend controls show. It is a browser preference, not a shared setting or an undo step. Why: DEC-58, ORI-82.

A workspace without Git still works; outside changes are noticed only by an explicit Refresh index ([async-and-recovery.md](../patterns/async-and-recovery.md) ASY-06). A machine where only Ori writes a workspace can list it as sole-writer in its global config, and Ori then never looks for outside changes (DEC-54). Nested Git repositories are not indexed: their contents can be browsed but not queried or searched. Invalid settings on disk show as a persistent error while clients keep working with defaults.

## Client profiles

### TUI

WSP-04: Add to favourites and Remove from favourites are not offered and favourites are not shown, because the TUI has no sidebar; the setting survives edits (PA-37).

WSP-05: The TUI runs its service in-process on the workspace's machine, so it normally has every local capability, and it keeps both built-in file editing and Edit source (FIL-05, FIL-09).

WSP-06: Using another machine's workspace means running the TUI on that checkout.

### Web

WSP-01: Initializing a workspace is not offered.

WSP-04: Workspace settings is in the search panel and the header menu. Add to favourites and Remove from favourites are in the row menu, the header menu for the opened item, and phone sheets.

WSP-05: The web client has none of the local capabilities and one file editing experience (PA-24 to PA-26).

WSP-07: The client is installable as a home-screen application, works only while online (MOD-16), and warns before the tab closes with unsaved document editor changes.

WSP-10: The active backend name shows beside Workspace settings in the header menu on every device, and in no top bar (ORI-82).

### Web desktop

WSP-04: The sidebar lists the favourites in order (PA-37).

### iOS

WSP-11: The phone's replica is the device's own copy (PA-57). The row sits at the top of Home, above Favourites, with an orange sync icon: "1 change not sent" with "Last synced 2 h ago" under it, or "Last synced 8 h ago" alone; while a sync runs it shows a spinner and "Syncing…" ("Syncing for 4 min…" after a minute, "Couldn't sync: <reason>. Trying again…" after a failure), and after a failure "Couldn't sync:" and the reason. A tap syncs. The waiting changes are the paths Ori wrote on the phone; a file changed only through Files on this iPhone is sent by the next full scan and is not counted.

WSP-12: The pull applies to every page (Home, folders, queries, files, Trash, decisions, databases and the raw file browser). The spinner stays up until the sync and the reload finish, and a small "Syncing…" pill sits at the top of the page beside it. A failure shows as the page's dismissible bottom notice (ASY-02), "Couldn't sync: <reason>". Only a pull shows the pill; the timer's syncs stay silent.
