//! Navigation is instant: after a click or a key opens another page, the frames the window draws while the page loads and lands
//! hold no layout in motion, so no frame differs from the one before it by a spring step or a fade.

mod harness;

use harness::{CMD, PAGE, Run};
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
    run.finish();
}
