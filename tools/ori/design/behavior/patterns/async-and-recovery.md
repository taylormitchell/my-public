# Asynchrony, refresh, and recovery

This document owns predicted updates, pending and failure feedback, refresh, index states, stale responses, scoped errors, partial failures, and an unreachable service.

## Shared rules

**ASY-01 Predictions are provisional.** A client may show a mutation's predicted result before the service confirms it only when the outcome is fully predictable: text content, completion of a non-repeating todo, reorder, move, removal, and quick schedule changes. It never predicts what only the service can compute, such as advancing a repeating todo and its reminder, or a query's new results. If the service rejects the mutation, the page returns to the stored state and shows the error. Why: ORI-126.

**ASY-02 Feedback states.** A mutation that takes noticeable time shows it is pending on the affected row or in the status area. Success gives brief feedback naming the target. Failure names the target and the reason and persists until dismissed or superseded.

**ASY-03 Refresh.** While visible, a client notices changes made by other clients, agents, scripts, and synchronization, and reloads what it shows within a few seconds, skipping its own changes. Refresh preserves focus, selection, scroll, open menus, and drafts (INT-09, EDT-11, ST-14). The Refresh command reloads the page immediately and catches the index up.

**ASY-04 Live details refresh separately.** Hydrated details that change outside the workspace, such as session states and titles, refresh on their own short cadence while visible. Opening a page never waits for them; they fill in as soon as the page shows, and a failure to reach an integration marks them unavailable rather than removing rows. Why: ORI-153.

**ASY-05 Stale responses are ignored.** A response is applied only if it is the latest for its purpose. A slower older response never overwrites a newer one, and a response read before the client's own pending change never undoes it on screen: a removed row stays removed, and a saved file keeps its saved text and version.

**ASY-06 Index states.** While the index builds for the first time, query pages show results found so far under a notice that they may be incomplete. When the last catch-up failed, query pages warn that results may be stale, with error details on demand, until a later catch-up succeeds. Opening a directory or file never waits for the index. Reading or changing one todo, file, or comment by exact path neither catches the index up nor waits for a first build. Refresh index catches up immediately. Why: DEC-55.

**ASY-07 Errors stay local.** A failure loading one expansion, preview, or entry shows an error row with Retry in its place and the rest of the page works. A failure loading the opened page keeps the previous page (NAV-15).

**ASY-08 Partial results are reported exactly.** A command on several targets reports what happened: "Deleted 3 of 4 entries; call-bank could not be deleted: reason". Parts that succeeded stay done; parts that failed stay as they were and remain selected.

**ASY-09 Unreachable service.** The client shows a persistent connection notice, keeps cached content marked possibly out of date and every draft, and refuses new mutations with a clear message instead of queueing them. When the connection returns, the notice clears and the page refreshes.

**ASY-10 Long operations stay interruptible.** Long operations, such as expanding many layers, starting an agent, or catching up the index, never freeze input; the result applies when it arrives, subject to ASY-05.

## Client profiles

### TUI

- ASY-02: Pending, success, and failure show in the status line.
- ASY-03, ASY-04: The TUI polls for changes every 500 ms and refreshes live session details every 5 s.

### Web

- ASY-02: A thin activity bar under the top bar shows while loading, a dismissible toast reports failures, and a top-of-page notice reports an unreachable service. No success messages are shown (PA-27).
- ASY-03, ASY-04: The web client polls for changes every 2 s and refreshes live session details every 5 s while visible, and both refresh immediately when the tab becomes visible again.
