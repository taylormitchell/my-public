# Workspace, settings, and local capabilities

Owns the intent behind the workspace as a whole: destinations, favourites, local capabilities, hosts, headless surfaces and sync. Launch targets and Go to commands are owned by [navigation.md](../patterns/navigation.md).

The workspace is the nearest ancestor of the starting directory whose `.ori/` holds `settings.json`, or the configured default workspace. Settings are durable shared state ([model.md](../foundations/model.md)).

## Shared rules

**WSP-02 Destinations.** The workspace has four destinations: workspace root, todos, saved views, and notes. The last three default to the root. Commands that create without a placement use them, and a destination that does not exist yet is created as a plain folder in the same undo step as the first thing created in it.

**WSP-04 Favourites.** Favourites are an ordered list shared by every client and device. A favourite follows its item when it is renamed or moved; one whose item is in trash or gone stays, dim and removable, and works again on restore. Why: ORI-60.

**WSP-05 Local capabilities.** Some commands need more than the shared service, such as Edit source, which opens an item's native source in an external editor. Each is offered only when the running client has what it needs, and says why when it is not. File opening and editing never depend on local capabilities. An external editor writes the filesystem directly, so its writes are not undo steps and a change saved elsewhere meanwhile can be overwritten. Why: ORI-02, DEC-30.

**WSP-06 Multiple hosts.** Each machine's Ori edits that machine's checkout. Changes reach other machines through synchronization outside Ori and appear like any external change, and clients do not claim a change is visible elsewhere until then.

**WSP-08 Headless surfaces.** The CLI, the SDK and scripts, the agent tools, and scheduled jobs use the same service and domain rules as the clients. What they offer that clients do not is a deliberate boundary, not a gap. Why: ORI-06, ORI-13, ORI-19, DEC-53, DEC-57.

**WSP-10 Backend choice.** When the deployment offers several named backends, the active one is visible and can be switched in Workspace settings. The choice is a browser preference, not a shared setting or an undo step, and state and drafts from one backend never become another's. Why: DEC-58, ORI-82.

**WSP-11 Sync health of a device's own copy.** A client that keeps its own synced copy says when that copy may be behind, on its Home screen only, and shows nothing while sync is healthy. A sync that never ends or keeps failing must not look healthy, and a stuck sync never holds up the syncs after it. Why: ORI-198, ORI-214.

**WSP-12 Pull to refresh syncs.** On a client that keeps its own synced copy, pulling down on any page syncs first and then reloads, so what other devices changed shows when the pull ends. Why: ORI-211.
