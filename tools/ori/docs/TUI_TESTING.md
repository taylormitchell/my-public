# TUI Testing

This reference owns test tooling, fixtures, execution, and captures. Intended
outcomes belong to [the behavior catalogue](../design/behavior/README.md).
Existing test expectations are evidence of implementation, not product authority.

Ori's test surface is the real TUI. Journeys send terminal bytes, inspect the
screen, and verify the filesystem result. Keep tests as user journeys rather than
tests of individual components, actions, or store methods.

## Committed E2E Tests

The suite is [`src/tui/journeys`](../src/tui/journeys): nine journeys, each a
realistic user story covering several behaviors on one temporary workspace. Each
journey:

- creates a temporary workspace with deterministic fixture data;
- launches Ori once per session, and may restart it;
- uses a fixed `120x36` terminal viewport unless a journey needs a narrow pane;
- sends real terminal bytes and waits for visible state transitions;
- asserts both visible behavior and durable filesystem results.

`withOri` in [`harness.tsx`](../src/tui/journeys/harness.tsx) runs the real
`runOriApp` from `src/tui/run.tsx` in the test process, on OpenTUI's test
renderer with Ori embedded as usual. Bytes go through the same stdin parser and
keymap as a terminal's, so journeys read the same on either driver:
`JourneySession` is the part of Terminal Control's `Session` they use. A key
waits for the API requests in flight, the way a person waits for a change to
finish loading, but not for renders or the cursor: the app has to act on a key
sent before it has drawn the last one. Reading the screen waits for both.

Terminal negotiation, OSC 52, process startup, argument parsing, and shutdown
need a real terminal. T4 in `clipboard.e2e.test.ts` uses `withOriPair`, which
launches two real `main.tsx` processes in PTYs through the Terminal Control SDK.
A journey that depends on any of those belongs on that driver. Captures run every
journey on it, so `bun run test:e2e:capture` is also the full real-terminal run.

Run the suite, or one journey by name:

```bash
bun test src/tui/journeys
bun test src/tui/journeys -t "T3 organize"
```

`bun run test` runs `scripts/test.ts`. The Bun tests in three shards, TypeScript
checking, and the web E2E tests run together, then the interaction benchmark
measures on a quiet machine; a budget miss repeats once, and a critical-path
violation fails at once. Each shard is pinned to one core when `taskset`
exists: on WSL 2, waking a thread pool across cores takes more CPU than the tests.
Output is held until a stage ends, and a failed stage prints all of its output.
The whole run works in one temporary directory, on `/dev/shm` when it exists.
`--parallel` cannot run the journeys: it implies `--isolate`, where OpenTUI's
native library fails to load.

`bun run test:e2e:web` builds the web client into `.e2e/web`, and each Playwright
worker starts its own API server and sample workspace on its own port, based on
`ORI_E2E_PORT`, which defaults to one derived from the process ID, so runs don't
collide. A failed journey keeps a screenshot; use
`bunx playwright test --trace on -g "<journey>"` for a trace, which costs about a
third more CPU. These tests do not run against production.

Deployed checks are separate: `bun run health:service:ori` probes API readiness,
and `bun run test:smoke:production:web` loads the deployed web client and reads
its API without modifying workspace data. Both require access to the deployed
tailnet service. Scheduler and job checks for reminders and due-today reports
are exposed separately in `package.json`. Follow the shared
[check contract](../../nightly-checks/README.md).

## Rules For Waits

Prefer `waitForText`, `waitUntil`, and filesystem polling over sleeps. Wait on
the outcome the next key depends on, never on terminal quiet alone.

- Do not wait on a transient status message such as `Opened`, `Expanded`,
  `Moved`, or `Deleted`. Observe the resulting screen, route header, clipboard,
  or filesystem state. A journey that tests the message itself places
  `// Status-message contract: <behavior being verified>` immediately before its
  `waitForText` call. `scripts/check-e2e-waits.test.ts` enforces this with no
  allowance.
- Wait for a picker to show the full query, the selected option, and its input
  cursor before sending Enter: use `waitForPickerOption`
  (`src/tui/journeys/picker.ts`), not a bare wait for a command label that is
  already visible in the unfiltered list.
- Open the find bar with `searchVisibleList`, which waits for the editor to own
  input before typing and for it to close afterwards. Never send `/` and the
  query in one `send` call.
- A filesystem write precedes the client's reload and focus restoration. After a
  move or removal, also wait for the rendered row and its bold cursor
  (`waitForFocusedPlacement`, `waitForCursorRow`) before the next key.
- After a creation command, wait for the picker to close and the cursor to sit
  on the empty creation row before typing.
- Wait for the route header (`waitForRoute`, `waitForHeader`) after opening a
  view. A route reached through a symlink shows its alias, not the physical path.
- Keys sent in one write must behave as keys sent apart; keep a journey step
  that writes `hjl` or two Tabs together.
- Web journeys import `test` and `poll` from `src/web/e2e/fixtures.ts`, which gives
  each worker its server and turns off CSS motion. A direct Playwright import
  fails `scripts/check-e2e-waits.test.ts`. `poll` retries every 20 ms and reads
  only once the page's requests finish, because the server shows a change before
  the client has its response. A poll that runs while a route holds a request
  passes `whileRequestHeld`. Gestures that depend on layout wait for `settled`.
  Web Undo and Redo helpers await the history response before returning. Web
  clicks within 400 ms of a drop are swallowed by design.
- Failures include the final terminal text; keep `withOri` and `withOriPair`
  reporting it.


## Captures

Capture is all-or-nothing and disabled by default. Enable it with:

```bash
bun run test:e2e:capture
```

`scripts/tui-capture.ts` sets `ORI_E2E_CAPTURE=1`, which puts every journey on a
real PTY, one at a time. It clears and recreates the ignored
`tools/ori/.e2e/terminal-control/` directory, then writes each journey's:

- `recording.termctrl` replayable Terminal Control recording;
- `video.mp4` rendered recording;
- `screen.svg`, `screen.txt`, and `screen.json` final-screen captures;
- `metadata.json` and `logs.txt` diagnostics.

It also creates `index.html` linking every journey video.

Do not commit `.e2e` artifacts. They are ignored repository-local output for
review and debugging.

## One-Off Checks

Use the same SDK when investigating a view or interaction outside the suite.
Create a small Bun script in `/tmp` or a scratch directory, launch Ori with a
fixture or real workspace, wait for the visible starting state, send exact
keystrokes, and print or save the resulting screen:

```ts
import { TerminalControl } from "@kitlangton/terminal-control";

await using terminal = await TerminalControl.make();
await using session = await terminal.launch({
  command: ["bun", "run", "src/tui/main.tsx"],
  cwd: "/home/taylormitchell/my/tools/ori",
  host: "opentui",
  viewport: { cols: 120, rows: 36 },
});

await session.screen.waitUntil(({ text }) => !text.includes("Loading base"));
await session.keyboard.write(new Uint8Array([0x10])); // Ctrl+P
await session.screen.waitForText("Jump › ");
await session.keyboard.type("home");
await session.screen.waitForIdle({ quietForMs: 100 });
console.log(await session.screen.text());
```

Use `session.screen.capture({ includeSvg: true })` or
`session.writeArtifacts("debug-name")` when a visual artifact is useful. Use
`record: true` on launch and `session.saveRecording(path)` when the interaction
itself needs to be replayed.

For ad hoc checks, keep the same rules as committed tests: fixed dimensions,
explicit waits, isolated fixture data for mutations, and cleanup of child
processes and temporary workspaces.

## Choosing Coverage

Most changes get no new test. When a check does belong, put it in the existing journey that shares its setup
and user story. Do not add tests for private helpers, row shapes, action
availability, or API serialization in isolation.
