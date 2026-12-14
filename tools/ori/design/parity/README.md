# Parity

Which client lacks what. The four catalogues and their terms are in `drawer/2026-11-29-parity-schema.md` ("Taxonomy and terms"): commands and surfaces (`scripts/parity.ts`, `commands.md`), and components and objects, checked here by drawing seeded stories in each client (ORI-183). How each check fails is under "Where the checks run".

## Files

- `../workbench/components.json`: the component catalogue. Each component has its variants, the object attributes it `shows`, and a locator per client: `web` (Ori web stamps `data-component` and `data-variant`), `clients.desktop` (regexes over the macOS app's Rune element keys) and `clients.ios` (regexes over the iOS app's accessibility identifiers, or `type:<element type>`).
- `objects.json`: the objects (todo, folder, text, file, link, symlink, and item for what they share) with their attributes and relationships, generated from `core/ori-data/src/model.rs` and `core/ori-view/src/fields.rs`.
- `stories.json`: the stories, each a page of the look seed (`src/desktop/look-seed.ts`) and the steps each client takes on it.
- `drawn/<client>.json`: what each client drew in each story: component, then dimension, then the values seen. Checked in, so the report runs on any host.
- `components.md`: the generated matrix of components, variants and object attributes by client.
- `../behavior/parity-exceptions.json`: adaptations (`pa`) and known gaps (`todo`), shared with the command check. Component subjects are `component:<id>` or `component:<id>/<dimension>:<value>`; object attributes are `object:<object>.<attribute>`.

## How each client reports

- **Web desktop and web phone**: Playwright opens each story at 1280×900 and as a 390×844 touch phone, with `?design=on`, and reads every `data-component` and `data-variant`, in the unfocused panes' shadow roots too.
- **macOS app**: `ori-desktop --tree <file> --scene <scene>` against the look server, for each story; the runner maps element keys through `clients.desktop`, and reads each row's zero-size marker `component:<uid>:<tag>` (`component_tag` in `src/desktop/src/view.rs`), which names the row's components and variants as web's attributes do. A chip's key ends in its kind.
- **iOS app**: the `ParityStories` UI suite (`src/ios/app/UITests/ParityStories.swift`) opens each story on the look seed (`ORI_IOS_FIXTURE=look` in the test host) and writes the accessibility tree; the runner maps identifiers through `clients.ios`, a chip's kind from its `chip-<kind>` identifier and a glyph's state from its label through ori-view's state labels. Identifiers are never added to text, because the UI suites find rows by their text and an identifier would hide it.
- **TUI**: out of scope. Its rows are text runs in OpenTUI renderables that carry no ids, so a component check there means reading characters back from the frame; revisit when it gets renderable ids.

## Run it

From `tools/ori`:

```sh
bun run build:web && bun scripts/parity-components.ts web      # any host
bun scripts/parity-components.ts desktop                        # on the Mac, after `cargo build --release` in src/desktop
bun scripts/parity-components.ts ios                            # on the Mac; runs `bun run ios:test ParityStories`
bun scripts/parity-components.ts objects                        # after a change to the item or field types
bun scripts/parity-components.ts report                         # writes components.md from drawn/
```

A cell is **missing** when the client has a locator for the component and no story drew it, **untagged** when it has none (a tagging gap, not proof the component is absent), and **no variants** when it drew the component without variant tags.

## Trees

`scripts/parity-trees.ts` is the expect-test form of the same stories (`drawer/2026-11-29-ui-expect-tests.md`): each client prints what it drew as one text tree, one line per component with its variants and the action a click runs, and the runner diffs it against a checked-in expected tree. `trees/desktop/<story>.txt` is shared by web desktop and the macOS app and is promoted from web, the reference (ORI-171); `trees/ios/<story>.txt` is iOS's own.

- **No free text.** A node says only what the components catalogue names: variants and an action. Items and ghost rows carry `path:<path>` (whitespace, `|` and `%` escaped as `%XX`), fields their `name`, chips their `kind` and `presence:standing|quiet` (whether `ori-view` says the chip shows without hover), a standing chip `place:end|after-label` (`after-label` when it starts no further from its title's start than the title's text can reach, measured from the render, so a chip drawn right after its title instead of in the column at the row's end is a diff; `chipPlace`), schedule fields and date chips `format:relative|absolute` (absolute when the label has a digit), favourites their `path`. `path`, `place` and `format` are not declared in `components.json`, so the drawn manifests leave them out.
- **Real actions.** Web stamps `data-action` (`click` marks a control with a handler and no stamp). The macOS app wraps each press handler in `pressable` (`src/desktop/src/view.rs`), which adds a zero-size `action:<name>` child that `--tree` prints; an element with no handler prints none, and presses outside the trees (sheets, pickers, palette, toasts, breadcrumbs) are not marked. iOS prints a button's action by identifier, a heuristic, because its accessibility tree shows no traits.
- **One nesting.** `contains` in `components.json` lists what each component holds, in print order. The printer moves every node under its nearest ancestor that contains it, synthesizes `implicit` containers (gutter, main area, favourites) that a client does not draw as an element, and sorts parts in `contains` order; a `sequence` component (contents) keeps its rows in draw order. `treeRoots` orders the top level.

```sh
bun scripts/parity-trees.ts <story>                              # every client this host can run, diffed against the expected trees
bun scripts/parity-trees.ts <story> --client web-desktop --promote   # rewrite the shared tree from web
bun scripts/parity-trees.ts <story> --client ios --promote           # rewrite iOS's tree
bun scripts/parity-trees.ts <story> --client desktop                 # the macOS app against the shared tree (--from-native promotes from it)
```

Each client also saves a screenshot of the render its tree came from, next to the tree: `/tmp/ori-parity-trees/<client>/<story>.png`. Web desktop is a Playwright screenshot at 1280×900, the macOS app is `ori-desktop --snap` at 1100×720 and scale 2 (the size and scene of its tree run), and iOS is the simulator screenshot the `ParityStories` suite takes beside its accessibility tree. When both desktop clients ran, `/tmp/ori-parity-trees/<story>-desktop-pair.png` puts web on the left and the macOS app on the right. The run prints the paths at the end. The screenshots are for looking at the render; they are never diffed.

The stories with trees are `draft-escape`, `draft-enter`, `draft-enter-enter-escape`, `draft-saving`, `title-edit-saving`, `today-chips` (a Today-like view whose results have an overdue chip and an overdue repeating chip), `todo-empty-inline`, `todo-page-full` (every field set, comments open), `view-texts` (a blank text, a multi-line text, a folded heading), `view-grouped-texts`, `selection-three` (the selection pill; no iOS tree, its `ios.skip` says why), `palette`, `palette-typed`, `trash` and `agents`.

A story's setup is one list of `steps`, the same for every client (`Step` in `scripts/parity-lib.ts`): hover, expand, fold, add (the row's Add control) or right-click a row by its title, select and shift-click rows, open comments, close metadata, press keys, type text, fail writes for a toast, and `hold` the writes to an API route so the story ends while they are in flight (on web a route handler that never answers, on iOS the app's `-oriHold <route>`, on the macOS app the look server's `/hold?route=` that `runDesktop` calls where the step stands). Each client carries a step out with its own input. Web runs them through `runWebSteps`. The macOS app runs them through `runDesktop`: they become a Rune `--script` on the settled page, a title resolves to its row's element keys through a `--tree` of the script so far, keys are Rune key events with Control as Cmd, and `--settle` waits until no call is in flight and the sync dot is gone, or five seconds when a held call keeps one in flight (`settle_ready` in `src/desktop/src/main.rs`). A story whose steps the macOS app cannot carry out yet keeps a hand-coded `desktop.scene` (`src/desktop/src/app.rs`). iOS runs them in `ParityStories.swift`: a right click is a long press, a hover is nothing, Add is the `+`, Edit is Rename in the row's menu, Enter is Return and Escape comes from the simulator's hardware keyboard. `ios.steps` replaces the shared steps with iOS's own (`details`, `palette`, `trash`, `tap` a button by its label) where it has no counterpart yet: `draft-saving` types `[] ` into the `+`'s draft, and `title-edit-saving` renames through the prompt. The look seed has a `showcase` folder with a todo that has every field set and two comments, and two `Parked` views of the weekly todos with texts (a multi-line text is a file shown as content on web).

Interaction stories end an interaction and print the tree after its last step: `draft-escape` (Add, then Escape keeps a blank text), `draft-enter` (Enter's continuation, through `ori-view`'s `enter_draft` on the macOS app) and `draft-enter-enter-escape` (EDT-06's one blank line); `draft-saving` (a held create: the submitted todo as a saving draft row with Enter's continuation open) and `title-edit-saving` (a held rename: the row with its new title as saving, from the frame its editor closes) end mid-flight (ORI-217). They write to the look seed, so they come last in `stories.json`.

## Where the checks run

`bun run test` runs the checks Linux can and reads the Mac's verdict for the rest:

- `scripts/parity.test.ts` runs `bun scripts/parity.ts --check`, which fails on a command gap with no exception, catalogue or `HANDLES` drift, and a stale or invalid exception.
- `scripts/parity-web.ts`, a stage of its own, draws every story in web desktop and web phone on a fresh look server each and fails when web desktop's tree differs from `trees/desktop/<story>.txt` or what either drew differs from `drawn/<client>.json`. A diff has to repeat to count.
- `scripts/parity.test.ts` also reads `report.json` and fails on any `diff` or `error` there that no mask covers, on a mask that matches nothing or now passes, and on a verdict whose inputs (`INPUTS` in `scripts/parity-verdict.ts`) changed and which is older than a day (two for iOS).

The Mac writes `report.json` with `scripts/parity-mac.ts`: the desktop's `cargo test --release --tests` and every story's tree for the macOS app and web desktop (the `native` section), and iOS's trees through `ParityStories` (the `ios` section). Each result is `ok`, `diff` with the unified diff, or `error`, with the time, changeset and commit it ran against and a hash of its inputs. A section runs only when its inputs changed: `native` after each app build (the desktop's auto-apply runs `parity-mac.ts --install`, which starts it) and every 30 minutes while the Mac is awake (launchd `com.taylor.ori-parity`, log `/tmp/ori-parity.log`); `ios` at most every 20 hours, and never beside another `xcodebuild`. `bun scripts/parity-mac.ts --force` on the Mac runs both now.

A failing result has two legal moves: fix the client, or mask the difference in `../behavior/parity-exceptions.json` with `{ "subject": "tree:<story>", "client": "desktop", "pa": "PA-nn" }` or `"todo": "<todo path>"` (`cargo-tests` for the desktop's suite).
