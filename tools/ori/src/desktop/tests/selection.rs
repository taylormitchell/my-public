//! Selection (ORI-176) against a scratch Ori service: Escape from a field selects its row, Shift-Up and Down extend
//! the run, Cmd-A takes the host, the drag handle selects and opens the row's menu, a rubber band from the margin selects
//! what it touches, and Delete and Tab act on every selected row.

mod harness;

use harness::{CMD, NONE, PAGE, Run, SHIFT};
use ori_desktop::page::Kind;
use rune::Key;

fn selected(run: &Run) -> Vec<String> {
    let tab = run.rt.state.tab();
    tab.lines.iter().filter(|line| tab.selected.contains(&line.uid)).map(|line| line.edit.text.clone()).collect()
}

#[test]
fn selection() {
    let mut run = Run::start(4789);

    // Up from the first child of an expanded todo lands on the todo while its metadata is hidden, which it is until the user opens or closes it, and on the metadata's last field once it is open; never on the drawer's seam.
    let uid = run.uid("Buy groceries");
    run.tap(&format!("disclose:{uid}"));
    let groceries = format!("{PAGE}/buy-groceries");
    let hidden = !run.rt.state.tab().item_metadata_open(&groceries, true);
    run.check("an expanded todo's metadata is hidden until the user opens or closes it", hidden && !run.rt.state.tab().lines.iter().any(|line| matches!(line.row.kind, Kind::Field { .. })), format!("{:?}", run.texts()));
    for open in [false, true, false] {
        run.rt.update(|s, _| { let tab = s.tab_mut(); if tab.item_metadata_open(&groceries, true) != open { tab.toggle_item_metadata(&groceries, true); } });
        run.settle();
        let milk = run.index("Milk");
        run.rt.update(move |s, _| { let tab = s.tab_mut(); tab.blur(); tab.cursor = Some(milk); });
        run.press("Up", Key::Up, NONE);
        let tab = run.rt.state.tab();
        let at = tab.cursor.map(|i| (tab.lines[i].edit.text.clone(), matches!(tab.lines[i].row.kind, Kind::Field { .. })));
        let landed = if open { at.as_ref().is_some_and(|(_, field)| *field) } else { at.as_ref().is_some_and(|(text, _)| text == "Buy groceries") };
        run.check(&format!("Up from a child lands on the todo's last field when its metadata is open and on the todo when it is closed (open: {open})"), landed, format!("cursor on {at:?}"));
    }
    let uid = run.uid("Buy groceries");
    run.tap(&format!("disclose:{uid}"));

    let below = run.texts()[run.index("Short note") + 1].clone();
    run.click("Short note", 2);
    run.press("Escape", Key::Escape, NONE);
    run.check("Escape in a field selects its row and leaves editing", selected(&run) == ["Short note"] && run.focused().is_none(), format!("{:?}", selected(&run)));
    run.press("Shift-Down", Key::Down, SHIFT);
    run.check("Shift-Down extends the selection to the next row", selected(&run) == ["Short note".to_owned(), below], format!("{:?}", selected(&run)));
    run.press("Shift-Up", Key::Up, SHIFT);
    run.press("Shift-Up", Key::Up, SHIFT);
    run.check("Shift-Up shrinks it back past the anchor and grows it upward", selected(&run).len() == 2 && selected(&run)[1] == "Short note", format!("{:?}", selected(&run)));
    run.press("Cmd-A", Key::Command('a'), CMD);
    run.check("Cmd-A selects every row of the host", selected(&run).len() == 7, format!("{:?}", selected(&run)));
    let pill = run.rt.find("selection-pill").is_some();
    run.press("Escape", Key::Escape, NONE);
    run.check("the pill shows while rows are selected; Escape clears the selection", pill && selected(&run).is_empty() && run.rt.find("selection-pill").is_none(), format!("pill {pill}"));

    let uid = run.uid("Call the bank");
    run.tap(&format!("handle:{uid}"));
    let menu = run.rt.popup_menu().is_some_and(|menu| menu.entries().iter().any(|entry| matches!(entry, rune::PopupEntry::Item(item) if item.id() == "item.complete")));
    let _ = run.rt.resolve_popup(None);
    run.check("a click on the drag handle selects the row and opens its own menu", selected(&run) == ["Call the bank"] && menu, format!("{:?} menu {menu}", selected(&run)));
    run.click("Plan the trip", 0);
    run.check("starting to edit ends the selection", selected(&run).is_empty(), format!("{:?}", selected(&run)));
    run.press("Escape", Key::Escape, NONE);

    let first = run.rect(&format!("handle:{}", run.uid("Plan the desktop client")));
    let last = run.rect(&format!("row:{}", run.uid("Short note")));
    let (x, y) = (first[0] - 6.0, first[1] + 4.0);
    run.rt.pointer_down(x, y);
    run.settle();
    for step in 1..=8 {
        run.rt.pointer_move(x + 2.0, y + (last[1] + 6.0 - y) * step as f32 / 8.0);
        run.rt.frame(1.0 / 60.0);
        run.rt.frame(1.0 / 60.0);
    }
    run.rt.pointer_up(x + 2.0, last[1] + 6.0);
    run.settle();
    let band = selected(&run);
    run.check("a rubber band from the margin selects the rows it touches", band.len() == 3 && band[0] == "Plan the desktop client" && band[2] == "Short note", format!("{band:?}"));
    run.press("Delete", Key::Delete, NONE);
    let texts = run.texts();
    run.check("Delete on the selection removes every selected row", !texts.iter().any(|text| text == "Plan the desktop client" || text == "Short note") && texts.iter().any(|text| text == "Buy groceries"), format!("{texts:?}"));
    run.press("Cmd-Z", Key::Command('z'), CMD);
    run.check("Undo brings the rows back in one step", run.texts().iter().filter(|text| *text == "Plan the desktop client" || *text == "Short note").count() == 2, format!("{:?}", run.texts()));

    let i = run.index("Buy groceries");
    let moving: Vec<String> = run.texts()[i + 1..i + 3].to_vec();
    run.rt.update(|s, _| { let tab = s.tab_mut(); tab.blur(); tab.cursor = Some(i + 1); });
    run.press("Shift-Down", Key::Down, SHIFT);
    run.press("Tab", Key::Tab, NONE);
    let inside = run.rt.state.tab().conn.client.call("/list", serde_json::json!({ "path": format!("{PAGE}/buy-groceries") })).unwrap_or_default().to_string();
    run.check("Tab indents every selected row into the row above", moving.iter().all(|text| inside.contains(text.as_str())), format!("{moving:?} in {inside}"));
    run.press("Escape", Key::Escape, NONE);

    let count = |run: &Run, title: &str| run.texts().iter().filter(|text| *text == title).count();
    run.click("Call the bank", 2);
    run.press("Escape", Key::Escape, NONE);
    run.press("Cmd-C", Key::Command('c'), CMD);
    let copied = run.rt.state.tab().conn.clipboard.borrow().clone();
    run.check("Cmd-C on a selected row puts it on the Ori clipboard and ends the selection", copied.len() == 1 && copied[0]["kind"] == "entry" && selected(&run).is_empty(), format!("{copied:?}"));
    run.press("Cmd-V", Key::Command('v'), CMD);
    run.check("Cmd-V pastes a copy", count(&run, "Call the bank") == 2, format!("{:?}", run.texts()));
    run.click("Short note", 2);
    run.press("Escape", Key::Escape, NONE);
    run.press("Cmd-X", Key::Command('x'), CMD);
    let cut = run.rt.state.tab().conn.clipboard.borrow().clone();
    run.check("Cmd-X cuts the row to the trash and holds its record", count(&run, "Short note") == 0 && cut.len() == 1 && cut[0]["kind"] == "cut-entry" && cut[0]["recordId"].is_string(), format!("{cut:?}"));
    run.press("Cmd-V", Key::Command('v'), CMD);
    run.check("Cmd-V puts the cut row back from the trash", count(&run, "Short note") == 1, format!("{:?}", run.texts()));

    let copy = run.texts().iter().rposition(|text| text == "Call the bank").unwrap();
    run.rt.update(|s, _| { let tab = s.tab_mut(); tab.blur(); tab.cursor = Some(copy); });
    run.press("Delete", Key::Delete, NONE);
    run.tap("trash");
    let entries = |run: &Run| run.rt.state.tab().trash.as_ref().and_then(|trash| trash.list.clone()).map(|list| list["entries"].as_array().cloned().unwrap_or_default()).unwrap_or_default();
    let trashed = entries(&run).into_iter().find(|entry| entry["originalPath"].as_str().is_some_and(|path| path.contains("call-the-bank")));
    run.check("the sidebar's Trash opens the Trash page with the deleted row", run.rt.find("trash-page").is_some() && trashed.is_some(), format!("{:?}", entries(&run)));
    let id = trashed.as_ref().and_then(|entry| entry["id"].as_str()).unwrap_or_default().to_owned();
    let restore = id.clone();
    run.rt.update(move |s, _| s.tab_mut().restore_trash(vec![restore]));
    run.settle();
    run.check("Restore takes the entry out of the Trash", !entries(&run).iter().any(|entry| entry["id"] == id.as_str()), format!("{:?}", entries(&run)));
    run.rt.update(|s, _| s.tab_mut().go_back());
    run.settle();
    let copy = run.texts().iter().rposition(|text| text == "Call the bank");
    run.check("Restore puts the row back on its page", copy.is_some() && count(&run, "Call the bank") == 2, format!("{:?}", run.texts()));
    run.rt.update(move |s, _| { let tab = s.tab_mut(); tab.blur(); tab.cursor = copy; });
    run.press("Delete", Key::Delete, NONE);
    run.tap("trash");
    let id = entries(&run).into_iter().find(|entry| entry["originalPath"].as_str().is_some_and(|path| path.contains("call-the-bank"))).and_then(|entry| entry["id"].as_str().map(str::to_owned)).unwrap_or_default();
    let (picked, tab) = (id.clone(), run.rt.state.tab().id);
    run.rt.update(move |s, _| s.confirm_delete(tab, vec![picked]));
    run.settle();
    let asks = run.rt.find("confirm-delete").is_some();
    run.tap("confirm-delete");
    run.check("Delete permanently asks first, then removes the entry from the Trash", asks && !id.is_empty() && !entries(&run).iter().any(|entry| entry["id"] == id.as_str()) && run.rt.find("confirm-delete").is_none(), format!("asked {asks} {:?}", entries(&run)));

    run.finish();
}
