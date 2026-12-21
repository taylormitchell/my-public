//! A right-click on a title, against a scratch Ori service: unfocused, it opens the row's (or the page's) menu without focusing the
//! field; focused, it keeps the field's own text menu.

mod harness;

use harness::Run;
use rune::{PopupEntry, PopupMenu};

fn titles(menu: Option<&PopupMenu>) -> Vec<String> {
    menu.map(|menu| menu.entries().iter().filter_map(|entry| match entry { PopupEntry::Item(item) => Some(item.title().to_owned()), _ => None }).collect()).unwrap_or_default()
}

#[test]
fn right_click_on_a_title() {
    let mut run = Run::start(4810);
    let rclick = |run: &mut Run, text: &str| {
        let field = run.rt.state.tab().lines[run.index(text)].field();
        let (x, y) = run.rt.find(&field).unwrap_or_else(|| panic!("no element {field}"));
        run.rt.pointer_move(x, y);
        run.rt.secondary_down(x, y);
        run.rt.secondary_up(x, y);
        run.settle();
    };

    // Not focused, a right-click on a row's text opens the row's menu and neither focuses the field nor moves its caret.
    rclick(&mut run, "Short note");
    let offered = titles(run.rt.popup_menu());
    run.check("right-clicking an unfocused title opens the row's menu", offered.iter().any(|title| title.starts_with("Remove")) && offered.iter().any(|title| title == "Open"), format!("{offered:?}"));
    run.check("and leaves the field unfocused", run.focused().is_none(), format!("{:?}", run.focused()));
    let _ = run.rt.resolve_popup(None);
    run.settle();

    // The page's own title does the same with the opened item's menu.
    let title = format!("title:{}", run.rt.state.tab().id);
    let (x, y) = run.rt.find(&title).unwrap_or_else(|| panic!("no element {title}"));
    run.rt.pointer_move(x, y);
    run.rt.secondary_down(x, y);
    run.rt.secondary_up(x, y);
    run.settle();
    let offered = titles(run.rt.popup_menu());
    run.check("right-clicking the page's unfocused title opens the item's menu", offered.iter().any(|title| title.starts_with("Remove")) && run.focused().is_none(), format!("{offered:?}"));
    let _ = run.rt.resolve_popup(None);
    run.settle();

    // Focused, it keeps the field's own menu.
    run.click("Short note", 3);
    rclick(&mut run, "Short note");
    let offered = titles(run.rt.popup_menu());
    run.check("right-clicking the focused title keeps the text menu", offered == ["Cut", "Copy", "Paste"], format!("{offered:?}"));

    run.finish();
}

#[test]
fn right_click_on_a_todo_glyph() {
    let mut run = Run::start(4811);
    let uid = run.rt.state.tab().lines[run.index("Buy groceries")].uid;
    let glyph = format!("check:{uid}");
    let (x, y) = run.rt.find(&glyph).unwrap_or_else(|| panic!("no element {glyph}"));
    run.rt.pointer_move(x, y);
    run.rt.secondary_down(x, y);
    run.rt.secondary_up(x, y);
    run.settle();
    let offered = titles(run.rt.popup_menu());
    run.check("right-clicking a todo's glyph opens only the statuses", offered == ["Ready", "In progress", "Backlog", "Done", "Closed"], format!("{offered:?}"));
    let _ = run.rt.resolve_popup(None);
    run.settle();

    let field = run.rt.state.tab().lines[run.index("Buy groceries")].field();
    let (x, y) = run.rt.find(&field).unwrap_or_else(|| panic!("no element {field}"));
    run.rt.pointer_move(x, y);
    run.rt.secondary_down(x, y);
    run.rt.secondary_up(x, y);
    run.settle();
    let offered = titles(run.rt.popup_menu());
    run.check("right-clicking the title still opens the row's menu", offered.iter().any(|title| title.starts_with("Remove")), format!("{offered:?}"));

    run.finish();
}
