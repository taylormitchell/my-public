# Parity

Which client lacks what. The four catalogues and their terms are in `drawer/2026-11-29-parity-schema.md` ("Taxonomy and terms"): commands and surfaces (`scripts/parity.ts`, `commands.md`), and components and objects, checked here by drawing seeded stories in each client (ORI-183). The component check reports; it does not fail.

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

- **No free text.** A node says only what the components catalogue names: variants and an action. Items and ghost rows carry `path:<path>` (whitespace, `|` and `%` escaped as `%XX`), fields their `name`, chips their `kind`, schedule fields and date chips `format:relative|absolute` (absolute when the label has a digit), favourites their `path`. `path` and `format` are not declared in `components.json`, so the drawn manifests leave them out.
- **Real actions.** Web stamps `data-action` (`click` marks a control with a handler and no stamp). The macOS app wraps each press handler in `pressable` (`src/desktop/src/view.rs`), which adds a zero-size `action:<name>` child that `--tree` prints; an element with no handler prints none, and presses outside the trees (sheets, pickers, palette, toasts, breadcrumbs) are not marked. iOS prints a button's action by identifier, a heuristic, because its accessibility tree shows no traits.
- **One nesting.** `contains` in `components.json` lists what each component holds, in print order. The printer moves every node under its nearest ancestor that contains it, synthesizes `implicit` containers (gutter, main area, favourites) that a client does not draw as an element, and sorts parts in `contains` order; a `sequence` component (contents) keeps its rows in draw order. `treeRoots` orders the top level.

```sh
bun scripts/parity-trees.ts <story>                              # every client this host can run, diffed against the expected trees
bun scripts/parity-trees.ts <story> --client web-desktop --promote   # rewrite the shared tree from web
bun scripts/parity-trees.ts <story> --client ios --promote           # rewrite iOS's tree
bun scripts/parity-trees.ts <story> --client desktop                 # the macOS app against the shared tree (--from-native promotes from it)
```

Each client also saves a screenshot of the render its tree came from, next to the tree: `/tmp/ori-parity-trees/<client>/<story>.png`. Web desktop is a Playwright screenshot at 1280×900, the macOS app is `ori-desktop --snap` at 1100×720 and scale 2 (the size and scene of its tree run), and iOS is the simulator screenshot the `ParityStories` suite takes beside its accessibility tree. When both desktop clients ran, `/tmp/ori-parity-trees/<story>-desktop-pair.png` puts web on the left and the macOS app on the right. The run prints the paths at the end. The screenshots are for looking at the render; they are never diffed.

It reports only; it is not in `bun run test`. The stories with trees are `todo-empty-inline`, `todo-page-full` (every field set, comments open), `view-texts` (a blank text, a multi-line text, a folded heading), `view-grouped-texts`, `selection-three` (the selection pill; no iOS tree, its `ios.skip` says why), `palette`, `palette-typed`, `trash` and `agents`.

A story's setup is a few steps per client: web runs `web` steps through `runWebSteps` (`scripts/parity-lib.ts`, shared with the component check), the macOS app a named `scene` (`src/desktop/src/app.rs`, as the look pass's scenes), iOS the steps in `ParityStories.swift`. The look seed has a `showcase` folder with a todo that has every field set and two comments, and two `Parked` views of the weekly todos with texts (a multi-line text is a file shown as content on web).
