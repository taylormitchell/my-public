//! Row and page menus, the shared key table on the row cursor, and command search, against a scratch Ori service: what
//! `ori-view` offers is what the menus list, and picking a command runs it.

mod harness;

use harness::{CMD, NONE, PAGE, Run};
use ori_desktop::commands::At;
use rune::{Key, PopupEntry, PopupMenu};

fn titles(menu: Option<&PopupMenu>) -> Vec<String> {
    fn walk(menu: &PopupMenu, out: &mut Vec<String>) {
        for entry in menu.entries() {
            match entry {
                PopupEntry::Item(item) => out.push(item.title().to_owned()),
                PopupEntry::Submenu { title, menu, .. } => { out.push(format!("{title} ▸")); walk(menu, out); }
                _ => {}
            }
        }
    }
    let mut out = Vec::new();
    if let Some(menu) = menu { walk(menu, &mut out); }
    out
}

/// Whether the todo is done, read from the service: a done todo leaves the page's rows.
fn done(run: &Run, slug: &str) -> bool {
    let item = run.rt.state.tab().conn.client.call("/get", serde_json::json!({ "path": format!("{PAGE}/{slug}") })).unwrap_or_default();
    item["frontmatter"]["status"] == "done"
}

fn cursor_on(run: &mut Run, title: &str) {
    let i = run.index(title);
    run.rt.update(|s, _| { let tab = s.tab_mut(); tab.blur(); tab.cursor = Some(i); });
}

#[test]
fn commands() {
    let mut run = Run::start(4791);

    // A row's menu is ori-view's, with the shared table's keys.
    let uid = run.uid("Call the bank");
    run.rt.update(|s, _| s.tab_mut().open_menu(uid, At::Anchor(format!("row:{uid}"))));
    run.settle();
    let offered = titles(run.rt.popup_menu());
    let keyed = run.rt.popup_menu().is_some_and(|menu| menu.entries().iter().any(|entry| matches!(entry, PopupEntry::Item(item) if item.id() == "item.complete" && item.key_equivalent_shortcut().is_some())));
    run.check("a todo row's menu lists the shared commands, Complete with its key", ["Complete", "Remove (Delete item)", "Move up", "Schedule ▸"].iter().all(|title| offered.iter().any(|offered| offered == title)) && keyed, format!("{offered:?}"));
    let _ = run.rt.resolve_popup(Some("item.complete"));
    run.settle();
    run.check("Complete from the row menu completes the todo", done(&run, "call-the-bank"), format!("{:?}", run.texts()));

    // The page's … menu: the page's commands, Undo, and View as.
    run.tap(&format!("page-menu:{}", run.rt.state.tab().id));
    let offered = titles(run.rt.popup_menu());
    run.check("the page's … menu has Undo, View as and Workspace", offered.iter().any(|title| title.starts_with("Undo")) && offered.iter().any(|title| title == "View as ▸") && offered.iter().any(|title| title == "Workspace ▸"), format!("{offered:?}"));
    let _ = run.rt.resolve_popup(Some("history.undo"));
    run.settle();
    run.check("Undo from the page menu reopens the todo", !done(&run, "call-the-bank"), format!("{:?}", run.rt.state.tab().status));

    // The row cursor runs the shared table's keys: x completes, tt schedules for today.
    cursor_on(&mut run, "Call the bank");
    run.typed("x");
    run.check("x on the row cursor completes the todo", done(&run, "call-the-bank"), format!("{:?}", run.rt.state.tab().status));
    cursor_on(&mut run, "Plan the trip");
    run.typed("t");
    run.typed("t");
    let today = run.rt.state.tab().spec.today.clone();
    let start = run.rt.state.tab().lines.iter().find(|line| line.edit.text == "Plan the trip").and_then(|line| line.row.item()).map(|item| item["frontmatter"].to_string()).unwrap_or_default();
    run.check("tt on the row cursor schedules the todo for today", start.contains(&today), start);

    // The row cursor moves with j, k, gg and G like the web's.
    let cursor = |run: &Run| run.rt.state.tab().cursor;
    let last = run.rt.state.tab().lines.len() - 1;
    let second = run.texts()[1].clone();
    cursor_on(&mut run, &second);
    run.typed("j");
    run.check("j moves the row cursor down", cursor(&run) == Some(2), format!("{:?}", cursor(&run)));
    run.typed("k");
    run.typed("k");
    run.check("k moves the row cursor up", cursor(&run) == Some(0), format!("{:?}", cursor(&run)));
    run.typed("G");
    run.check("G jumps to the last row", cursor(&run) == Some(last), format!("{:?}", cursor(&run)));
    run.typed("g");
    run.typed("g");
    run.check("gg jumps to the first row", cursor(&run) == Some(0), format!("{:?}", cursor(&run)));

    // Schedule… (ts) opens the schedule sheet on the row; its quick schedules apply at once.
    cursor_on(&mut run, "Plan the trip");
    run.typed("t");
    run.typed("s");
    run.settle();
    let sheet = matches!(run.rt.state.sheet, Some(ori_desktop::sheets::Sheet::Schedule(_)));
    run.check("ts opens the schedule sheet over the page", sheet && run.rt.state.tab().spec.path == PAGE, format!("sheet {sheet} on {}", run.rt.state.tab().spec.path));
    run.tap("schedule-quick:tomorrow");
    let tomorrow = (chrono::Local::now() + chrono::Duration::days(1)).format("%Y-%m-%d").to_string();
    let start = run.rt.state.tab().lines.iter().find(|line| line.edit.text == "Plan the trip").and_then(|line| line.row.item()).map(|item| item["frontmatter"]["schedule"].to_string()).unwrap_or_default();
    run.check("a quick schedule in the sheet applies and closes it", run.rt.state.sheet.is_none() && start.contains(&tomorrow), start);

    // The blocker chooser lists the page's other todos; Enter makes the todo wait on the first.
    let i = run.index("Plan the trip");
    run.rt.update(|s, _| { let id = s.active_id().unwrap(); let item = s.tab().lines[i].row.item().cloned().unwrap(); s.tab_mut().choose_blocker(&item); s.take_effects(id); });
    let offered = run.rt.state.palette.as_ref().map_or(0, |palette| palette.hits().len());
    run.press("Enter (choose the blocker)", Key::Enter, NONE);
    let blocked = run.rt.state.tab().conn.client.call("/get", serde_json::json!({ "path": format!("{PAGE}/plan-the-trip") })).unwrap_or_default()["frontmatter"]["blocked"].clone();
    run.check("the blocker chooser offers the page's todos and sets blocked.by", offered > 0 && blocked["by"].is_string(), format!("{offered} offered, blocked {blocked}"));

    // Command search lists the cursor row's commands and the page's, and finds items.
    cursor_on(&mut run, "Buy groceries");
    run.press("Cmd-K", Key::Command('k'), CMD);
    let sections: Vec<String> = run.rt.state.palette.as_ref().map(|palette| palette.sections.iter().map(|section| section.title.clone()).collect()).unwrap_or_default();
    run.check("Cmd-K lists the row's commands, the page's and the rest", sections.len() == 3 && sections[0].contains("Buy groceries"), format!("{sections:?}"));
    run.typed("complete");
    let hits = run.rt.state.palette.as_ref().map_or(0, |palette| palette.hits().len());
    run.press("Enter", Key::Enter, NONE);
    run.check("typing filters the commands; Enter runs the first", hits >= 1 && run.rt.state.palette.is_none() && done(&run, "buy-groceries"), format!("{hits} hits, {:?}", run.texts()));
    run.press("Cmd-K", Key::Command('k'), CMD);
    run.typed("groceries");
    let found = run.rt.state.palette.as_ref().is_some_and(|palette| palette.search.hits.iter().any(|hit| hit.text == "Buy groceries"));
    run.check("command search finds items as you type", found, String::new());
    run.press("Escape", Key::Escape, NONE);

    // Move to opens the palette as a chooser of folders and todos; picking one moves the row there.
    cursor_on(&mut run, "Plan the desktop client");
    run.typed("m");
    let caption = run.rt.state.palette.as_ref().and_then(|palette| match &palette.mode { ori_desktop::palette::Mode::Choose(chooser) => Some(chooser.caption.clone()), _ => None });
    run.typed("groceries");
    let at = run.rt.state.palette.as_ref().and_then(|palette| palette.hits().iter().position(|(_, hit)| matches!(hit, ori_desktop::palette::Hit::Item(i) if palette.search.hits[*i].text == "Buy groceries")));
    run.rt.update(|s, _| s.palette.as_mut().unwrap().search.selected = at.unwrap_or(0));
    run.press("Enter", Key::Enter, NONE);
    let moved = std::path::Path::new(&format!("/tmp/ori-rune-spike-{}/my/{PAGE}/buy-groceries/plan-the-desktop-client.md", run.port)).exists();
    run.check("m opens Move to in the palette; choosing a todo moves the row into it", caption.as_deref() == Some("Move “Plan the desktop client”") && at.is_some() && moved, format!("{caption:?} at {at:?} moved {moved}"));

    // Select and Select through from the row menu make a run; command search's New todo starts a todo draft at the top.
    let texts = run.texts();
    let (first, second) = (run.uid(&texts[0]), run.uid(&texts[2]));
    for (uid, id) in [(first, "selection.row"), (second, "selection.through")] {
        run.rt.update(|s, _| s.tab_mut().open_menu(uid, At::Anchor(format!("row:{uid}"))));
        run.settle();
        let _ = run.rt.resolve_popup(Some(id));
        run.settle();
    }
    let selected = run.rt.state.tab().selected.clone();
    run.check("Select, then Select through on another row, selects the run between", selected.len() >= 2 && selected.contains(&first) && selected.contains(&second), format!("{selected:?}"));
    run.press("Escape", Key::Escape, NONE);
    cursor_on(&mut run, "Plan the trip");
    run.press("Cmd-K", Key::Command('k'), CMD);
    run.typed("new todo");
    let listed = run.rt.state.palette.as_ref().is_some_and(|palette| palette.hits().iter().any(|(title, _)| title == "Commands"));
    run.press("Enter", Key::Enter, NONE);
    run.settle();
    let draft = run.rt.state.tab().lines.iter().find_map(|line| line.draft.as_ref().map(|draft| draft.kind.clone()));
    run.check("command search lists New todo, and it starts a todo draft", listed && draft.as_deref() == Some("todo"), format!("listed {listed}, draft {draft:?}"));

    run.finish();
}
