//! Frame times on a big page and a normal one: a scratch folder of 2,700 text items (about `drawer`'s size) and the scratch
//! page. Times typing in a row (key to committed frame), scrolling and moving the row cursor, prints each one's p50 and p95,
//! and fails when the big page's p95 is over 8 ms or the normal page's is over 4 ms.

mod harness;

use harness::{NONE, PAGE, Run};
use rune::Key;
use serde_json::json;
use std::time::Instant;

const BIG: &str = "drawer/big";

fn percentile(times: &mut [f64], p: f64) -> f64 {
    times.sort_by(f64::total_cmp);
    times[((times.len() as f64 - 1.0) * p).round() as usize]
}

/// Times each step to its committed frame and returns the p50 and p95 in ms.
fn time(run: &mut Run, label: &str, steps: usize, mut step: impl FnMut(&mut Run, usize)) -> f64 {
    let mut times = Vec::new();
    for i in 0..steps {
        let start = Instant::now();
        step(run, i);
        run.rt.frame(1.0 / 60.0);
        times.push(start.elapsed().as_secs_f64() * 1000.0);
        run.settle();
    }
    let (p50, p95) = (percentile(&mut times, 0.5), percentile(&mut times, 0.95));
    println!("{label}: p50 {p50:.2} ms, p95 {p95:.2} ms");
    p95
}

fn walk(run: &mut Run, page: &str) -> f64 {
    run.rt.update(|s, _| s.tab_mut().open(page));
    run.settle();
    let rows = run.rt.state.tab().lines.len();
    println!("\n{page}: {rows} rows");
    let body = run.rect(&format!("body:{}", run.rt.state.active_id().unwrap()));
    let bottom = run.rt.elements().into_iter().filter(|element| element.key.as_deref().is_some_and(|key| key.starts_with("row:"))).map(|element| element.rect[1] + element.rect[3]).fold(0.0, f32::max);
    run.check(&format!("{page}: the rows fill the page's viewport"), rows < 20 || bottom >= body[1] + body[3], format!("last row ends at {bottom}, the viewport at {}", body[1] + body[3]));
    let first = run.rt.state.tab().lines.iter().find(|line| line.row.editable()).map(|line| line.edit.text.clone()).unwrap();
    run.click(&first, 0);
    let typing = time(run, "type a letter", 30, |run, _| run.rt.key(rune::KeyEvent { key: Key::Text("x".into()), mods: NONE }));
    let typed = run.rt.state.tab().lines.iter().any(|line| line.edit.text.starts_with(&"x".repeat(30)));
    run.press("Escape", Key::Escape, NONE);
    let start = run.rt.state.tab().cursor.unwrap_or(0);
    let cursor = time(run, "row cursor down", 30, |run, _| run.rt.key(rune::KeyEvent { key: Key::Down, mods: NONE }));
    let moved = run.rt.state.tab().cursor.unwrap_or(0) - start;
    let body = run.rect(&format!("body:{}", run.rt.state.active_id().unwrap()));
    let scroll = time(run, "scroll", 40, |run, _| run.rt.wheel(body[0] + body[2] / 2.0, body[1] + body[3] / 2.0, -60.0));
    let offset = run.rt.state.tab().scroll.get();
    let mut landing = Vec::new();
    for _ in 0..6 {
        run.rt.update(|s, _| s.tab_mut().reload());
        let asked = Instant::now();
        while !run.rt.state.tab().conn.service.idle() && asked.elapsed().as_secs() < 5 { std::thread::sleep(std::time::Duration::from_millis(2)); }
        let start = Instant::now();
        run.rt.frame(1.0 / 60.0);
        landing.push(start.elapsed().as_secs_f64() * 1000.0);
        run.settle();
    }
    let landed = percentile(&mut landing, 0.95);
    println!("a rebuilt page lands: p95 {landed:.2} ms");
    run.check(&format!("{page}: typing, the row cursor and the scroll did what they were timed doing"), typed && moved == 30.min(rows - 1 - start) && offset > 1000.0_f32.min((rows as f32 - 14.0) * 20.0), format!("typed {typed}, cursor moved {moved}, scrolled to {offset}"));
    typing.max(cursor).max(scroll).max(landed)
}

#[test]
fn frame_times() {
    let mut run = Run::start(4799);
    let texts: Vec<String> = (1..=2700).map(|n| format!("Note {n}: a line of text about as long as a drawer note")).collect();
    let client = run.rt.state.tab().conn.client.clone();
    client.call("/directory/create", json!({ "parentPath": "drawer", "name": "big" })).unwrap();
    client.call("/file/create-many", json!({ "parentPath": BIG, "texts": texts, "position": "end" })).unwrap();
    let normal = walk(&mut run, PAGE);
    let big = walk(&mut run, BIG);
    run.check("a page of 2,700 rows commits a frame in under 8 ms (p95)", big < 8.0, format!("{big:.2} ms"));
    run.check("a normal page commits a frame in under 4 ms (p95)", normal < 4.0, format!("{normal:.2} ms"));
    run.finish();
}
