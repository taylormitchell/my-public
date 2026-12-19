# Rust screen experiment: report

Written 2026-12-06 for `tools/ori/todos/strategy-keeping-oris-clients-consistent/experiment-an-executable-rust-screen-representation-desktop-only-consumer`, the bounded experiment in [consistency.md](consistency.md) section 7. Everything is in the Tide fork `rust-screen` (`~/forks/my/rust-screen`), not landed. "Observed" means a command run this session, quoted below; anything else is marked.

## What changed

**Core (`core/ori-view`, `core/ori-store`): +898 / −21 lines, 236 of them tests.**

- `ori-view/src/screen.rs` (new, 465 lines, 139 of them two expect tests). `View::screen(options, request)` answers `{ rows, screen }` from one build: `rows` exactly as `rows(options)` answers them (the content: texts, chips, items), `screen` the page region as a tree. `View::screen_parts` returns the same with the tree typed, for in-process clients. Request: `{ client: <commands::Client>, ui: { metadataFlipped } }`. It lives in `ori-view`, not a new crate, because it needs the typed `Row` with the resolved item (the rows JSON carries only an `ItemRef`), `Chip`, `field_block` and `commands::Client`, and because the wasm module and `ori-ffi` already bundle `ori-view`, so it needed no new binding glue.
- A node is `{ component?, variants, action?, key?, index?, reveal?, children }`: a component id from `design/workbench/components.json`, its variants as the expect trees print them (`presence`, `place`, `format`, `path` included), the command id or UI verb a press runs, the row key it draws (`header:<path>` for the page's own item), a chip's index into its row's `chips`, `reveal: "hover"` for quiet chips, and children in `contains` order. A row the catalogue does not name (a comment, Add a comment, a detail) is a node without a component, which printers walk through. No sizes, colours, coordinates or text.
- It covers the identity line and the header glyph, the header fields and the page metadata drawer, contents with items (gutter with Add and the drag handle, glyph, label, fold, standing and quiet chips, the Open control, disclosure), inline field rows and drawers, ghost rows, group headings, filtered rows, previews, loading and error rows, and the Comments section. It does not cover the shell, the trash page, Cards/Icons tiles or the file editor.
- `ori-view/src/selection.rs` (new, 351 lines, 97 of them tests): the row cursor and selection rules (ORI-176) as a state machine. `select(request)` is the JSON entry (`{ lines, state, event }` in, `{ state, error, focus, blur, message }` out), and `selection::apply(&[Line], Selection, Event)` is the typed one. Line ids are the client's own opaque ids: the desktop passes line uids, so a selection follows a row through a rename or move. Events: `click`, `handle-click`, `escape`, `extend`, `select-all`, `move`, `edit`, `stop-editing`, `toggle`, `section`, `band`, `clear`.
- `ori-store`: `build` takes an optional `options.screen` and then calls `screen_parts` instead of `rows`; `Built.screen: Option<Node>`. It is unchanged without the key, and a test asserts it.
- `commands.rs`: `item_of` and `addable_fields` extracted, so the Add control's availability has one owner (it was the desktop's `page::with_addable`, a `commands` call per field row). `fields.rs`: `detached_block`. wasm: `View.screen` and `select` were exported and rebuilt with `bun run build:view` on my-pc for the boundary check below, then removed again before landing (the coordinator's decision: no web bundle growth until web consumes them); the landed wasm differs from main's by 488 bytes, from the `commands.rs` refactor.

**Desktop (`src/desktop`): +462 / −420 lines, so +42 net.**

- Drawing (+393 / −301): `view.rs` draws the page region from the tree. Each line holds its node (bound by row key once per build). The parts drawn are the node's children. Press handlers come from one dispatch on `(component, action)` (`press` and `give` in `view.rs`) onto the existing `Tab` methods. The parity marker is serialised from the node by one function (`tag`), and `variant:` markers come from node variants.
- Deleted: `component_tag`, `marker_tag`, `variant_path`, `field_controls`, `add_control`, the `Kind`-based `glyph`, `page::with_addable`, `Tab::has_drawer`, the hand-written part choices in `entry_row`, `line_view`, `other_row`, `header`, `field_row` and `rows` (the `glyphless`, `document` and `addable` flags), and the `Kind` fields `Field.addable`, `Field.adding` and `Preview.number`.
- `page::Kind` stays, still 17 variants. Behaviour code in `tab.rs`, `outline.rs`, `commands.rs` and the rest reads it for content (text, counts, collapsed state) and to decide what a press does. The tree removed the part of the mirror that chose components, not the part that carries data.
- Draft lines get a local node (`item [type:<draft kind> placement:placed]` with the drag handle and label, action `edit`), the one local fork.
- Selection (+69 / −119): `selection.rs` went from 167 to 115 lines, keeping only client work: band hit testing, unfolding before Select section, opening the menu on a handle click, mapping uids to ids. `outline.rs` sends `escape`, `move` and `extend`. Deleted: `selectable`, `host_of`, `select_only`, `select_to`, and the rule bodies of `extend_selection`, `toggle_picked`, `select_all`, `band_to`, `row_press`, `handle_click` and `select_section`.
- Plumbing: the page build sends `screen: { client: { platform: "desktop", input: "pointer" }, ui: { metadataFlipped } }`, and a `--screen <file>` flag writes the active tab's tree and hovered row key.

**Scripts:** `scripts/parity-trees.ts --client desktop` also prints the realisation check: the `screen` tree (quiet chips kept only in the hovered row) printed through the same `canonical` and `print` as the drawn tree, diffed with the drawn `page` subtree. +44 / −5.

Web and iOS behaviour is unchanged.

## How to try it

In the fork on the Mac (`ssh my-macbook`, `export PATH=$HOME/.local/bin:$HOME/.bun/bin:$HOME/.cargo/bin:/opt/homebrew/bin:$PATH`):

```sh
cd ~/forks/my/rust-screen/tools && bun install --frozen-lockfile
cd ori && bun core/scripts/build-node.ts                       # the look server needs the Node engine after a core change
cd src/desktop && cargo build --release && cargo test --release --tests
cd ../.. && bun scripts/parity-trees.ts today-chips --client desktop   # two verdicts: expected tree, and realisation
diff /tmp/ori-parity-trees/desktop/today-chips.screen.txt /tmp/ori-parity-trees/desktop/today-chips.page.txt
src/desktop/target/release/rows /tmp/rs-bench/my drawer > /dev/null    # build times (/tmp/rs-bench/my is a copy of drawer)
ORI_DESKTOP_WORKSPACE=http://127.0.0.1:4795/api ORI_DESKTOP_PAGE=home src/desktop/target/release/ori-desktop   # against `bun src/desktop/scratch-server.ts 4795`
```

On my-pc:

```sh
cd ~/forks/my/rust-screen/tools/ori/core && cargo test --release -p ori-view -p ori-store
cd .. && bun core/scripts/build-node.ts && bun run typecheck && bun run test
```

## Evidence of correctness

**Desktop suite** (Mac, `cargo test --release --tests` in `src/desktop`, final state of the fork): every test binary `ok`, including `selection` (1 passed), `pages`, `editing`, `switch`, `tabs`, `frames`, `markdown`, `html`, `keys`, `commands`, `motion` and `sync`, plus 18 unit tests. Core: `cargo test --release -p ori-view -p ori-store` 14 + 5 passed (Mac and my-pc).

**Expected trees** (Mac, `bun scripts/parity-trees.ts <story> --client desktop`): `desktop: matches design/parity/trees/desktop/<story>.txt` for all seven target stories (`today-chips`, `todo-empty-inline`, `view-texts`, `view-grouped-texts`, `selection-three`, `todo-page-full`, `agents`) and for the six other stories with trees (`draft-escape`, `draft-enter`, `draft-enter-enter-escape`, `palette`, `palette-typed`, `trash`). No masks were needed; `parity-exceptions.json` has no desktop tree mask, and none was added.

**Realisation check** (same runs): `desktop realisation: screen matches what the app drew` for 12 of 13 stories, all seven target stories included. `trash` differs by design: the desktop draws `page [kind:trash]` with no children, while `screen` describes the home folder under it, because the trash page is outside the tree. Before the desktop drew from the tree (worker B1), the same check already passed on the same 12 stories, so `screen`'s port of the desktop's drawing decisions was right before anything depended on it.

`today-chips`: the tree from `screen` and the `page` subtree the desktop drew are byte-identical (`diff today-chips.screen.txt today-chips.page.txt` prints nothing):

```
- page [kind:folder state:ideal]
  - identity-line
  - metadata-drawer [place:page state:closed] (toggle)
  - contents [kind:entries state:ideal]
    - item [path:chores/fix-the-drawer placement:result type:todo] (item.open)
      - gutter
        - add-control (create)
        - drag-handle (menu)
      - glyph [state:ready type:todo] (todo.toggle)
      - label [type:todo] (rename)
      - chip [format:relative kind:overdue place:after-label presence:standing]
      - open-control (item.open)
      - disclosure (toggle)
    - item [path:chores/water-the-plants placement:result type:todo] (item.open)
      … same parts …
    - item [path:views/Today/work-on-the-puzzle.md placement:placed type:text] (edit)
      - gutter …, - label [type:text], - open-control (item.open)
    - item [path:views/Today/maybe.md placement:placed type:heading] (edit)
      - gutter …, - label [type:heading], - fold (toggle), - open-control (item.open)
```

In the drawn tree, `place:after-label` is measured from the render (`chipPlace`) and `screen` states it as the intent, so the check now verifies placement against the tree rather than against web.

**Look:** worker B2 compared the 13 stories' screenshots before and after the redraw with `magick compare -metric AE`. 10 were identical. `todo-page-full` and `trash` differed only in clock text in comment bylines and trash dates (0 px when run in the same minute). `palette-typed` differed inside the palette's result list in two of four runs and was 0 px when run alone (the palette code is untouched). I did not repeat the screenshot comparison after the selection change.

**One row's drawing, before and after** (`entry_row` in `view.rs`; excerpts):

```rust
// before: the desktop decides which parts a row has from Kind and flags
let disclosure = if document && heading.is_some() {
    pressable(disclosure(!folded, t).key(format!("fold:{uid}")), "toggle", on(id, move |tab| if let Some(i) = tab.index_of_uid(uid) { tab.activate(i) }))
} else if document && line.row.expandable {
    pressable(disclosure(line.row.expanded, t).key(format!("disclose:{uid}")), "toggle", on(id, move |tab| if let Some(i) = tab.index_of_uid(uid) { tab.toggle_expanded(i) }))
} else { el().w(24.0) };
if !glyphless { item = item.child(glyph(id, line, t)).child(el().w(GLYPH_GAP)); }
item = item.child(if matches!(line.row.kind, Kind::Text { as_file: false, .. }) { action_marker("edit", None) } else { action_marker(if line.row.editable() { "rename" } else { "item.open" }, Some(&field)) });
for (n, chip) in chips.iter().enumerate().filter(|(_, chip)| chip.standing) { item = item.child(row_chip(chip, value, t).key(format!("chip:{uid}:{n}:{}", chip_kind(chip))).ml(6.0)); }
for (n, chip) in chips.iter().enumerate().filter(|(_, chip)| hovered && !chip.standing) { hover = hover.child(row_chip(chip, value, t).key(…)); }
item = item.child(hover.child(activates(open_control(t).key(format!("open:{uid}")).child(action_marker("item.open", None)), id, uid)));
// … and a separate component_tag(row) re-derives the same choices as a string for the parity marker
```

```rust
// after: the node says which parts exist and what each press runs; Rune only draws them
let disclosure = if let Some(fold) = part(node, "fold") {
    drawn(disclosure(!folded, t).key(format!("fold:{uid}")), fold, &at, t)
} else if let Some(disclose) = part(node, "disclosure") {
    drawn(disclosure(line.row.expanded, t).key(format!("disclose:{uid}")), disclose, &at, t)
} else { el().w(24.0) };
if let Some(glyph) = part(node, "glyph") { item = item.child(self::glyph(glyph, &at, line, t)).child(el().w(GLYPH_GAP)); }
for chip in chips(false) { item = item.child(row_chip(chip, &at, t).map_or_else(el, |chip| chip.ml(6.0))); }
if hovered { for chip in chips(true) { hover = hover.child(row_chip(chip, &at, t).unwrap_or_else(el)); } }
if let Some(open) = open { hover = hover.child(drawn(open_control(t).key(format!("open:{uid}")), open, &at, t)); }
// drawn() attaches the handler press() maps (component, action) to, and the action marker; the row marker is tag(node)
```

**Timings** (Mac; `target/release/rows /tmp/rs-bench/my drawer`, 2,712 rows; the first run after a build is cold and left out):

| | first build | rebuild, nothing changed |
| --- | --- | --- |
| baseline, quiet Mac (frozen copy of the unchanged fork) | 164.9, 168.0 ms | 13.3 to 13.4 ms |
| tree as JSON (B1/B2) | 162 to 184 ms | 31 to 34 ms |
| tree typed in process (final) | 173.1 to 176.5 ms | 17.3 to 20.3 ms |
| side by side under load (load average 5.5), baseline vs final | 367 to 650 vs 316 to 453 ms (noise) | 15.7 to 17.5 vs 21.5 to 22.1 ms |

So the tree costs about 4 to 6 ms per rebuild of a 2,712-row page in process. With the tree as JSON, the cost was about 18 ms: serialising 2.4 MB (3.7 to 4.1 ms), ori-store parsing it (11.3 to 12.1 ms) and the desktop deserialising it (4.6 to 5.0 ms). Building the tree itself takes 4.6 to 4.9 ms (B2's split). First builds are within noise. The page builds on the worker thread, off the window's frames.

`tests/frames.rs` (final run): big page type p95 3.29, cursor 2.14, scroll 1.06, rebuilt page lands 5.67 ms (budget 8; baseline 2.46, 2.10, 0.91, 5.18 on a quieter Mac). Normal page 0.76, 0.40, 0.08, 0.53 ms (budget 4; baseline 0.70, 0.46, 0.08, 0.47). One of worker D's runs failed the big-page budget at 8.83 ms; three reruns passed at 5.43 to 6.96. The rebuilt-page frame drops the previous build's nodes on a spawned thread (B2 measured 9 to 10 ms without that). A selection event costs 0.07 to 0.2 ms at 2,700 lines (D's measurement).

**Across wasm** (my-pc, observed): `bun run build:view` rebuilt the committed module (996,541 to 1,093,633 bytes). A Bun script loaded it, put a look server page's `/get` and `/list` answers into a wasm `View`, and called `screen`. For `home` (10 rows) it answered in 5.6 ms with the same tree shape as the desktop's. With `input: "touch"` the same page drops the gutter, the Open control and the quiet chips and keeps glyph, label, fold and disclosure. `select` answered a shift-click over the same rows. The script is `wasm-screen.ts` in the lead session's scratchpad, not checked in.

**my-pc** (`bun run typecheck`: exit 0; `bun run test`): every stage passed except `web` and `parity web`. `parity web` fails on the `error` story's components (`Page state:error -> ideal`), and `bun scripts/parity-web.ts` run in `~/my` fails the same way, so the failure predates this work. The `web` failure was one journey (`a todo's menu has one agent command…`, a copied link not arriving within 5 s). It passed three times when run alone, with the fork's wasm and with main's, so it is flaky under load. The first `bun run test` also failed two tests because the fork had no `core/dist/ori-node.node` (forks do not sync it); after `bun core/scripts/build-node.ts` both passed.

**Not verified:** nothing on iOS or in Swift was built; the UniFFI surface below is a reading, not a build; the app was not used by hand in a real window (all desktop evidence is headless renders, the test suite and the parity runner); web's own rendering was not compared with `screen`.

## Integration ergonomics and tradeoffs

**Counts.** `screen` reads three `Client` fields. `input` decides the gutter, the Open control and quiet chips, and only `pointer` draws them (keyboard counts as touch, an unmade decision). `config.opencode_servers` and `handles` decide whether Add is offered beside a field. The desktop's tree depends only on `input`. No node kind is forked by platform. One local node exists (drafts), and three page kinds are outside the tree (trash, tiles, file editor).

**What was natural.** The gutter, the Open control and the hover-revealed chips. "A part is drawn if the node has it" removed the desktop's `glyphless`, `document` and `addable` flags and its per-field `commands` call. Chips joined to rows by index. Making the parity marker a serialisation of the node removed a second copy of every drawing decision (`component_tag`). The realisation check is per client and needs no web run. Driving selection through events was natural too: Escape, move, extend, band, click and handle-click each map one to one onto a key or press, and `focus` in the answer replaced hand-written scroll code.

**What was awkward.**

- The same `(component, action)` means different things by context. `glyph/todo.toggle` acts on the page or on a row. `add-control/create` belongs to a field or an entry. `item/edit` is a text editor or a press on shown content. The dispatch needs the owner node, so actions as bare strings are underspecified. Typed actions with their target would fix it, which is step 2 of section 7 (effects).
- The tree said things the desktop ignores. The `label type`, `placement` and `path` variants go unused, because fonts and keys come from the row data.
- The desktop needs things the tree lacks: the heading's `#` marker and folded `⋯`, the comment glyph, the clear ×, the Blocker button, the description chevron, heading fonts. These are content or look, so they rightly stay local, but each is a place where web and the desktop can still differ.
- The tree did not shrink `page::Kind`, because behaviour code reads it for content and for what a press does. The page did not come out smaller: `view.rs` grew by 49 lines, since the dispatch and the generic marker replaced roughly as much as they removed.
- For selection, the client keeps a second state (`Tab.cursor` as an index, the machine's cursor as an id) and maps both ways on every event. `press_selects` stays local, because a selecting press's blur has to outlive the press. Select section still unfolds in the client and asks again.

**Where the boundary wanted to be.** The tree decides which parts exist, in what order, with which variants and what a press means. Rune decides how they look, what text they show (from the rows) and how a gesture becomes a press. That line held everywhere except actions, which want to be typed effects rather than strings. Hover, focus and caret stayed local: the tree marks quiet chips `reveal: hover` and takes no hovered row, so a pointer move never crosses the boundary. The realisation check receives the hovered row from the client to apply that rule. Text editing (caret, IME, text selection) never entered the tree; the selection machine holds only which row is edited.

**The JSON shape across wasm** is small per node, but it scales with rows: 2.4 MB for 2,712 rows, and the round trip cost more than building the tree. In process the fix was to keep it typed. For web, a page rebuild would serialise the whole tree through wasm and parse it in JS (about 4 ms plus a JS parse of 2.4 MB, inferred from the Rust timings, not measured in a browser). Web would want the tree per row, or diffed, before it rendered from it.

**What Swift would look like** (reading, not built). Today iOS gets rows as JSON from `PageStore.build` and decodes them with Codable. The tree fits the same path: a recursive `struct Node: Decodable` with `component: String?`, `variants: [String: String]`, `action: String?` and `children: [Node]`, which Swift arrays allow. A typed UniFFI record would need checking, because a record that contains itself may not be supported by the generator. Components and actions as strings mean Swift `switch` statements on strings, with no exhaustiveness check. Generating enums for component ids and command ids (section 7's `CommandId`) is what would make an unhandled node a build error in Swift. `select` is a flat request and answer and maps directly to UniFFI records.

**Shared code a platform does not use** (Taylor's question). The iOS app links `ori-ffi` as a static library built with `lto = true`. Rust code that no exported symbol reaches is dropped at that link, and Xcode dead-strips the rest. On my-pc, `libori_ffi.so` built before and after has text 12,622,007 and 12,656,055 bytes, +34 KB (0.27%). `selection` is not called by `ori-ffi` and left only about 24 tiny symbols, serde helpers of about 21 bytes each kept through shared vtables. `screen` does reach the iOS binary even though iOS never asks for it, because `ori-store`'s `build` branches on `options.screen` at runtime and the linker cannot see that iOS never passes it. Most of the 34 KB is that, inferred from the symbol counts. The wasm grew by 97 KB (+9.7%) while it exported both functions, and returned to main's size (+488 bytes) once the exports were removed, which confirms the same stripping there. At these sizes, cargo features or a crate split are not worth the extra reasoning: features double the build matrix and hide code from the type checker in some builds. Revisit only if a single platform-only module passes a few hundred KB, or if web's bundle budget starts to matter. For web the cheaper lever is not exporting what web does not call.

**Contract questions found** (all six settled by the coordinator for Taylor on 2026-12-06 and recorded as ORI-196: they follow Ori web; the machine and desktop changed, the catalogue did not):

1. The old selection rule says a new range never starts from an ended selection's anchor. The desktop keeps the anchor after the selection ends, so Shift-click after Escape extends from the old anchor. The machine ports the desktop's rule. Which is right?
2. Cmd-click clears the selection and moves the anchor, like a plain click. The old rule only says it never selects. Should it leave the anchor?
3. Escape from an editor whose row has vanished: the desktop selects a neighbour. The machine needs the client to name it. Is a neighbour the rule?
4. Extend selection with no row cursor now starts from the first row, the machine's rule. The desktop did nothing before. Which is intended?
5. Should keyboard-only input draw the hover cluster? The tree treats it like touch.
6. Comment rows have no component in `components.json`, so their drag handle prints as a stray gutter at the tree's top level (`todo-page-full.txt`, from web). Should the catalogue add a comment component?

## Recommendation

**Recommended: keep the shared state machine and the tree as an oracle; do not move web's or iOS's rendering onto the tree.** The desktop came out correct but not smaller, and section 7's own rule ("if the desktop's page came out smaller and the trees match, plan web's row components on the tree") is half met.

- **For the tree:** it realised exactly on every target story with no masks, needed one `Client` field for the desktop and no forks, and costs 4 to 6 ms per large rebuild in process. It is a better oracle than web's capture. But rendering from it did not remove code where the drift lives. The desktop's part choices were already in Rust and moved to `ori-view`; `page::Kind`, every content decision and every press's behaviour stayed in the client. Web would pay the most (a re-render of its row and header components from a 2.4 MB-per-page tree) for the same result.
- **For the state machine:** it deleted the desktop's copy of the selection rules (the selection change is 50 lines smaller net), its rules are now unit-tested in Rust, a selection event costs under 0.2 ms, and its first port surfaced three questions about. Web's `EntryList` and iOS each still implement themselves.

Options, recommended first:

1. **Extend the behaviour, use the tree as a check.** The next slice:
   1. Land the core (`screen`, `selection`) and the desktop changes, after the owner reads the diff.
   2. Web's selection goes through `select` in wasm, with its journeys as the acceptance test.
   3. A web realisation check on Linux in `bun run test`: `parity-web.ts` calls `screen` for each story's page in the browser and diffs it with web's drawn tree, so web is checked against the Rust tree without rendering from it, and the tree replaces web's capture as the reference for what it covers.
   4. Then section 7's step 2 (typed effects for actions), which is where the dispatch ambiguity above points.
2. **Stop here.** Land the selection machine and the desktop's consumption of it, keep `screen` only behind the desktop's realisation check, and keep web as the reference.
3. **Render web from the tree.** Not recommended now: the largest rewrite for the client with the least drift, and the tree would first need per-row or diffed delivery across wasm.

**Decided** (coordinator for Taylor, 2026-12-06): land the experiment with option 1's direction, drop the wasm exports until web consumes them, and settle the six questions by web's current behaviour, else macOS Finder conventions, recorded in the behaviour catalogue. The next steps are queued as todos beside the experiment's: web selection through the state machine, a web realisation check against the tree, and typed effects.

## Addendum: re-evaluated against ergonomics (2026-12-06)

Taylor's correction, relayed by the coordinator: fewer lines or smaller apps was never the goal. Matching behaviour across clients is the main thing; larger bundles and some build or runtime cost are fine if not noticeable. The real question is ergonomics: whether writing app code against a Rust-owned tree is awkward or unintuitive, slows progress, or makes agents introduce bugs. The recommendation above weighed "the page did not come out smaller" too heavily; against these criteria it changes.

**How natural the desktop code was to write.** Observed: the redraw was done by one Sonnet worker in one pass (B2), with every expected tree matching, the realisation check passing and 10 of 13 screenshots pixel-identical (the rest clock text and a flaky palette ordering). The selection consumer (D) was also one pass with the existing tests green. Inferred from reading the result: the shape the code settles into is a component map, "draw this part if the node has it, bind its press through one table", which is the ordinary pattern for rendering a view model and needs no new concepts. Rune drawing stayed exactly where it was. No worker reported confusion about the tree itself; what they reported was the edges below.

**Which changes get easier or harder** (inferred from the desktop code before and after, not from timed change drills):

- *A new row type or part* (a new chip kind, a new control in the hover cluster): easier to get consistent. The decision is made once in `screen.rs` with a unit expect test; each client adds one arm to its component map, and the realisation check fails on any client that does not draw it, with the node in the diff as the work order. Before, each client decided independently whether to draw it and stamped its own parity tag.
- *A new action on a part, or a change to when a part shows* (Add only when `item.insert-below` applies, the drawer's open rule): easier. Availability lives in Rust; clients only bind the action string to a handler, and an unbound action shows as a realisation diff.
- *A visual-only change* (spacing, colour, font, hover fill): unchanged. It stays in the client and never touches the tree.
- *A platform-only tweak*: harder. It is either a `Client` parameter in `screen.rs` (a Rust change, and for web a wasm rebuild and commit) or a local node the client builds itself, which the realisation check cannot see. The first is the right one for behaviour, but the edit loop for a web designer becomes Rust plus `build:view` instead of a hot-reloaded TSX change.
- *Content* (chip text, labels, field values): unchanged; it was already `ori-view`'s rows.

**Where an agent would trip** (each seen in this experiment or inferred from the code):

1. *Two sources per row.* Structure comes from the node, content from the row it is joined to by `key` (chips by `index`). The desktop still picks fonts from `page::Kind` although the node's `type` variant says the same thing, so the two can drift, and an agent will reasonably read whichever it finds first.
2. *Context-dependent action strings.* `glyph/todo.toggle` means the page's todo or a row's, and `add-control/create` a field's or an entry's. The dispatch needs the owning node, and nothing types that, so an agent adding a part can bind the wrong handler and only a story that exercises it would notice.
3. *What belongs in the tree versus locally* is a judgment call. The heading `#` marker, the comment glyph, the clear × and the Blocker button stayed local. A control an agent adds locally with a press handler is invisible to the realisation check, which only verifies nodes the tree has: the same silent-drift hole as today, smaller.
4. *Stringly component ids.* A typo in a component or action name draws nothing or binds nothing. The realisation check catches it when a story shows that part, but the compiler does not.
5. *Hover and local nodes.* `reveal: hover` and the draft rows' local nodes are rules an agent has to know about. The check handles hover only because the client reports its hovered row.

All five are fixable in the core rather than by documentation: typed node kinds and actions generated for TypeScript and Swift (section 7's `CommandId`, extended to components); actions that carry their target, so the dispatch needs no context; the node carrying the content a part draws, so there is one source per row; and the realisation check flagging any drawn `action:` marker or `data-action` that no node accounts for, which closes hole 3 mechanically.

**What a web consumer would look like.** Web already gets its rows from `ori-view` through wasm, so the call is `screen` instead of `rows`.

- A part map from node ids to React components (`{ item: Row, gutter: Gutter, glyph: Glyph, label: Label, chip: Chip, "open-control": OpenControl, disclosure: Disclosure, fold: Fold, field: Field, ... }`), and one `<Node>` that renders the component for `node.component` with its children, keyed by `node.key`.
- Each part takes the node and its row (`rowsByKey.get(node.key)`) and binds its press with `useAction(node)`. That looks the action up in web's existing `ACTIONS` map, which is already keyed by command id, plus a few UI verbs (`toggle`, `rename`, `edit`).
- Hover needs no hook: `<Node>` stamps `data-reveal="hover"` and CSS hides it outside `:hover`, as web's quiet chips are hidden today. Caret, contenteditable and IME stay as local state inside `Label`, as on the desktop.
- `data-component`, `data-variant` and `data-action` are derived from the node in `<Node>`. Web hand-stamps 64 `data-component` and 32 `data-action` attributes across 22 files today, a mirror like the desktop's `component_tag`, and `design.e2e.ts` exists to catch it drifting.
- Re-render cost: React reconciles by key; memoising each row on node and row identity keeps a rebuild cheap. A 2,700-row page moves about 2.4 MB of tree JSON per rebuild through wasm (measured in Rust; not measured in a browser), so a large page would want the tree per row or diffed. Typical pages are small (`home`, 10 rows, answered in 5.6 ms over wasm).

**A bounded web pilot would answer the ergonomics question cheaply.** Scope: the entry rows of Document and List layouts (item rows with gutter, glyph, label, chips, Open control, disclosure and fold) behind a flag (`?screen=on`), with the header, fields, comments and shell unchanged. Re-add the wasm `View.screen` export.

The pilot is done when:

- Web's journeys and its tree stories pass with the flag on.
- Web's realisation check against `screen` passes.
- Three change drills, each given to a fresh agent with the flag on and again off, are timed and their bugs counted: add a chip kind, add an action to a row part, and a phone-only tweak.

The drills are what answer "does it slow progress or cause bugs" directly; this experiment answered it only from building the consumer. Cost estimate: the part map and `<Node>` for one region are a few hundred lines of TSX (inferred from the desktop's dispatch and parts, about 300 lines of `view.rs`), one to two days of agent time, removable by deleting the flag's branch. Fix the typed-actions and one-source-per-row edges first, or as the pilot's first step, so the pilot measures the model rather than its rough edges.

**Revised recommendation.** Run the web pilot. Under behaviour-first criteria the tree's benefit is the one that matters: one decision of which parts a row has and what each press does, with a per-client check that turns drift into a precise diff. The desktop evidence says the code against it is ordinary to write, and its sharp edges are specific and fixable in the core. Order:

1. Typed node kinds and actions with targets (narrowing the queued typed-effects todo to the tree's actions first).
2. The web rows pilot behind a flag, with the change drills.
3. Decide from the drills whether web renders from the tree everywhere and whether iOS follows.

The queued web selection and web realisation-check todos stay as they are; the realisation check is the pilot's acceptance test.

## Addendum 2: typed tree, web pilot and change drills (2026-12-06)

The coordinator approved steps 1 and 2 of the revised plan for Taylor. Both are landed.

**Step 1, the typed tree (changeset 17684).**

- `Component` is an enum, checked against `components.json` by a test.
- `Action` is an enum whose variants name the effect and carry their target, with `verb()` giving the parity verb, so printed trees are unchanged. The variants are `complete-todo`, `open-item`, `expand`, `fold-section`, `collapse-group`, `reveal-filtered`, `toggle-comments`, `toggle-metadata`, `insert-below`, `add-field-beside`, `add-inside`, `row-menu`, `field-menu`, `status-menu`, `edit-text`, `edit-field`, `rename` and `open-chip`.
- Nodes carry the content their part draws (label text and level, the whole chip, counts and labels).
- `src/client/screen-types.ts` is generated from the Rust types, and a test fails when it is stale.
- The desktop dispatches on the action alone; the owner context is gone.
- The realisation check now lists actions drawn locally that no node accounts for: heading zoom, field clear, Blocker, Add a comment and the selection pill.
- Checks (observed): the desktop suite is green, all 13 stories match their trees, and the realisation check passes on 12 of 13. On a loaded Mac, the 2,700-row page landed a rebuilt frame in 7.17 ms at p95 (budget 8).

**Step 2, the web pilot (changeset 17711, behind `?screen=on`, off by default).**

- With the flag on, Document and List item and text rows render through `ScreenRow.tsx`: a part map from `Component` to React parts that reuse web's existing leaf components (296 lines). `useAction.ts` is an exhaustive `switch` on `action.kind` over web's existing handlers (79 lines). Stamps (`data-component`, `data-variant`, `data-action`, `data-reveal`) are derived from the node in one place. The flag lives in `lib/screen.ts` (26 lines), and edits elsewhere come to about +111 / −22.
- Checks (observed):
  - 30 of 30 journeys pass with the flag on (`ORI_E2E_SCREEN=1`) and with it off.
  - The web realisation check (`ORI_SCREEN=1 bun scripts/parity-trees.ts <story> --client web-desktop`) matches the expected tree and the tree from `screen` on six stories.
  - Flag on and off differ by 0 pixels on `today-chips` and `todo-empty-inline`, with and without hover.
- Cost:
  - The wasm grew by 56.6 KB (+5.7%).
  - In headless Chromium, `screen` takes 1.10 ms against 0.22 ms for `rows` on the look seed's largest page (12 rows).
  - On a synthetic 1,200-row page it takes 48 ms plus 5 ms of JSON parse, against 10 + 1 ms for `rows`, with 1.75 MB of JSON against 0.41 MB. That is noticeable on large pages. The native build of the same tree takes about 5 ms for 2,712 rows, so most of the wasm cost is probably serialisation and the per-field Add rule, which is not profiled yet.
- What the pilot's author found:
  - Web's CSS wants wrappers (`item-main`, `item-meta`, `row-hover`) that the flat part list lacks, so the row rebuilds them by filtering children.
  - The tree's touch rule only removes parts, while web phone has its own arrangement. A folder's disclosure replaces its glyph, and a label press opens the item where the node says `rename`. PA-53 shows only overdue and reply chips on phone, but the tree passes the others. So with the flag on, phone stamps are wrong in places, and phone shows a Review chip that flag-off phone does not. The realisation check runs on web desktop only and missed this; my own probe of the look seed found the Review chip.
  - Expanded state, `hasChildren`, `rawStart` and a todo's title still come from the row, not the node.

**The change drills.**

- Setup: six fresh Sonnet agents (high reasoning), one per task and condition. Each worked in its own fork stacked on the pilot, prepared beforehand so the clock measured the change only. All six ran at once on my-pc, so the journey runs contended, and there is one sample per cell. Read the numbers as indicative.
- Prompts: identical except one line. ON: make the change for web with the flag on, the way the tree architecture intends. OFF: make it in today's components and ignore the tree.
- Acceptance: a hidden Playwright check I wrote, run afterwards against each fork's built web over a fresh look workspace in its condition. The unchanged pilot was run as a control and fails each check.
- Times are from the session's creation to idle. Context is the cached input re-read across the session, a proxy for how much the agent had to read and carry.

| Drill | Flag | Time | Steps | Context read | Files changed (excl. wasm) | Acceptance |
| --- | --- | --- | --- | --- | --- | --- |
| New chip kind ("High" for `priority: high`) | on | 13.2 min | 26 | 1.89 M | chips.rs +4, rows.ts, ItemRowView +1, components.json, diff-chips.ts | 6/6 |
| | off | 15.9 min | 35 | 2.09 M | chips.rs +4, rows.ts, ItemRowView +3/−2 (phone allowlist), journeys +34 | 6/6 |
| Folder glyph expands instead of opening (Document, desktop) | on | 18.6 min | 26 | 1.91 M | screen.rs +2/−1, ScreenRow +1/−1, ItemRowView +4/−3, journeys +15, design.e2e +1 | 6/6 |
| | off | 16.2 min | 18 | 0.86 M | ItemRowView +28/−1, journeys +12/−3 | 6/6 |
| Phone-only chip tweak | on | 18.7 min | 33 | 2.07 M | screen.rs +30/−3 (a `Client.input` rule and test), ItemRowView +2/−2, journeys +1 | 4/4 |
| | off | 6.8 min | 15 | 0.63 M | ItemRowView +2/−2 | 4/4 |

Observed details:

- **Correctness was the same in both conditions.** All six passed acceptance. None broke a journey (each run's only failures were the known flaky `a todo's menu has one agent command…` and `row cursor keys` journeys, which also fail without the change). Both conditions noticed the same contract conflicts (PRE-04 and PA-53 for chips on phone, INT-15 for the folder icon) and left the contracts alone, as told.
- **The phone task's prompt was ambiguous.** "Schedule chips are not shown on rows" was meant as the desired state. Both phone agents read it as a bug report and made schedule chips show on phone. They read it the same way, so the comparison holds, and acceptance checked that reading.
- **The tree delivered cross-client consistency for free.** The ON folder-glyph change lives in `screen.rs`, so the macOS app's folder icon expands too with no desktop edit; that agent noted the desktop expected trees need regenerating. The OFF change exists in web only, so web and the desktop now differ, and only the cross-client tree check on the Mac would show it.
- **The ON chip drill needed no web part code.** The tree already places standing chips after the label. The OFF agent had to extend phone's chip allowlist (and wrote journeys). The two paths now differ on phone: with the flag off, phone hides the High chip that flag-on shows, because PA-53's allowlist lives only in the old component.
- **Platform tweaks cost more on the tree.** The phone drill took 18.7 against 6.8 minutes and 30 lines of Rust against a 2-line TSX edit. Doing it the tree's way means a `Client.input` rule in `screen.rs`, a Rust test, a wasm rebuild and the regenerated types. The ON agent also changed the flag-off path so a shared journey held in both modes, which shows the cost of carrying two paths.
- **Rust-touching changes read more context.** Every ON drill re-read about 1.9 to 2.1 M tokens, against 0.6 to 2.1 M OFF, because the agent loads `screen.rs`, the part map and the wasm rebuild loop as well as the web components.

**Recommendation for step 3.** Move web's entry rows onto the tree for good, and drop the flag-off path for rows instead of carrying both. Then extend region by region. Decide iOS after web phone renders from the tree.

Reasons, against Taylor's criteria:

- **Behaviour match, the main goal:** the tree is where it pays. One edit changed both web and the macOS app, and every client's realisation check turns a missed arm into a precise diff. The OFF path let web and the desktop drift on the very first behaviour change.
- **Ergonomics:** agents wrote correct tree code on the first attempt in every drill, and the pilot's part map and `useAction` read like ordinary React. The real costs are a slower loop for platform-specific changes (Rust, a wasm rebuild, generated types) and more context to load. Both are acceptable under Taylor's "some cost if not noticeable", and both can shrink.
- **The flag is the worst of both worlds.** Two paths double every change and drift from each other: phone's chip allowlist, and the ON agent editing the OFF path to keep a shared journey green. A pilot should end quickly, either way.

What to do before or while switching, in order:

1. Encode web phone's arrangement in `screen.rs`: PA-53's chip set on touch, the folder disclosure in the glyph, and a label press that opens on touch. Then phone stamps are right and phone's realisation check can run. Extend the web realisation check to web phone.
2. Fix the wasm cost on large pages (profile `View.screen` at 1,200 rows; send only changed rows or skip the JSON round trip), so a 1,200-row page is not 40 ms slower.
3. One command for the Rust loop, for example `bun run screen`: it rebuilds the wasm, regenerates `screen-types.ts` and runs the screen tests, so an agent changing a part is one step from a running web.
4. Delete the old item and text row composition from `ItemRowView` and `TextItemRowView` once the tree covers phone, then move groups, filtered rows, ghosts, fields and comments, then the header.

iOS stays as it is until web phone renders from the tree. The phone arrangement it needs is the same work as item 1, and a SwiftUI part map is then a bounded pilot of its own.

## Addendum 3: web rows from the tree only (2026-12-06)

Step 3 of the plan is done for item and text rows. The flag (`lib/screen.ts`, `?screen=on`, `ORI_E2E_SCREEN`, `ORI_SCREEN`) and the old row composition are gone.

- Document and List item and text rows draw through `ScreenRow` on desktop and phone; `ItemPage` always builds the page with `pageScreen`, so `screen` runs once per build. `ItemRowView.tsx` is now `ItemParts.tsx`: the leaf parts the tree and the Cards and Icons tiles share (todo box, glyph, chips, `PhoneChips`, `ItemMeta`). `TextItemRowView` keeps the editor, rename, a grid's text cells and the section title.
- Web's stamps on these rows come from the node. Web phone no longer draws the gutter (PA-04), the agent chip and a symlink's glyph are stamped from their nodes, and `design/parity/drawn/web-*.json` changed accordingly.
- The web realisation check (desktop and phone) always runs in `scripts/parity-trees.ts`.
- Prerequisites, done first:
  - **Phone's arrangement is in the tree.** Six touch rules in `screen.rs`, each citing its PA row or contract:
    - PA-53's chip set (overdue and reply only).
    - A non-todo row's chips carry no action.
    - The folder disclosure takes the glyph's place (PA-04).
    - A todo's disclosure shows only with children.
    - A label press opens the item (PA-34, PA-35, INT-15).
    - A non-todo glyph has no action.

    Checked before the switch: with the flag on, phone drew exactly what flag-off phone drew on seven stories, with 0 differing pixels on `home` and `errands`. Pointer output is unchanged.
  - **Rebuild cost.** `View::screen` now serialises directly (it round-tripped through a `Value`). Item and text nodes carry a fingerprint, so a node the client holds comes back as a stub and keeps its identity. Web's `reuseRows` compares nested values, which also helped the old path. In headless Chromium, whole-path rebuilds with the tree were 43 to 44 ms at 1,200 rows and 77 to 81 ms at 2,700, against 45 to 46 and 77 to 78 ms without it. The first build is still 30 to 50 ms slower. After the switch, measured in Bun against main's `rows`: 22 against 19 ms at 1,200 rows and 49 against 44 ms at 2,700.
  - **`bun run screen`** runs the screen and selection tests, regenerates the types and rebuilds the wasm: about 15 s after a one-line change to `screen.rs`.
- **Checks** (my-pc, observed):
  - 30 of 30 journeys pass.
  - The web realisation check matches on 13 stories on desktop and 12 on phone (`trash` cannot run on phone: the story clicks a sidebar button phone does not have).
  - Expected trees match.
  - `bun run test` fails only `parity web` on the `error` story, which main also fails.
  - Screenshots of `home`, `errands` and `views/Today`, desktop and phone, against main: 0 differing pixels.
- **Known gap:** the tree gives an error row an `open-item` action and a press, which web's old `canOpenRow` refused. This predates the switch and also affects the desktop; a todo is to follow.

## Addendum 4: every contents row and the Comments section from the tree (2026-12-10)

Web slice `web-tree-2`. Web draws every row of a page's contents and its Comments section from the tree, in Document, List, Cards and Icons, on desktop and phone.

- **Core (`screen.rs`).** Pointer output for the rows the desktop draws is unchanged (the expected trees match). New: `Node.part` (`Part`: detail, field value, show more, add a comment, a comment and its glyph, title, tag, about, byline and open, a content part and a tile body), which names rows and parts the catalogue does not and which printers walk through; the actions `add-comment` and `show-more-lines`; a Comments row is a `comment` node with its parts; an item row with file content carries a `content` part (`state` is `image`, `loading` or `shown`); Cards and Icons tiles are the item node with a tile arrangement (a Cards tile has a body, an Icons tile has no chips or Open, a todo tile renames on touch as web did); a field value row has a gutter.
- **Web.** `ScreenRows.tsx` draws group headings, filtered, ghost, preview, loading and error rows, the Comments section, detail and show-more rows, inline field rows and drawers, comments, content rows' hand-over and tiles from nodes. Field rows and the drawer seam take their stamps and gutter from the node when the tree drew them (the page header's own drawer still stamps by hand until the header slice). Deleted: `EntryTile.tsx`, `CommentRows.tsx`, `RowView`'s per-kind switch, the view branch of `TextItemRowView`, `ContentRowView`'s hand stamps, `drawnFromScreen`, and the hand-written `data-component` and `data-action` stamps of group, filtered, ghost, preview, comment and tile rows.
- **Realisation check.** `scripts/parity-trees.ts` compares everything web drew below the header (contents and Comments, without drafts) with the tree, no longer only rows marked as drawn from nodes.
- **Local on purpose.** Drafts, the text, rename and content editors, the Retry, Show older and preview presses (their nodes carry no action, because an action would print in the trees the desktop matches), and the page header.
- **Behaviour changes.** A comment-typed result outside the Comments section now draws as an ordinary item row; comment look stays for the section only. Phone Cards tiles no longer draw a gutter (PA-04).

## Addendum 4: overnight migration, 2026-12-09 to 10

Taylor lifted the hold: every client draws only from the Rust core, then a new workbench on top. Landed tonight:

- **Workbench (19938):** four skins (macOS 1100x720, web desktop 1280x900, web phone and iOS 390x844) drawn side by side from one wasm core's pointer and touch trees, live (a press in one updates all), with a component-label overlay linked to the docs. The old iOS skin, inspector and web frame bridge are deleted. Each skin's gaps are listed in the page and in `workbench/README.md`.
- **Web contents (20051):** every contents row, the Comments section, and Cards and Icons tiles draw from the tree on desktop and phone. New `Part`s and actions in `screen.rs`; `EntryTile.tsx`, `CommentRows.tsx` and the per-kind row switch are deleted.
- **Web header (20079):** the page header, header fields and drawer seam draw from the page node on desktop; `RowGutter.tsx` and the header's hand stamps are deleted.
- **Header link gutters (20088):** the header's link values regained their gutter, which the header slice had dropped (the `row cursor keys` journey caught it on main).

- **iOS rows (20137):** item, text and heading rows, group headings, filtered rows, previews and the Comments heading draw from the tree through `PageStore.rows`, with presses through one typed-action switch; todos without children lose their trailing chevron (PA-04).

Still per client: drafts and text editing; web phone's top bar and Location sheet; section zoom; the desktop's Cards, Icons, trash and menus; iOS beyond rows; keyboard handling; navigation state. Selection still runs through the shared machine only on the desktop.

## Addendum 6: iOS rows from the tree (2026-12-10)

`PageStore.rows` answers `{rows, screen}` when its options carry `screen` (`ori-store`'s `Store::rows`; `build` already did). iOS asks with `client: {platform: ios, input: touch}` and draws item, text and heading rows, group headings, filtered rows, previews and the Comments heading from their nodes (`ScreenNode.swift`, `OriViews.swift`). Deleted: the per-kind part choices in `ItemRowView` (disclosure on every expandable row, the hard-coded phone chip set `PhoneChip.kinds`, `RowChip`), `ItemRow.chips`, the `count`, `revealed`, `collapsed`, `line` and `path` payloads of the `OriRow.Kind` cases it replaced, and `GroupHeader`'s own collapse logic. Behaviour changes, all the tree's touch rules (web phone's): a non-todo folder or file with contents shows its disclosure in place of its icon (PA-04); a todo's disclosure shows only when it has children or is expanded; a file row's icon opens it; a heading folds only in Document layout; a text row with contents shows a disclosure. Per client still: icons by item type, fonts, the status chooser on the glyph, swipe actions, context menus and the lift; chip taps open the row, as before.
