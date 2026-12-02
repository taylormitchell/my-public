# HTTP memory verification, 2026-10-26

The HTTP server now delegates full walks and explicit rebuilds to short-lived
builders. On a tracked-workspace copy, its sampled rebuild peak fell from
476.7 to 284.7 MiB RSS. Search preparations release about 44 MiB of heap after
one minute without a search. Runtime policy is documented in
[Architecture](ARCHITECTURE.md); intended recovery behavior belongs to
[ASY-06 and ASY-10](../design/behavior/patterns/async-and-recovery.md).

## Scope and method

Implementation branch: `ori-memory`, based on `f38d3cb5d36f79c6e675b0cd7212b9014cfed073`.
The disposable fixture was a detached worktree of live HEAD at
`652b01f7c1`, created at `/tmp/opencode/ori-mem2/ws`. It contained 21,036 indexed
items, 2,885 todos, 12,401 reference sources, and 3,793 occurrences. The baseline
used that fixture's unchanged Ori source; the optimized run used this branch's
source against the same fixture. The live workspace cache was never opened.

Linux, Bun 1.3.14, `NODE_ENV=production`, explicit `ORI_ROOT` pointing at the
fixture. A temporary wrapper imported the real standalone HTTP entry and added
a measurement endpoint. It raised only the probe's HTTP idle timeout to 255
seconds, because a cold baseline walk could exceed Bun's default connection
timeout. No diagnostic endpoint or forced GC was added to Ori.

Each run started with an empty fixture cache. Requests were GET migrations
status, config, and view state; POST history open, root get, root list with hidden
entries, todo statuses, and change polling; then the real Due today query,
`sleep` search, and explicit rebuild. Two-second change polling continued for
70 seconds afterward. Phase heap measurements followed two full GCs with an
event-loop yield, as in the original investigation. There were no heap snapshots.
An external `/proc` sampler ran about every 25 ms; a Bun preload sampled heap
every 100 ms and on exit, including builder processes. Peak heap samples include
uncollected garbage and can miss short synchronous peaks.

## Measurements

All sizes are MiB. RSS is not an additive partition of heap and native memory.
These are individual runs, so small RSS and timing differences are noisy.

| Long-lived server stage | Before RSS / heap | After RSS / heap |
| --- | ---: | ---: |
| Startup | 84.7 / 8.8 | 80.5 / 8.8 |
| After initial full build | 387.8 / 17.2 | 82.9 / 7.0 |
| After root web startup sequence | 212.6 / 26.6 | 105.0 / 9.1 |
| After Due today and search | 275.8 / 74.7 | 240.1 / 66.1 |
| During explicit rebuild, sampled peak | 476.7 / 164.2 | 284.7 / 84.3 |
| After rebuild | 473.6 / 66.0 | 238.9 / 66.1 |
| After post-rebuild statuses | 386.9 / 74.4 | 224.2 / 66.4 |
| After 70 seconds of polling | 281.4 / 73.9 | 212.0 / 22.4 |

There were no baseline builders. Optimized builders exited before the following
page/search/idle phase; no builder remained resident at those stages.

| Short-lived builder | Pre-import startup RSS / heap | OS RSS high-water | Sampled heap peak |
| --- | ---: | ---: | ---: |
| Initial build | 39.1 / 0.2 | 278.0 | 70.0 |
| Explicit rebuild | 39.1 / 0.2 | 267.4 | 93.0 |

The server's whole-run OS RSS high-water was 483.4 MiB before and 284.7 MiB after.
Approximately time-aligned samples put concurrent server-plus-builder rebuild
RSS at 454.2 MiB. Child memory still counts toward a service or machine limit;
the 192 MiB reduction in the server's rebuild peak is not a claim of an equal
reduction in total machine peak. The shared app-server deployment was not run.

## Changes and attribution

| Priority | Change | Evidence |
| --- | --- | --- |
| 1 | HTTP full refreshes and explicit rebuilds use the existing builder entry. Implicit item/reference refreshes also route through the coordinator. Already-loaded snapshots remain readable during the build and reload off the request critical path. Child options preserve custom ignores and trash location. | Server rebuild RSS peak: 476.7 to 284.7 MiB. Child rebuild high-water: 267.4 MiB. Complete first reads and last-good reads during rebuild pass service checks. |
| 2 | Failed coordinator builds back off automatic and implicit retries for 60 seconds. Explicit refresh/rebuild bypasses the cooldown. A separate SQLite build lock serializes builders, which recheck the checkpoint before automatic walks. | Two concurrent backends produce one initial item generation. A failed builder remains failed across polling and an implicit schema refresh, then recovers on explicit refresh. No separate healthy-run memory saving is claimed for backoff. |
| 3 | Reference inserts use two connection-cached statements. Prepared sources no longer own full content. Deletion membership uses a Set. | Fresh-process reference-only rebuild high-water: 309.4 to 210.4 MiB, about 99 MiB lower. The three changes were measured together; content and Set savings were not isolated. Wall times were 8.82 and 9.55 seconds under varying host load. |
| 4 | Fuzzysort caches clear on a different searched generation, after 60 seconds idle, or before a 257th distinct query. Consecutive searches retain warm targets. | Optimized heap drops from 66.4 to 22.4 MiB after idle expiry. Existing ranking and candidate selection are unchanged. Cold preparation recurs after eviction. |
| 5 | Todo statuses select IDs and statuses from indexed SQLite, with an item type expression index created on open (schema stays 9 so older running processes don't rebuild). | A status-only restart retains 9.9 MiB heap instead of 18.6 MiB, about 8.7 MiB saved. Both implementations returned the identical 1,327-ID map. SQLite's query plan uses `items_type`. |

The status-only check used the same already-built rows, setting only the fixture's
item schema marker to 9 or 10 for the respective implementation. It avoids
charging a schema rebuild to the read comparison. First status read took 251 ms
before and 35 ms after. Warm HTTP median/p95 was 7.4/11.0 ms before and
15.0/32.3 ms after over 30 reads: SQL trades some warm-map speed for avoiding
the retained snapshot, remaining within the 100 ms interaction budget.

## Verification

Commands run from `tools/ori`:

```sh
bun run test
bun run bench:interactions
```

The fast suite passed 207 tests and both typechecks. The full suite passed 330
Bun tests, both typechecks, 107 browser tests, and the recorded stress benchmark.
Both commands passed again on the final source before committing this report.

Before/after ordinary interaction benchmarks both passed every budget. Selected
median milliseconds: large directory 14/14, query 26/24, search 6/8, jump and
open 32/31, and large-folder paste 65/65. Other mutation medians varied, including
reorder 24/35; there was no budget regression. The stress gate keeps the existing
500 ms bulk-folder allowance.
The final stress run's bulk-folder paste median was 432 ms, with a 459 ms maximum.

Reproducible host-local artifacts are retained in `/tmp/opencode/ori-mem2/`:
`measure.py`, `probe.ts`, `preload.ts`, `summarize.py`, `reference-bench.ts`, and
`statuses.py`, plus JSON measurements and logs. The main comparison is
`before-results.json` versus `after-final-results.json`; matching heap samples
are the `*-samples.jsonl` files. `reference-before.log`, `reference-after.log`,
and `statuses-results.json` contain the attribution checks. The detached fixture
is removed after verification; recreate it at the recorded revision and run
`bun install --cwd /tmp/opencode/ori-mem2/ws/code` before rerunning the probes.
`measure.py` deletes only that fixture's cache at startup. Probe scripts use
absolute source paths for this host.

Test logs are `/tmp/opencode/ori-memory-fast.log`,
`/tmp/opencode/ori-memory-full-final.log`, and
`/tmp/opencode/ori-memory-bench-{before,after}.log`.

## Boundaries

General query and search snapshots remain; only statuses moved to SQL. Streaming
builds, history retention, integration hydration concurrency, ignore caches,
and connection disposal were outside this change. Concurrent processes can
still start separate small builders while waiting for the build lock, but their
automatic full walks coalesce after the checkpoint recheck. Cooldowns are local
to each coordinator. The full interactive stale-warning journey remains a
separate catalogue verification task.
