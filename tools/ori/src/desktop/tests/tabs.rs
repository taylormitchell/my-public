//! Drives the real window headless through tabs and splits against a scratch Ori service: Cmd-click opens a row in a new tab,
//! the tab keys, Cmd-\ splits, an edit in one pane shows in the other pane on the same page, dragging a tab to a pane's edge
//! splits it and back into a strip closes the pane it left, pinning, a second window reopening the layout from the prefs, and
//! the quick switcher.

mod harness;

use harness::{CMD, NONE, PAGE, Run};
use ori_desktop::app::spec;
use ori_desktop::tab::Open;
use rune::{App, Env, Key, Mods, PhysicalInput};

#[test]
fn tabs_and_splits() {
    let prefs = "/tmp/ori-desktop-tabs-4798.json";
    let _ = std::fs::remove_file(prefs);
    unsafe { std::env::set_var("ORI_DESKTOP_PREFS", prefs); }
    let mut run = Run::start(4798);
    let groceries = format!("{PAGE}/buy-groceries");
    let first = run.rt.state.active_id().unwrap();
    let path_of = |run: &Run, id: u64| run.rt.state.tabs[&id].spec.path.clone();
    let panes = |run: &Run| run.rt.state.root.panes().into_iter().map(|pane| pane.tabs.iter().map(|id| run.rt.state.tabs[id].spec.path.clone()).collect::<Vec<_>>()).collect::<Vec<_>>();

    let uid = run.uid("Buy groceries");
    let (x, y) = run.rt.find(&format!("row:{uid}")).unwrap();
    run.rt.secondary_down(x, y);
    run.rt.secondary_up(x, y);
    run.settle();
    let row_menu: Vec<String> = run.rt.popup_menu().map(|menu| menu.entries().iter().filter_map(|entry| match entry { rune::PopupEntry::Item(item) => Some(item.title().to_owned()), _ => None }).collect()).unwrap_or_default();
    let _ = run.rt.resolve_popup(None);
    run.settle();
    run.check("a row's menu offers Open to the Right", row_menu.iter().any(|title| title == "Open to the Right"), format!("{row_menu:?}"));
    run.rt.physical_input(PhysicalInput::Modifiers(CMD));
    run.tap(&format!("open:{uid}"));
    run.rt.physical_input(PhysicalInput::Modifiers(NONE));
    let second = run.rt.state.active_id().unwrap();
    run.check("Cmd-click on a row's Open opens it in a new tab after this one", second != first && path_of(&run, second) == groceries && path_of(&run, first) == PAGE && panes(&run) == [[PAGE.to_owned(), groceries.clone()]], format!("{:?}", panes(&run)));

    let right_click = |run: &mut Run, key: &str| {
        let (x, y) = run.rt.find(key).unwrap_or_else(|| panic!("no element {key}"));
        run.rt.secondary_down(x, y);
        run.rt.secondary_up(x, y);
        run.settle();
        run.rt.popup_menu().map(|menu| menu.entries().iter().filter_map(|entry| match entry { rune::PopupEntry::Item(item) => Some(item.title().to_owned()), _ => None }).collect::<Vec<_>>()).unwrap_or_default()
    };
    let tab_menu = right_click(&mut run, &format!("tab:{second}"));
    let _ = run.rt.resolve_popup(Some("copy-path"));
    run.settle();
    let tab_copied = run.rt.state.tabs[&second].status.text.clone();
    let crumb_menu = right_click(&mut run, "crumb:drawer");
    let _ = run.rt.resolve_popup(Some("copy-path"));
    run.settle();
    let (mut nested, mut root) = (false, false);
    run.rt.update(|s, _| {
        let tab = s.tab_mut();
        tab.copy_path("drawer");
        nested = matches!(tab.effects.pop(), Some(ori_desktop::commands::Effect::Copy(text)) if text == "drawer");
        tab.copy_path("");
        root = matches!(tab.effects.pop(), Some(ori_desktop::commands::Effect::Copy(text)) if text == ".");
    });
    run.check("a tab's and a breadcrumb's menu offer Copy path, which copies the path and `.` for the root", tab_menu.last().is_some_and(|title| title == "Copy path") && crumb_menu == ["Copy path"] && tab_copied == "Copied path" && nested && root, format!("{tab_menu:?} {crumb_menu:?} {tab_copied:?}"));

    run.press("Cmd-1", Key::Command('1'), CMD);
    let after_one = run.rt.state.active_id();
    run.press("Cmd-Shift-]", Key::Command(']'), Mods { shift: true, ..CMD });
    run.check("Cmd-1 picks the first tab and Cmd-Shift-] the next", after_one == Some(first) && run.rt.state.active_id() == Some(second), format!("{after_one:?} then {:?}", run.rt.state.active_id()));
    run.press("Cmd-[ (back in the new tab)", Key::Command('['), CMD);
    run.check("a tab has its own Back: the new tab has none", path_of(&run, second) == groceries, path_of(&run, second));

    run.press("Cmd-1", Key::Command('1'), CMD);
    run.press("Cmd-\\ (split)", Key::Command('\\'), CMD);
    let right = run.rt.state.active_id().unwrap();
    let ids: Vec<u64> = run.rt.state.root.panes().iter().map(|pane| pane.id).collect();
    let (left_rect, right_rect) = (run.rect(&format!("pane:{}", ids[0])), run.rect(&format!("pane:{}", ids[1])));
    run.check("Cmd-\\ shows the tab again in a pane to its right", panes(&run).len() == 2 && path_of(&run, right) == PAGE && right_rect[0] > left_rect[0] + left_rect[2] - 1.0 && run.rt.state.tab().lines.len() == run.rt.state.tabs[&first].lines.len(), format!("{:?} {left_rect:?} {right_rect:?}", panes(&run)));

    run.click("Short note", 10);
    run.typed("!");
    run.press("Escape", Key::Escape, NONE);
    let left: Vec<String> = run.rt.state.tabs[&first].lines.iter().map(|line| line.edit.text.clone()).collect();
    run.check("an edit in one pane shows in the other pane on the same page", run.file("short-note.md").as_deref() == Some("Short note!") && left.contains(&"Short note!".to_owned()), format!("{:?} left {left:?}", run.file("short-note.md")));

    let bottom = [right_rect[0] + right_rect[2] / 2.0, right_rect[1] + right_rect[3] - 12.0];
    let (x, _) = run.rt.find(&format!("tab:{second}")).unwrap();
    run.drag(&format!("tab:{second}"), bottom[0].max(x + 1.0), bottom[1]);
    let moved = run.rt.state.root.pane_of(second);
    run.check("dragging a tab to a pane's bottom edge splits that pane", panes(&run).len() == 3 && moved.is_some_and(|pane| !ids.contains(&pane)) && run.rt.state.active_id() == Some(second), format!("{:?}", panes(&run)));

    let strip = run.rect(&format!("strip:{}", ids[0]));
    run.drag(&format!("tab:{second}"), strip[0] + strip[2] - 80.0, strip[1] + strip[3] / 2.0);
    run.check("dragging it into another pane's strip moves it there and closes the pane it left", panes(&run) == [vec![PAGE.to_owned(), groceries.clone()], vec![PAGE.to_owned()]], format!("{:?}", panes(&run)));

    run.rt.update(|s, _| s.toggle_pin(second));
    run.settle();
    run.press("Cmd-W on a pinned tab", Key::Command('w'), CMD);
    let order = run.rt.state.root.panes()[0].tabs.clone();
    run.check("a pinned tab moves first and Cmd-W leaves it open", order == [second, first] && run.rt.state.tabs.contains_key(&second), format!("{order:?}"));
    run.rt.update(|s, _| s.focus_tab(right));
    run.press("Cmd-W", Key::Command('w'), CMD);
    run.check("closing a pane's last tab closes the pane", panes(&run).len() == 1 && !run.rt.state.tabs.contains_key(&right), format!("{:?}", panes(&run)));
    let from = run.rt.state.active_id().unwrap();
    run.rt.update(|s, _| s.open_from(from, &groceries, Open::Side));
    run.settle();
    let side = run.rt.state.active_id().unwrap();
    run.check("Open to the Right with no pane there splits one off, opens the page in it and focuses it", side != from && panes(&run).len() == 2 && path_of(&run, side) == groceries && run.rt.state.root.panes()[1].tabs == [side], format!("{:?}", panes(&run)));
    run.rt.update(|s, _| s.open_from(from, "drawer", Open::Side));
    run.settle();
    let shown_back = { run.rt.update(|s, _| { s.act(side, |tab| tab.go_back()); }); run.settle(); path_of(&run, side) };
    run.check("a second Open to the Right reuses that pane, replacing its page as a navigation that Back undoes", run.rt.state.active_id() == Some(side) && panes(&run).len() == 2 && run.rt.state.root.panes()[1].tabs == [side] && shown_back == groceries, format!("{:?} back to {shown_back}", panes(&run)));
    run.rt.update(|s, _| s.close_tab(side));
    run.settle();
    run.press("Cmd-\\ (split again)", Key::Command('\\'), CMD);

    let scrolled = run.rt.state.active_id().unwrap();
    run.rt.update(|s, _| s.tab_mut().open(PAGE));
    run.settle();
    for _ in 0..3 {
        run.rt.update(|s, _| { let tab = s.tab_mut(); if let Some(i) = tab.lines.iter().position(|line| line.row.expandable && !line.row.expanded) { tab.toggle_expanded(i) } });
        run.settle();
    }
    let body = run.rect(&format!("body:{scrolled}"));
    for _ in 0..6 { run.rt.wheel(body[0] + body[2] / 2.0, body[1] + body[3] / 2.0, -120.0); run.rt.frame(1.0 / 60.0); }
    run.settle();
    let offset = run.rt.state.tabs[&scrolled].scroll.get();
    run.rt.update(|s, _| s.tab_mut().cursor = Some(2));
    let cursor_key = run.rt.state.tabs[&scrolled].lines[2].row.key.clone();
    run.rt.update(|s, _| s.open_from(scrolled, &groceries, Open::NewTab));
    run.settle();

    let saved = run.rt.state.root.clone();
    let shown: Vec<(String, bool)> = saved.tabs().iter().map(|id| (run.rt.state.tabs[id].spec.path.clone(), run.rt.state.tabs[id].pinned)).collect();
    let mut again = App::new(spec()).headless_runtime((760.0, 520.0), Env::new(false, 1.0));
    let frames = |again: &mut rune::Runtime<ori_desktop::app::State>| for _ in 0..400 {
        again.frame(1.0 / 60.0);
        if again.state.in_flight() == 0 && !again.state.tabs.is_empty() && again.state.tabs.values().all(|tab| tab.unshown || !tab.loading) { break; }
        std::thread::sleep(std::time::Duration::from_millis(5));
    };
    frames(&mut again);
    let restored: Vec<(String, bool)> = again.state.root.tabs().iter().map(|id| (again.state.tabs[id].spec.path.clone(), again.state.tabs[id].pinned)).collect();
    let visible: Vec<u64> = again.state.root.panes().iter().filter_map(|pane| pane.active_tab()).collect();
    let loaded = visible.iter().all(|id| !again.state.tabs[id].lines.is_empty());
    let waiting: Vec<u64> = again.state.root.tabs().into_iter().filter(|id| !visible.contains(id)).collect();
    let lazy = waiting.iter().all(|id| again.state.tabs[id].unshown && again.state.tabs[id].lines.is_empty() && again.state.tabs[id].log.is_empty());
    run.check("a new window reopens the panes, tabs, pages and pins, building only the tabs it shows", again.state.root == saved && restored == shown && loaded && lazy && waiting.contains(&scrolled), format!("{restored:?} vs {shown:?}, loaded {loaded}, lazy {lazy} {waiting:?}"));
    again.update(|s, _| s.focus_tab(scrolled));
    frames(&mut again);
    for _ in 0..10 { again.frame(1.0 / 60.0); }
    let back = again.state.tabs[&scrolled].scroll.get();
    run.check("a restored tab builds when first shown and scrolls to where it was", offset > 20.0 && !again.state.tabs[&scrolled].lines.is_empty() && (back - offset).abs() < 2.0, format!("scrolled {offset}, restored {back}"));
    let cursor_back = again.state.tabs[&scrolled].cursor.and_then(|i| again.state.tabs[&scrolled].lines.get(i)).map(|line| line.row.key.clone());
    run.check("a restored tab puts the row cursor back on its row", cursor_back.as_ref() == Some(&cursor_key), format!("{cursor_key} vs {cursor_back:?}"));
    drop(again);
    let _ = std::fs::remove_file(prefs);

    run.rt.update(|s, _| s.open_link("ori://open/drawer/rune-spike/short-note.md"));
    run.settle();
    let opened = run.rt.state.tab().spec.path.clone();
    run.press("Cmd-[ (back from an ori:// link)", Key::Command('['), CMD);
    run.settle();
    run.check("an ori://open link opens the file with its folders above it for Back", opened == format!("{PAGE}/short-note.md") && run.rt.state.tab().spec.path == PAGE, format!("{opened} then {}", run.rt.state.tab().spec.path));
    run.rt.update(|s, _| s.open_link(&format!("ori://new/{PAGE}")));
    run.settle();
    let here = run.rt.state.tab().lines.iter().any(|line| line.row.is_draft());
    run.rt.update(|s, _| s.open_link("ori://new/drawer"));
    run.settle();
    run.check("an ori://new link starts a draft on the open page, or on the page it opens over Today", here && run.rt.state.tab().spec.path == "drawer" && run.rt.state.tab().lines.iter().any(|line| line.row.is_draft()) && run.rt.state.tab().back.last().map(String::as_str) == Some("views/today"), format!("{here} {:?}", run.rt.state.tab().back));

    let (before, was) = (run.rt.state.root.tabs(), run.rt.state.active_id().unwrap());
    let was_path = run.rt.state.tab().spec.path.clone();
    run.rt.update(|s, _| s.open_link_in_new_tab("ori://open/drawer/rune-spike/short-note.md"));
    run.settle();
    let after = run.rt.state.root.tabs();
    let now = run.rt.state.active_id().unwrap();
    run.check("a link handed in from outside opens in a new focused tab and leaves the old tab alone", after.len() == before.len() + 1 && now != was && !before.contains(&now) && run.rt.state.tabs[&now].spec.path == format!("{PAGE}/short-note.md") && run.rt.state.tabs[&was].spec.path == was_path, format!("{before:?} -> {after:?}, active {now}, {was_path}"));
    run.rt.update(|s, _| s.focus_tab(was));

    run.press("Cmd-P", Key::Command('p'), CMD);
    run.typed("milk");
    let hits: Vec<String> = run.rt.state.palette.as_ref().map(|palette| palette.search.hits.iter().map(|hit| hit.path.clone()).collect()).unwrap_or_default();
    let at = hits.iter().position(|path| path.ends_with("milk.md")).unwrap_or(0);
    run.rt.update(|s, _| s.palette.as_mut().unwrap().search.selected = at);
    run.press("Enter in the switcher", Key::Enter, NONE);
    run.check("Cmd-P finds a page by search and Enter opens it in the active tab", run.rt.state.palette.is_none() && run.rt.state.tab().spec.path.ends_with("milk.md"), format!("{hits:?} -> {} open {} back {:?} tabs {:?}", run.rt.state.tab().spec.path, run.rt.state.palette.is_some(), run.rt.state.tab().back, run.rt.state.root));
    run.finish();
}
