//! Navigation is instant: after a click or a key opens another page, the frames the window draws while the page loads and lands
//! hold no layout in motion, so no frame differs from the one before it by a spring step or a fade. A new item and an edited
//! one are each one row from the first key to the saved entry (ORI-217): the same element in the same place, with its glyph
//! and the text its editor left with in every frame, as the window drew it, not as the line's edit holds it. A heading draft
//! draws its dim `#` marker in the glyph slot and its title at the x it has once saved (ORI-238), from the first frame.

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
    a_new_item_keeps_its_text_when_left(&mut run);
    a_heading_draft_is_laid_out_as_the_heading_it_becomes(&mut run);
    hovering_a_row_never_changes_its_height(&mut run);
    run.finish();

    let mut local = Run::start_with(4797, true);
    a_new_item_keeps_its_text_when_left(&mut local);
    a_heading_draft_is_laid_out_as_the_heading_it_becomes(&mut local);
    local.finish();
}

/// One line as a frame drew it: its element's rect and opacity, whether its todo glyph showed, the heading marker's rect, the
/// text its field element drew (not the edit's own, which a stale tree can leave unseen), and that field's place, colour and
/// typography.
#[derive(Clone, PartialEq)]
struct Seen { uid: u64, drawn: String, rect: [i32; 5], glyph: bool, marker: Option<[i32; 4]>, ink: String }

/// The lines of one frame, and whether any element was springing or leaving.
type Frame = (Vec<Seen>, bool);

fn shot(run: &Run) -> Frame {
    let elements = run.rt.elements();
    let element = |key: &str| elements.iter().find(|element| element.key.as_deref() == Some(key));
    let lines = run.rt.state.tab().lines.iter().filter_map(|line| {
        let row = element(&format!("row:{}", line.uid))?;
        let [x, y, w, h] = row.rect.map(|v| (v * 100.0) as i32);
        let field = element(&line.field());
        let drawn = field.and_then(|field| field.text.clone()).unwrap_or_default();
        let ink = field.map(|field| format!("{:?} {:?} {:?}", field.rect.map(|v| (v * 100.0) as i32)[..2].to_vec(), field.text_color, field.text_style)).unwrap_or_default();
        let marker = element(&format!("marker:{}", line.uid)).map(|marker| marker.rect.map(|v| (v * 100.0) as i32));
        Some(Seen { uid: line.uid, drawn, rect: [x, y, w, h, (row.opacity * 1000.0) as i32], glyph: element(&format!("check:{}", line.uid)).is_some(), marker, ink })
    }).collect();
    let moving = elements.iter().any(|element| element.exiting || element.rect.iter().zip(element.target).any(|(a, b)| (a - b).abs() > 0.01));
    (lines, moving)
}

/// Runs `act`, which calls `draw` after each input to draw a frame, then draws until every call has landed and a few frames
/// more; each frame as what `shot` saw.
fn frames_during(run: &mut Run, act: impl FnOnce(&mut Run, &mut dyn FnMut(&mut Run))) -> Vec<Frame> {
    run.rt.pointer_move(2.0, 300.0);
    let mut frames = Vec::new();
    act(run, &mut |run| { run.rt.frame(1.0 / 60.0); frames.push(shot(run)); });
    let start = Instant::now();
    while run.rt.state.in_flight() > 0 && start.elapsed().as_secs_f64() < 5.0 {
        std::thread::sleep(std::time::Duration::from_millis(2));
        run.rt.frame(1.0 / 60.0);
        frames.push(shot(run));
    }
    for _ in 0..20 { run.rt.frame(1.0 / 60.0); frames.push(shot(run)); }
    frames
}

/// Sends `keys` a frame apart, then draws until every call has landed.
fn frames_of(run: &mut Run, keys: Vec<Key>) -> Vec<Frame> {
    frames_during(run, |run, draw| for key in keys { run.rt.key(KeyEvent { key, mods: NONE }); draw(run); })
}

/// What drew `uid` differently from the frame before, from the frame it first showed in: it went, moved, lost or gained its
/// glyph or heading marker, changed its colour, typography or place, or drew a text other than one of `texts`.
fn changes(frames: &[Frame], uid: u64, texts: &[&str]) -> Vec<String> {
    let shown: Vec<Option<&Seen>> = frames.iter().map(|(lines, _)| lines.iter().find(|line| line.uid == uid)).collect();
    let first = shown.iter().position(Option::is_some).unwrap_or(shown.len());
    let mut changes = Vec::new();
    for (i, pair) in shown[first..].windows(2).enumerate() {
        match pair {
            [Some(a), Some(b)] if a.rect != b.rect || a.glyph != b.glyph || a.marker != b.marker || a.ink != b.ink => changes.push(format!("frame {}: {:?} -> {:?}", first + i + 1, (a.rect, a.glyph, a.marker, &a.ink), (b.rect, b.glyph, b.marker, &b.ink))),
            [Some(_), None] => changes.push(format!("frame {}: gone", first + i + 1)),
            _ => {}
        }
    }
    changes.extend(shown.iter().enumerate().skip(first).filter_map(|(i, line)| line.filter(|line| !texts.contains(&line.drawn.as_str())).map(|line| format!("frame {i}: text {:?}", line.drawn))));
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

/// New item, its text typed a key at a time, then left by Escape or by a click beside the rows: the row draws the text it was
/// left with, in the same colour, typography and place, in every frame until the entry is saved. The tree the row is drawn
/// from was built before the typing, so a frame drawn before the next build lands must not take its text from there.
fn a_new_item_keeps_its_text_when_left(run: &mut Run) {
    let port = run.port;
    let made = |name: &str| std::fs::metadata(format!("/tmp/ori-rune-spike-{port}/my/{PAGE}/{name}")).is_ok() || std::fs::metadata(format!("/tmp/ori-rune-spike-{port}/my/{PAGE}/{name}.md")).is_ok();
    for (label, prefix, text, name, escape) in [("text, Escape", "", "Fresh idea", "fresh-idea", true), ("text, click away", "", "Second idea", "second-idea", false), ("todo, Escape", "[] ", "Fresh todo", "fresh-todo", true), ("todo, click away", "[] ", "Second todo", "second-todo", false), ("empty, Escape", "", "", "untitled", true)] {
        run.tap("new-item");
        let uid = run.rt.state.tab().focused().map(|i| run.rt.state.tab().lines[i].uid).unwrap_or_default();
        if !prefix.is_empty() { run.typed(prefix); }
        for letter in text.chars() { run.typed(&letter.to_string()); }
        let frames = if escape { frames_of(run, vec![Key::Escape]) } else { frames_during(run, |run, draw| { run.rt.pointer_down(700.0, 480.0); run.rt.pointer_up(700.0, 480.0); draw(run); }) };
        let changed = changes(&frames, uid, &[text]);
        let moved = frames.iter().filter(|(_, moving)| *moving).count();
        run.check(&format!("a new item ({label}) draws its text, colour and place unchanged from leaving it to the saved entry"), changed.is_empty() && moved == 0 && made(name) && run.rt.state.tab().lines.iter().any(|line| line.uid == uid), format!("{changed:?}, {moved} frames in motion of {}, made {}, rows {:?}", frames.len(), made(name), run.texts()));
        run.settle();
    }
}

/// A heading typed as `## ` and its title, then saved by Escape: the draft draws as the heading it becomes. Its marker is in the
/// glyph slot and its field holds only the title, at the x the saved heading's text has, in the same font, so no frame from
/// the first key to the saved entry moves or changes either. Backspace in the empty heading draft gives the marker back as
/// text, and typing a space after it makes the heading again.
fn a_heading_draft_is_laid_out_as_the_heading_it_becomes(run: &mut Run) {
    let port = run.port;
    run.tap("new-item");
    let uid = run.rt.state.tab().focused().map(|i| run.rt.state.tab().lines[i].uid).unwrap_or_default();
    run.typed("##");
    run.typed(" ");
    let empty = shot(run).0.into_iter().find(|line| line.uid == uid);
    run.check("typing `## ` puts the marker in the glyph slot and leaves the field empty", empty.as_ref().is_some_and(|line| line.marker.is_some() && line.drawn.is_empty()), format!("{:?}", empty.map(|line| (line.marker, line.drawn))));
    run.press("Backspace (give the marker back)", Key::Backspace, NONE);
    let text = shot(run).0.into_iter().find(|line| line.uid == uid);
    run.check("Backspace in an empty heading draft returns the marker to the text", text.as_ref().is_some_and(|line| line.marker.is_none() && line.drawn == "## "), format!("{:?}", text.map(|line| (line.marker, line.drawn))));
    run.typed("s");
    run.typed("ide");
    let draft = shot(run);
    let seen = draft.0.iter().find(|line| line.uid == uid).cloned();
    run.check("a heading draft's field holds its title only, beside the marker", seen.as_ref().is_some_and(|line| line.marker.is_some() && line.drawn == "side"), format!("{:?}", seen.as_ref().map(|line| (line.marker, &line.drawn))));

    let mut frames = vec![draft];
    frames.extend(frames_of(run, vec![Key::Escape]));
    let changed = changes(&frames, uid, &["side"]);
    let (first, last) = (frames.first().and_then(|(lines, _)| lines.iter().find(|line| line.uid == uid)), frames.last().and_then(|(lines, _)| lines.iter().find(|line| line.uid == uid)));
    let same = first.zip(last).is_some_and(|(draft, saved)| draft.marker.is_some() && draft.marker == saved.marker && draft.ink == saved.ink && draft.rect == saved.rect);
    let made = std::fs::read_to_string(format!("/tmp/ori-rune-spike-{port}/my/{PAGE}/side.md")).is_ok_and(|text| text.trim_end() == "## side");
    let moved = frames.iter().filter(|(_, moving)| *moving).count();
    run.check("a heading draft draws its marker, text and font where the saved heading does, in every frame", changed.is_empty() && same && made && moved == 0,
        format!("{changed:?}, draft {:?} saved {:?}, made {made}, {moved} frames in motion of {}, rows {:?}", first.map(|line| (line.marker, &line.ink)), last.map(|line| (line.marker, &line.ink)), frames.len(), run.texts()));
    run.settle();
}

/// A row's hover chips float over the end of its title (PRE-04): hovering a row with several of them, one whose title fits a
/// line and one whose title wraps, shows the chips and leaves the row's height and its title's line count as they were at rest.
fn hovering_a_row_never_changes_its_height(run: &mut Run) {
    run.rt.update(|s, _| s.tab_mut().open("drawer/hover-chips"));
    run.settle();
    for title in ["Print a letter introducing the game, with its QR code", "Write the letter that goes in the box with the game, explaining in a few warm sentences what it is, who made it, how long it takes, why the QR code matters, and what to do when you get stuck partway"] {
        let uid = run.uid(title);
        let (row, field) = (format!("row:{uid}"), run.rt.state.tab().lines[run.index(title)].field());
        let chips = |run: &Run| run.rt.elements().iter().filter(|element| element.key.as_deref().is_some_and(|key| key.starts_with(&format!("chip:{uid}:")))).count();
        run.rt.pointer_move(2.0, 300.0);
        run.settle();
        let (rest, rest_chips) = ([run.rect(&row)[3], run.rect(&field)[3]], chips(run));
        let [x, y, w, h] = run.rect(&row);
        run.rt.pointer_move(x + w / 2.0, y + h / 2.0);
        run.settle();
        let (hover, hover_chips) = ([run.rect(&row)[3], run.rect(&field)[3]], chips(run));
        run.check(&format!("hovering {title:?} shows its chips and leaves its row and title as tall as at rest"), hover_chips > rest_chips && hover == rest, format!("at rest: row and title {rest:?} with {rest_chips} chips, hovered: {hover:?} with {hover_chips} chips"));
    }
    run.rt.pointer_move(2.0, 300.0);
    run.settle();
}
