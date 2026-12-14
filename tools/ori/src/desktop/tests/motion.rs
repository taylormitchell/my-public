//! Navigation is instant: after a click or a key opens another page, the frames the window draws while the page loads and lands
//! hold no layout in motion, so no frame differs from the one before it by a spring step or a fade. A new item and an edited
//! one are each one row from the first key to the saved entry (ORI-217): the same element in the same place, with its glyph
//! and the text its editor left with in every frame.

mod harness;

use harness::{CMD, NONE, PAGE, Run};
use rune::{Key, KeyEvent};
use std::time::Instant;

fn layout(run: &Run) -> Vec<(String, [i32; 4], u32)> {
    let mut all: Vec<_> = run.rt.elements().into_iter().filter_map(|element| {
        let key = element.key?;
        let [x, y, w, h] = element.rect;
        let moving = element.exiting || element.rect.iter().zip(element.target).any(|(a, b)| (a - b).abs() > 0.01);
        Some((key, [(x * 100.0) as i32, (y * 100.0) as i32, (w * 100.0) as i32, (h * 100.0) as i32], (element.opacity * 1000.0) as u32 + moving as u32 * 100_000))
    }).collect();
    all.sort();
    all
}

/// Frames drawn until the page has loaded and a few more; each as the layout it drew.
fn frames_after(run: &mut Run) -> Vec<Vec<(String, [i32; 4], u32)>> {
    // The pointer leaves the page, so a row that lands under it does not reveal its hover controls (the gutter and the Open
    // control), which shows a frame after the row is laid out.
    run.rt.pointer_move(2.0, 300.0);
    let start = Instant::now();
    let mut frames = Vec::new();
    loop {
        run.rt.frame(1.0 / 60.0);
        frames.push(layout(run));
        if run.rt.state.in_flight() == 0 && start.elapsed().as_secs_f64() > 0.05 { break; }
        if start.elapsed().as_secs_f64() > 5.0 { break; }
        std::thread::sleep(std::time::Duration::from_millis(2));
    }
    for _ in 0..30 { run.rt.frame(1.0 / 60.0); frames.push(layout(run)); }
    frames
}

fn steady(run: &mut Run, step: &str, frames: Vec<Vec<(String, [i32; 4], u32)>>) {
    let settled = frames.iter().rposition(|frame| frame != frames.last().unwrap()).map_or(0, |i| i + 1);
    let changes = frames.windows(2).filter(|pair| pair[0] != pair[1]).count();
    println!("{step}: {} frames, {changes} changed, last change at frame {settled}", frames.len());
    let moving = frames.iter().filter(|frame| frame.iter().any(|element| element.2 >= 100_000)).count();
    let tween = frames.windows(2).enumerate().filter(|(_, pair)| pair[0] != pair[1] && pair[0].len() == pair[1].len() && pair[0].iter().zip(&pair[1]).any(|(a, b)| a.0 == b.0 && a != b)).count();
    let changed: Vec<&String> = frames.windows(2).flat_map(|pair| pair[0].iter().zip(&pair[1]).filter(|(a, b)| pair[0].len() == pair[1].len() && a.0 == b.0 && a != b).map(|(a, _)| &a.0).collect::<Vec<_>>()).collect();
    run.check(&format!("{step}: no element moves or fades between frames"), tween == 0 && moving == 0, format!("{tween} frames changed an element in place ({changed:?}), {moving} frames had one springing, of {} frames", frames.len()));
}

#[test]
fn navigation_draws_no_intermediate_frames() {
    let mut run = Run::start(4794);
    let uid = run.uid("Buy groceries");
    let (x, y) = run.rt.find(&format!("open:{uid}")).unwrap();
    run.rt.pointer_down(x, y);
    run.rt.pointer_up(x, y);
    let frames = frames_after(&mut run);
    steady(&mut run, "opening a todo", frames);

    run.rt.key(KeyEvent { key: Key::Command('['), mods: CMD });
    let frames = frames_after(&mut run);
    steady(&mut run, "Cmd-[", frames);

    let (x, y) = run.rt.find(&format!("open:{}", run.uid("Buy groceries"))).unwrap();
    run.rt.pointer_down(x, y);
    run.rt.pointer_up(x, y);
    run.settle();
    // A click moves the pointer there first, which ends the hover of the row clicked before.
    let (x, y) = run.rt.find(&format!("crumb:{PAGE}")).unwrap();
    run.rt.pointer_move(x, y);
    run.rt.frame(1.0 / 60.0);
    run.rt.pointer_down(x, y);
    run.rt.pointer_up(x, y);
    let frames = frames_after(&mut run);
    steady(&mut run, "a breadcrumb", frames);
    a_new_or_edited_row_is_one_row_until_saved(&mut run);
    run.finish();
}

/// Sends `keys` a frame apart, then draws until every call has landed and a few frames more; each frame as each line's uid,
/// edit text, row rect and opacity and whether its todo glyph showed, and whether any element was springing or leaving.
fn frames_of(run: &mut Run, keys: Vec<Key>) -> Vec<(Vec<(u64, String, [i32; 5], bool)>, bool)> {
    let shot = |run: &Run| {
        let elements = run.rt.elements();
        let element = |key: &str| elements.iter().find(|element| element.key.as_deref() == Some(key));
        let lines = run.rt.state.tab().lines.iter().filter_map(|line| {
            let row = element(&format!("row:{}", line.uid))?;
            let [x, y, w, h] = row.rect.map(|v| (v * 100.0) as i32);
            Some((line.uid, line.edit.text.clone(), [x, y, w, h, (row.opacity * 1000.0) as i32], element(&format!("check:{}", line.uid)).is_some()))
        }).collect();
        let moving = elements.iter().any(|element| element.exiting || element.rect.iter().zip(element.target).any(|(a, b)| (a - b).abs() > 0.01));
        (lines, moving)
    };
    run.rt.pointer_move(2.0, 300.0);
    let mut frames = Vec::new();
    for key in keys {
        run.rt.key(KeyEvent { key, mods: NONE });
        run.rt.frame(1.0 / 60.0);
        frames.push(shot(run));
    }
    let start = Instant::now();
    while run.rt.state.in_flight() > 0 && start.elapsed().as_secs_f64() < 5.0 {
        std::thread::sleep(std::time::Duration::from_millis(2));
        run.rt.frame(1.0 / 60.0);
        frames.push(shot(run));
    }
    for _ in 0..20 { run.rt.frame(1.0 / 60.0); frames.push(shot(run)); }
    frames
}

/// What drew `uid` differently from the frame before, from the frame it first showed in: it went, moved, lost or gained its
/// glyph, or showed a text other than one of `texts`.
fn changes(frames: &[(Vec<(u64, String, [i32; 5], bool)>, bool)], uid: u64, texts: &[&str]) -> Vec<String> {
    let shown: Vec<Option<&(u64, String, [i32; 5], bool)>> = frames.iter().map(|(lines, _)| lines.iter().find(|line| line.0 == uid)).collect();
    let first = shown.iter().position(Option::is_some).unwrap_or(shown.len());
    let mut changes = Vec::new();
    for (i, pair) in shown[first..].windows(2).enumerate() {
        match pair {
            [Some(a), Some(b)] if a.2 != b.2 || a.3 != b.3 => changes.push(format!("frame {}: {:?} -> {:?}", first + i + 1, (a.2, a.3), (b.2, b.3))),
            [Some(_), None] => changes.push(format!("frame {}: gone", first + i + 1)),
            _ => {}
        }
    }
    changes.extend(shown.iter().enumerate().skip(first).filter_map(|(i, line)| line.filter(|line| !texts.contains(&line.1.as_str())).map(|line| format!("frame {i}: text {:?}", line.1))));
    changes
}

/// The checks share the navigation check's run: a test binary's checks run on threads of one process, which share the
/// harness's workspace.
fn a_new_or_edited_row_is_one_row_until_saved(run: &mut Run) {
    // Two todos made with Enter between them: each draft's element becomes its entry's, its glyph never drops and it never moves.
    run.tap(&format!("add:{}", run.uid("Call the bank")));
    let first = run.rt.state.tab().focused().map(|i| run.rt.state.tab().lines[i].uid).unwrap_or_default();
    let frames = frames_of(run, vec![Key::Text("Alpha".into()), Key::Enter, Key::Text("Beta".into()), Key::Escape]);
    let (alpha, beta) = (run.uid("Alpha"), run.uid("Beta"));
    let moved = frames.iter().filter(|(_, moving)| *moving).count();
    let (alpha_changes, beta_changes) = (changes(&frames, alpha, &["", "A", "Alpha"]), changes(&frames, beta, &["", "Beta"]));
    let made = std::fs::metadata(format!("/tmp/ori-rune-spike-{}/my/{PAGE}/alpha", run.port)).is_ok() && std::fs::metadata(format!("/tmp/ori-rune-spike-{}/my/{PAGE}/beta", run.port)).is_ok();
    run.check("Enter, Enter, typing and leaving keep each new todo's row from the first key to the saved entry", made && alpha == first && alpha_changes.is_empty() && beta_changes.is_empty() && moved == 0,
        format!("made {made}, draft {first} entry {alpha}, Alpha {alpha_changes:?}, Beta {beta_changes:?}, {moved} frames in motion of {}, rows {:?}", frames.len(), run.texts()));

    // Leaving a title's editor shows the text it left with in every frame, through the rename and the reload, in the same row.
    run.click("Plan the trip", 13);
    let uid = run.uid("Plan the trip");
    let frames = frames_of(run, vec![Key::Text(" soon".into()), Key::Escape]);
    let changed = changes(&frames, uid, &["Plan the trip soon"]);
    let title = std::fs::read_to_string(format!("/tmp/ori-rune-spike-{}/my/{PAGE}/plan-the-trip/.ori.json", run.port)).unwrap_or_default();
    run.check("leaving an edited title shows its new text until the saved title arrives, in the same row", changed.is_empty() && title.contains("Plan the trip soon"),
        format!("{changed:?} of {} frames, rows {:?}", frames.len(), run.texts()));
}
