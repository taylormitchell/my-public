# Asynchrony, refresh, and recovery

Owns what the user sees while work is pending, changed elsewhere, or failing. Stale responses, scoped errors, and the unreachable service are decided by `core/ori-store` and `core/ori-view` and held by their tests.

## Shared rules

**ASY-01 Predictions are provisional.** A client shows a mutation's predicted result before the service confirms it only when the outcome is fully predictable, never what only the service can compute, such as advancing a repeating todo or a query's new results. If the service rejects the mutation, the page returns to the stored state and shows the error. Why: ORI-126.

**ASY-02 Feedback states.** A slow mutation shows it is pending where it happens, success gives brief feedback naming the target, and failure names the target and the reason and persists until dismissed or superseded. Feedback is never colour alone. Why: ORI-27.

**ASY-03 Refresh.** A client notices changes made by other clients, agents, scripts, and synchronization and reloads within a few seconds, without disturbing focus, selection, scroll, open menus, or drafts (EDT-11).

**ASY-04 Live details refresh separately.** Details that change outside the workspace, such as session states, fill in after the page shows and never delay it; an unreachable integration marks them unavailable rather than removing rows. Why: ORI-153.

**ASY-06 Index states.** Opening a directory or file never waits for the index; query pages show what is found so far and say when results may be incomplete or stale. Why: DEC-55.

**ASY-08 Partial results are reported exactly.** A command on several targets says what happened ("Deleted 3 of 4 entries; call-bank could not be deleted: reason"). Parts that succeeded stay done, and parts that failed stay as they were and remain selected.
