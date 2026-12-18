//! Drives the real window headless through Ori's outliner keys against a scratch Ori service, and checks the rows, the focus,
//! the caret and the workspace's files. `cargo test --release -- --nocapture` prints each step and its time.

mod harness;

use harness::{ALT, CMD, NONE, PAGE, Run, SHIFT};
use ori_desktop::client::{Http, OriClient};
use rune::{Ime, Key};
use std::time::Instant;

#[test]
fn outliner_editing() {
    let mut run = Run::start(4796);
    println!("rows: {:?}", run.texts());

    // Typing in a row, saved when the field loses focus.
    run.click("Plan the desktop client", 23);
    run.typed(" now");
    run.press("Right at end (to next row)", Key::Right, NONE);
    let focused = run.focused();
    run.check("Right at the end crosses to the next row's start", focused.as_ref().is_some_and(|(text, caret)| text.starts_with("A longer") && *caret == 0), format!("{focused:?}"));
    run.check("leaving the row saves it", run.file("plan-the-desktop-client.md").as_deref() == Some("Plan the desktop client now"), format!("{:?}", run.file("plan-the-desktop-client.md")));
    run.press("Left at start (to previous row)", Key::Left, NONE);
    let focused = run.focused();
    run.check("Left at the start crosses to the previous row's end", focused == Some(("Plan the desktop client now".into(), 27)), format!("{focused:?}"));

    // Up and Down move inside the wrapped row, then cross rows keeping x.
    run.click("Plan the desktop client now", 7);
    let mut path = Vec::new();
    while path.len() < 10 && path.last().is_none_or(|step: &Option<(String, usize)>| step.as_ref().is_some_and(|(text, _)| text != "Short note")) {
        run.press("Down", Key::Down, NONE);
        path.push(run.focused().map(|(text, caret)| (text.chars().take(12).collect::<String>(), caret)));
    }
    let landed = path.iter().map(|step| step.as_ref().map(|(text, _)| text.clone())).collect::<Vec<_>>();
    let wrapped = landed.iter().take_while(|text| text.as_deref() == Some("A longer tex")).count();
    let ok = wrapped >= 3 && landed.get(wrapped).and_then(|text| text.as_deref()) == Some("Short note") && landed.len() == wrapped + 1;
    run.check("Down walks each of the wrapped row's lines, then the next row", ok, format!("{path:?}"));
    let first = path[0].as_ref().map_or(0, |step| step.1);
    run.check("crossing keeps the caret's x (lands near offset 7, not 0)", (4..=10).contains(&first), format!("offset {first}"));
    run.press("Up", Key::Up, NONE);
    let focused = run.focused();
    run.check("Up from the next row lands on the wrapped row's last line", focused.as_ref().is_some_and(|(text, caret)| text.starts_with("A longer") && *caret > 100), format!("{focused:?}"));

    // Enter splits at the caret; the new row is a draft until it has text, then a file.
    run.click("Short note", 5);
    run.press("Enter (split)", Key::Enter, NONE);
    let focused = run.focused();
    run.check("Enter splits the row at the caret and focuses the rest", focused == Some((" note".into(), 0)), format!("{focused:?} rows {:?}", run.texts()));
    run.check("the kept half is saved", run.file("short-note.md").as_deref() == Some("Short"), format!("{:?}", run.file("short-note.md")));
    run.press("Backspace at start (join)", Key::Backspace, NONE);
    let focused = run.focused();
    run.check("Backspace at the start joins the row to the one above", focused == Some(("Short note".into(), 5)), format!("{focused:?} rows {:?}", run.texts()));
    run.check("the joined text is saved", run.file("short-note.md").as_deref() == Some("Short note"), format!("{:?}", run.file("short-note.md")));

    run.click("Last line", 9);
    run.press("Enter at end", Key::Enter, NONE);
    run.typed("Fresh row");
    run.press("Escape", Key::Escape, NONE);
    let created = std::fs::read_dir(format!("/tmp/ori-rune-spike-{}/my/{PAGE}", run.port)).unwrap().filter_map(|entry| entry.ok()).any(|entry| entry.file_name().to_string_lossy().starts_with("fresh-row"));
    run.check("Enter at the end, typing, then Escape creates the new row", created && run.texts().last().map(String::as_str) == Some("Fresh row"), format!("rows {:?}", run.texts()));

    run.click("Fresh row", 0);
    run.press("Enter at start", Key::Enter, NONE);
    let focused = run.focused();
    let i = run.index("Fresh row");
    run.check("Enter at the start of a nonempty row opens an empty row above", focused == Some((String::new(), 0)) && run.rt.state.tab().lines[i - 1].edit.text.is_empty(), format!("{focused:?} rows {:?}", run.texts()));
    run.press("Backspace in empty draft", Key::Backspace, NONE);
    let focused = run.focused();
    run.check("Backspace in an empty row removes it and goes to the end of the row above", focused == Some(("Last line".into(), 9)), format!("{focused:?} rows {:?}", run.texts()));

    // Escape in an empty draft keeps it as a blank text (EDT-06), as on the web: `ori-view`'s exit rule decides.
    let blanks = |run: &Run| std::fs::read_dir(format!("/tmp/ori-rune-spike-{}/my/{PAGE}", run.port)).unwrap().filter_map(|entry| entry.ok()).filter(|entry| entry.file_name().to_string_lossy().starts_with("untitled")).count();
    let before = blanks(&run);
    run.tap(&format!("add:{}", run.uid("Last line")));
    run.settle();
    let drafted = run.rt.state.tab().focused().is_some_and(|i| run.rt.state.tab().lines[i].row.is_draft());
    run.press("Escape (empty draft)", Key::Escape, NONE);
    run.settle();
    let after = blanks(&run);
    run.check("Escape in an empty draft keeps it as a blank text", drafted && after == before + 1, format!("drafted {drafted} blanks {before} -> {after} rows {:?}", run.texts()));

    // Tab and Shift-Tab move the row into the todo above and out again.
    run.click("Plan the desktop client now", 4);
    run.press("Tab (indent)", Key::Tab, NONE);
    let i = run.index("Plan the desktop client now");
    let line = &run.rt.state.tab().lines[i];
    let detail = format!("depth {} path {} focused {:?}", line.row.depth, line.row.path, run.focused());
    run.check("Tab moves the row into the todo above, keeping focus and caret", line.row.depth == 1 && line.row.path.contains("buy-groceries/") && run.focused() == Some(("Plan the desktop client now".into(), 4)), detail);
    run.press("Shift-Tab (outdent)", Key::Tab, SHIFT);
    let i = run.index("Plan the desktop client now");
    let line = &run.rt.state.tab().lines[i];
    let after = run.rt.state.tab().lines[i - 1].row.path.clone();
    let detail = format!("depth {} path {} after {after}", line.row.depth, line.row.path);
    run.check("Shift-Tab moves it out, below the todo's last row", line.row.depth == 0 && run.rt.state.tab().lines[i - 1].row.depth == 1 && run.focused().is_some(), detail);

    // Tab and Shift-Tab in an open draft move the draft, keeping its row and focus, as `ori-view`'s shift rule says.
    run.tap(&format!("add:{}", run.uid("Buy groceries")));
    let open = |run: &Run| run.rt.state.tab().focused().map(|i| &run.rt.state.tab().lines[i]).filter(|line| line.row.is_draft()).map(|line| (line.row.depth, line.row.directory.clone()));
    let before = open(&run);
    run.press("Tab (draft)", Key::Tab, NONE);
    run.settle();
    let inside = open(&run);
    run.press("Shift-Tab (draft)", Key::Tab, SHIFT);
    run.settle();
    let outside = open(&run);
    run.check("Tab moves an open draft into the todo above and Shift-Tab out again, keeping focus", before.as_ref().is_some_and(|(depth, _)| *depth == 0) && inside.as_ref().is_some_and(|(depth, directory)| *depth == 1 && directory.ends_with("buy-groceries")) && outside.as_ref().is_some_and(|(depth, _)| *depth == 0), format!("{before:?} {inside:?} {outside:?}"));
    run.press("Backspace in empty todo draft", Key::Backspace, NONE);
    run.press("Backspace in empty draft", Key::Backspace, NONE);
    run.settle();

    // Alt-Down moves the row below its next sibling.
    run.click("Short note", 0);
    run.press("Alt-Down (reorder)", Key::Down, ALT);
    let (short, last) = (run.index("Short note"), run.index("Last line"));
    run.check("Alt-Down swaps the row with the one below", short == last + 1 && run.focused().is_some_and(|(text, _)| text == "Short note"), format!("rows {:?}", run.texts()));

    // Undo inside a field, and an input method's composition.
    run.click("Last line", 9);
    run.typed("xyz");
    run.press("Cmd-Z", Key::Command('z'), CMD);
    let focused = run.focused();
    run.check("Cmd-Z undoes typing inside the field", focused.as_ref().is_some_and(|(text, _)| text == "Last line"), format!("{focused:?}"));
    run.rt.ime(Ime::Preedit("にほ".into(), Some((6, 6)), Vec::new()));
    run.settle();
    run.press("Enter while composing", Key::Enter, NONE);
    let rows = run.texts().len();
    run.rt.ime(Ime::Commit("日本".into()));
    run.settle();
    let focused = run.focused();
    run.check("Enter during IME composition goes to the composition, not a split", focused.as_ref().is_some_and(|(text, _)| text == "Last line日本") && run.texts().len() == rows, format!("{focused:?} rows {:?}", run.texts()));

    // The todo glyph completes the todo.
    let uid = run.rt.state.tab().lines[run.index("Call the bank")].uid;
    let (x, y) = run.rt.find(&format!("check:{uid}")).unwrap();
    let start = Instant::now();
    run.rt.pointer_down(x, y);
    run.rt.pointer_up(x, y);
    run.rt.frame(0.0);
    run.times.push(("click todo glyph".into(), start.elapsed().as_secs_f64() * 1000.0));
    run.settle();
    let meta = std::fs::read_to_string(format!("/tmp/ori-rune-spike-{}/my/{PAGE}/call-the-bank/.ori.json", run.port)).unwrap_or_default();
    let shown = run.rt.state.tab().lines.iter().find(|line| line.edit.text == "Call the bank").map(|line| line.row.todo().map(|todo| todo.done()));
    run.check("clicking the glyph completes the todo (ori-view then hides it or shows it done)", meta.contains("\"done\"") && matches!(shown, None | Some(Some(true))), format!("{:?} shown {shown:?}", meta.lines().find(|line| line.contains("status"))));

    // Creation (NEW-01, NEW-05, NEW-06): the gutter's Add opens a draft below its row, a typed `[] ` makes it a todo draft,
    // and the type menu turns `/fol` into a folder draft; each is created on Escape.
    let below = run.index("Short note") + 1;
    run.tap(&format!("add:{}", run.uid("Short note")));
    run.settle();
    let tab = run.rt.state.tab();
    run.check("the gutter's Add opens a draft below the row", tab.focused() == Some(below) && tab.lines[below].row.is_draft(), format!("focused {:?} rows {:?}", tab.focused(), run.texts()));
    let glyph = |run: &Run, key: &str| run.rt.state.tab().focused().is_some_and(|i| run.rt.find(&format!("{key}:{}", run.rt.state.tab().lines[i].uid)).is_some());
    run.check("a text draft has no glyph", !glyph(&run, "check") && !glyph(&run, "glyph") && !glyph(&run, "marker"), format!("rows {:?}", run.texts()));
    run.typed("[] ");
    let kind = |run: &Run| run.rt.state.tab().focused().and_then(|i| run.rt.state.tab().lines[i].row.draft_kind().map(str::to_owned));
    run.check("typing `[] ` makes the draft a todo draft", kind(&run).as_deref() == Some("todo") && run.focused().is_some_and(|(text, _)| text.is_empty()), format!("{:?} {:?}", kind(&run), run.focused()));
    run.check("the todo draft shows its todo glyph at once", glyph(&run, "check"), format!("rows {:?}", run.texts()));
    run.typed("Buy milk");
    // Committing it draws no frame without the row or its glyph between the draft and the saved todo (EDT-09).
    let draft_uid = run.rt.state.tab().focused().map(|i| run.rt.state.tab().lines[i].uid).unwrap_or_default();
    run.rt.key(rune::KeyEvent { key: Key::Escape, mods: NONE });
    let (start, mut bare) = (Instant::now(), Vec::new());
    loop {
        run.rt.frame(1.0 / 60.0);
        let drawn = run.rt.find(&format!("check:{draft_uid}")).is_some();
        let listed = run.rt.state.tab().lines.iter().any(|line| line.uid == draft_uid);
        if !(drawn && listed) { bare.push((drawn, listed)); }
        if (run.rt.state.in_flight() == 0 && start.elapsed().as_secs_f64() > 0.1) || start.elapsed().as_secs_f64() > 5.0 { break; }
        std::thread::sleep(std::time::Duration::from_millis(2));
    }
    run.settle();
    run.check("committing a todo draft drops neither its row nor its glyph for a frame", bare.is_empty(), format!("frames without them (glyph, row): {bare:?}"));
    let todo = std::fs::metadata(format!("/tmp/ori-rune-spike-{}/my/{PAGE}/buy-milk", run.port)).is_ok_and(|meta| meta.is_dir());
    run.check("the todo draft is created as a todo", todo, format!("rows {:?}", run.texts()));
    run.click("Fresh row", 9);
    run.press("Enter at end", Key::Enter, NONE);
    run.typed("/");
    let drawn = run.rt.find("slash-menu").is_some();
    run.check("`/` alone in an empty draft draws the type menu", drawn, format!("shown {:?} rows {:?}", run.rt.state.slash_shown().map(|menu| menu.options.len()), run.texts()));
    run.typed("fol");
    let first = run.rt.state.slash_shown().and_then(|menu| menu.options.first().map(|option| option["label"].clone()));
    run.check("`/` in an empty draft opens the type menu, filtered by what follows", first == Some("Folder".into()), format!("{first:?}"));
    run.press("Enter (choose)", Key::Enter, NONE);
    run.check("Enter chooses the first option and keeps the draft", kind(&run).as_deref() == Some("folder") && run.focused().is_some_and(|(text, _)| text.is_empty()), format!("{:?} {:?}", kind(&run), run.focused()));
    run.check("the folder draft shows its folder glyph at once", glyph(&run, "glyph"), format!("rows {:?}", run.texts()));
    run.typed("Boxes");
    run.press("Escape", Key::Escape, NONE);
    let folder = std::fs::metadata(format!("/tmp/ori-rune-spike-{}/my/{PAGE}/boxes", run.port)).is_ok_and(|meta| meta.is_dir());
    run.check("the folder draft is created as a folder", folder, format!("rows {:?}", run.texts()));

    // A draft beside a todo is a todo draft with its glyph before any typing, and a typed heading marker gives a heading draft its marker.
    run.tap(&format!("add:{}", run.uid("Buy milk")));
    run.settle();
    run.check("Add beside a todo opens a todo draft with its glyph", kind(&run).as_deref() == Some("todo") && glyph(&run, "check"), format!("{:?} rows {:?}", kind(&run), run.texts()));
    run.press("Backspace (back to text)", Key::Backspace, NONE);
    run.typed("## ");
    let styled = run.focused().is_some_and(|(text, _)| ori_desktop::creation::heading_level(&text) == Some(2));
    run.check("a heading draft shows the heading's style and no glyph", styled && !glyph(&run, "marker") && !glyph(&run, "glyph") && !glyph(&run, "check"), format!("{:?} rows {:?}", kind(&run), run.texts()));
    run.press("Escape", Key::Escape, NONE);

    // An existing blank text, even one holding only spaces, opens the type menu too; another type replaces the text.
    let made = run.rt.state.tab().conn.client.call("/file/create-many", serde_json::json!({ "parentPath": PAGE, "texts": ["   "], "position": "end" })).unwrap_or_default();
    let blank_path = made["items"][0]["path"].as_str().unwrap_or_default().to_owned();
    run.rt.update(|s, _| s.tab_mut().reload());
    run.settle();
    let blank = run.rt.state.tab().lines.iter().position(|line| line.row.path == blank_path).unwrap_or_else(|| panic!("no blank text {blank_path} in {:?}", run.texts()));
    let blank_field = run.rt.state.tab().lines[blank].field();
    run.rt.wheel(380.0, 260.0, -2000.0);
    run.settle();
    run.tap(&blank_field);
    run.rt.update(move |s, _| s.tab_mut().lines[blank].edit.set_caret(0));
    run.settle();
    run.typed("/");
    let drawn = run.rt.find("slash-menu").is_some();
    run.check("`/` at the start of an existing whitespace-only text draws the type menu", drawn, format!("focused {:?}", run.focused()));
    run.typed("fol");
    run.press("Enter (choose)", Key::Enter, NONE);
    run.typed("Crates");
    run.press("Escape", Key::Escape, NONE);
    let crates = std::fs::metadata(format!("/tmp/ori-rune-spike-{}/my/{PAGE}/crates", run.port)).is_ok_and(|meta| meta.is_dir());
    let gone = !std::path::Path::new(&format!("/tmp/ori-rune-spike-{}/my/{blank_path}", run.port)).exists();
    run.check("choosing Folder on an existing blank text replaces it with the folder", crates && gone && run.rt.state.tab().index_of(&blank_field).is_none_or(|i| run.rt.state.tab().lines[i].row.path != blank_path), format!("crates {crates} blank gone {gone} status {:?} rows {:?}", run.rt.state.tab().status, run.texts()));

    // The type menu's Link to item ends the draft and chooses the item in the palette; picking one links it there.
    let uid = run.uid("Boxes");
    run.tap(&format!("add:{uid}"));
    run.typed("/link");
    let option = run.rt.state.slash_shown().and_then(|menu| menu.options.get(menu.selected).map(|option| option["label"].clone()));
    run.press("Enter", Key::Enter, NONE);
    let chooser = run.rt.state.palette.as_ref().is_some_and(|palette| matches!(&palette.mode, ori_desktop::palette::Mode::Choose(chooser) if matches!(chooser.action, ori_desktop::palette::Choice::Link { provider: false, .. })));
    run.typed("groceries");
    let at = run.rt.state.palette.as_ref().and_then(|palette| palette.hits().iter().position(|(_, hit)| matches!(hit, ori_desktop::palette::Hit::Item(i) if palette.search.hits[*i].text == "Buy groceries")));
    run.rt.update(|s, _| s.palette.as_mut().unwrap().search.selected = at.unwrap_or(0));
    run.press("Enter", Key::Enter, NONE);
    let listing = run.rt.state.tab().conn.client.list(PAGE).unwrap_or_default();
    let linked = listing["entries"].as_array().into_iter().flatten().any(|entry| entry["entryKind"] == "symlink" && entry["targetPath"].as_str().is_some_and(|path| path.ends_with("buy-groceries")));
    run.check("`/link` offers Link to item, which chooses an item in the palette and links it", option == Some("Link to item".into()) && chooser && at.is_some() && linked, format!("{option:?} chooser {chooser} at {at:?}"));

    // Add comment on a todo row: Enter in the sheet's field saves a comment on the todo.
    let uid = run.uid("Buy groceries");
    run.rt.update(move |s, _| { let id = s.active_id().unwrap(); let tab = s.tab_mut(); let targets = tab.targets_of(uid); tab.run_command(&targets, "comment.add", &Default::default()); s.take_effects(id); });
    run.settle();
    let sheet = run.rt.find("comment-input").is_some();
    run.typed("Bought the eggs");
    run.press("Enter", Key::Enter, NONE);
    let comments = run.rt.state.tab().conn.client.call("/comments/list", serde_json::json!({ "path": format!("{PAGE}/buy-groceries") })).unwrap_or_default().to_string();
    run.check("Add comment opens its sheet and saves a comment on the todo", sheet && comments.contains("Bought the eggs") && run.rt.find("comment-input").is_none(), format!("sheet {sheet} {comments}"));

    // Another client's change arrives through /changes/poll; the row being edited keeps its unsaved text.
    run.click("Short note", 10);
    run.typed(" (draft)");
    let other = Http::new(format!("http://127.0.0.1:{}/api", run.port));
    other.write_text(&format!("{PAGE}/fresh-row.md"), "Fresh row, edited elsewhere").unwrap();
    let start = Instant::now();
    while start.elapsed().as_secs_f64() < 3.0 && !run.texts().iter().any(|text| text == "Fresh row, edited elsewhere") {
        std::thread::sleep(std::time::Duration::from_millis(20));
        run.rt.frame(1.0 / 60.0);
    }
    let seen = start.elapsed().as_secs_f64() * 1000.0;
    let focused = run.focused();
    run.check("another client's edit appears", run.texts().iter().any(|text| text == "Fresh row, edited elsewhere"), format!("after {seen:.0} ms, rows {:?}", run.texts()));
    run.check("the focused row keeps its unsaved text through the reload", focused == Some(("Short note (draft)".into(), 18)), format!("{focused:?}"));

    // Fast Enters at the end of a row: each blank commits in order below it, and focus stays on the newest draft (EDT-09).
    run.click("Short note (draft)", 18);
    for _ in 0..4 { run.rt.key(rune::KeyEvent { key: Key::Enter, mods: NONE }); run.rt.frame(0.0); }
    run.settle();
    let (i, tab) = (run.index("Short note (draft)"), run.rt.state.tab());
    let after: Vec<(String, bool)> = tab.lines[i + 1..(i + 5).min(tab.lines.len())].iter().map(|line| (line.edit.text.clone(), line.edit.focused)).collect();
    let in_place = after.len() == 4 && after.iter().all(|(text, _)| text.is_empty()) && after.iter().map(|(_, focused)| *focused).eq([false, false, false, true]);
    run.check("fast Enters leave the blanks in place below the row, focus on the last", in_place, format!("rows {:?}", run.texts()));

    // `n` starts the first draft on a page with no rows, where there is no row cursor to carry the key.
    run.press("Escape", Key::Escape, NONE);
    run.rt.state.tab().conn.client.call("/directory/create", serde_json::json!({ "parentPath": "drawer", "name": "empty-page" })).unwrap();
    run.rt.update(|s, _| s.tab_mut().open("drawer/empty-page"));
    run.settle();
    let empty = run.rt.state.tab().lines.is_empty();
    run.typed("n");
    run.check("n starts a draft on an empty page", empty && run.rt.state.tab().lines.iter().filter(|line| line.row.is_draft()).count() == 1, format!("empty {empty} rows {:?} drafts {:?}", run.texts(), run.rt.state.tab().lines.iter().map(|line| line.row.is_draft()).collect::<Vec<_>>()));
    run.press("Escape", Key::Escape, NONE);

    println!("\nkey to committed frame, ms (calls run on the worker):");
    for (label, ms) in &run.times { println!("  {ms:7.1}  {label}"); }
    println!("\ncalls on the worker, ms:");
    for (label, ms) in &run.rt.state.tab().log { println!("  {ms:7.1}  {label}"); }
    run.finish();
}
