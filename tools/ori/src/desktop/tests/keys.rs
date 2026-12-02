//! hjkl mirror the arrow keys with Alt and Shift on the row cursor, an Option letter read by its physical key, and the
//! cursor staying on a row an Option move carries.

mod harness;

use harness::{ALT, NONE, Run};
use rune::Key;

fn cursor_on(run: &mut Run, title: &str) {
    let i = run.index(title);
    run.rt.update(|s, _| { let tab = s.tab_mut(); tab.blur(); tab.cursor = Some(i); });
}

#[test]
fn keys() {
    let mut run = Run::start(4793);
    let cursor = |run: &Run| run.rt.state.tab().cursor;
    // hjkl mirror the arrows, modifiers included; Option-letters read the physical key, not the symbol they type.
    let order = |run: &Run| run.texts();
    cursor_on(&mut run, "Buy groceries");
    let before = order(&run);
    let at = run.index("Buy groceries");
    run.option("∆", false, rune::PhysicalKeyCode::KeyJ, 'j');
    let after = order(&run);
    run.check("Option-J moves the row down like Option-Down", after != before && after.iter().position(|text| text == "Buy groceries") == Some(at + 1), format!("{before:?} -> {after:?}"));
    run.option("˚", false, rune::PhysicalKeyCode::KeyK, 'k');
    run.check("Option-K moves the row back up", order(&run) == before, format!("{:?}", order(&run)));
    run.press("Option-Down", Key::Down, ALT);
    run.check("Option-Down moves the row down", order(&run) == after, format!("{:?}", order(&run)));
    run.press("Option-Up", Key::Up, ALT);
    run.option("Ô", true, rune::PhysicalKeyCode::KeyJ, 'j');
    run.check("Option-Shift-J moves the row down like Option-Shift-Down", order(&run) == after, format!("{:?}", order(&run)));
    run.option("\u{f8ff}", true, rune::PhysicalKeyCode::KeyK, 'k');
    run.check("Option-Shift-K moves the row back up", order(&run) == before, format!("{:?}", order(&run)));

    // The cursor and the selection stay on rows an Option move carries, through the prediction and the settle after the write.
    run.press("Escape", Key::Escape, NONE);
    let moving = "Last line".to_string();
    cursor_on(&mut run, &moving);
    let start = run.index(&moving);
    run.press("Option-Up", Key::Up, ALT);
    run.press("Option-Up", Key::Up, ALT);
    let at = run.index(&moving);
    run.check("Option-Up twice moves the row up two places with the cursor on it", at + 2 == start && cursor(&run) == Some(at), format!("{start} -> {at}, cursor {:?}", cursor(&run)));
    run.press("Option-Up", Key::Up, ALT);
    let again = run.index(&moving);
    run.check("Option-Up again moves it further, the cursor still on it", again + 1 == at && cursor(&run) == Some(again), format!("{at} -> {again}, cursor {:?}", cursor(&run)));
    for _ in 0..3 { run.press("Option-Down", Key::Down, ALT); }

    // Keys the table shares with the web that had no handler: zv toggles the layout, n starts a new item at the top.
    cursor_on(&mut run, "Plan the trip");
    run.typed("z");
    run.typed("v");
    run.check("zv switches the page to List", run.rt.state.tab().spec.layout == "list", run.rt.state.tab().spec.layout.clone());
    run.typed("z");
    run.typed("v");
    run.check("zv switches back to Document", run.rt.state.tab().spec.layout == "document", run.rt.state.tab().spec.layout.clone());
    cursor_on(&mut run, "Plan the trip");
    run.typed("n");
    run.check("n starts a new item draft on the page", run.rt.state.tab().lines.iter().any(|line| line.draft.is_some()), format!("{:?}", run.texts()));

    run.finish();
}

/// Every command of the shared key table with a desktop key runs on the desktop, or the desktop's entries in the shared
/// exceptions file (`design/behavior/parity-exceptions.json`) name it as an adaptation or a known gap. A key that the table
/// binds and nothing handles does nothing, as `n` once did.
fn no_desktop() -> Vec<String> {
    let file: serde_json::Value = serde_json::from_str(include_str!("../../../design/behavior/parity-exceptions.json")).expect("parity-exceptions.json parses");
    file["exceptions"].as_array().into_iter().flatten()
        .filter(|entry| entry["client"] == "desktop" && entry["surface"].as_str().is_none_or(|surface| surface == "keys"))
        .flat_map(|entry| match &entry["subject"] {
            serde_json::Value::Array(subjects) => subjects.iter().filter_map(|subject| subject.as_str().map(str::to_owned)).collect(),
            subject => subject.as_str().map(str::to_owned).into_iter().collect::<Vec<_>>(),
        })
        .collect()
}

fn excepted(listed: &[String], id: &str) -> bool {
    listed.iter().any(|subject| subject == id || subject == "surface:keys" || subject.strip_suffix('*').is_some_and(|prefix| id.starts_with(prefix)))
}

#[test]
fn every_keyed_command_has_a_desktop_handler() {
    let listed = no_desktop();
    let handled = |id: &str| ori_desktop::commands::HANDLES.contains(&id) || ori_desktop::commands::KEY_ONLY.contains(&id);
    let unhandled: Vec<&str> = ori_desktop::keys::table().iter().map(|(id, _)| id.as_str()).filter(|id| !handled(id) && !excepted(&listed, id)).collect();
    assert!(unhandled.is_empty(), "keyed commands with no desktop handler and no desktop entry in parity-exceptions.json: {unhandled:?}");
    let stale: Vec<&String> = listed.iter().filter(|subject| handled(subject)).collect();
    assert!(stale.is_empty(), "parity-exceptions.json lists commands the desktop now handles: {stale:?}");
}
