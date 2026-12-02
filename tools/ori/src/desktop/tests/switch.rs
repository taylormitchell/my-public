//! A page switches as one thing. Over a slow service, every frame drawn while Open, Back, Forward or a breadcrumb loads the
//! next page shows one page in all its parts: the breadcrumbs, the tab's title, the identity line, the header's item and
//! fields, and the rows. Back to a page the tab visited draws it from what the worker holds before reading what changed.

mod harness;

use harness::{CMD, PAGE, Run};
use rune::{Key, KeyEvent};
use std::time::Instant;

const DELAY_MS: u64 = 150;

/// The page each part of the active tab shows in the frame just drawn.
#[derive(Debug, PartialEq)]
struct Parts { crumbs: String, tab: String, identity: String, header: String, fields: Vec<String>, rows: Vec<String> }

fn parts(run: &Run) -> Parts {
    let crumbs = run.rt.elements().into_iter().filter_map(|element| element.key?.strip_prefix("crumb:").map(str::to_owned)).max_by_key(String::len).unwrap_or_default();
    let tab = run.rt.state.tab();
    let mut fields: Vec<String> = tab.header.fields.iter().filter_map(|field| Some(field.key.strip_prefix("field:")?.rsplit_once(':')?.0.to_owned())).collect();
    fields.dedup();
    let mut rows: Vec<String> = tab.lines.iter().filter(|line| line.row.depth == 0 && !line.row.directory.is_empty()).map(|line| line.row.directory.clone()).collect();
    rows.sort();
    rows.dedup();
    Parts { crumbs, tab: tab.title(), identity: tab.title.text.clone(), header: tab.header.item["path"].as_str().unwrap_or_default().to_owned(), fields, rows }
}

/// The page every part shows, or what disagrees.
fn page_of(parts: &Parts, titles: &[(&str, &str)]) -> Result<String, String> {
    let page = &parts.header;
    let title = titles.iter().find(|(path, _)| path == page).map(|(_, title)| *title).unwrap_or("?");
    let agree = parts.crumbs == *page && parts.tab == title && parts.identity == title && parts.fields.iter().all(|path| path == page) && parts.rows.iter().all(|path| path == page);
    if agree { Ok(page.clone()) } else { Err(format!("{parts:?}")) }
}

/// Frames after a step until its calls have landed, each with when it was drawn; fails on a frame whose parts show two pages.
/// Returns the ms to the first frame that shows `to`.
fn switch(run: &mut Run, step: &str, to: &str, titles: &[(&str, &str)], start: Instant) -> Option<f64> {
    let mut first = None;
    let mut bad = Vec::new();
    let mut count = 0;
    loop {
        run.rt.frame(1.0 / 60.0);
        count += 1;
        let ms = start.elapsed().as_secs_f64() * 1000.0;
        match page_of(&parts(run), titles) {
            Ok(page) => if page == to && first.is_none() { first = Some(ms) },
            Err(mixed) => if bad.len() < 3 { bad.push(format!("{ms:.0} ms: {mixed}")) },
        }
        if (run.rt.state.in_flight() == 0 && start.elapsed().as_millis() > 50) || start.elapsed().as_secs() > 10 { break; }
        std::thread::sleep(std::time::Duration::from_millis(2));
    }
    run.check(&format!("{step}: every frame shows one page"), bad.is_empty(), format!("{count} frames; {}", if bad.is_empty() { "all whole".to_owned() } else { bad.join("\n  ") }));
    run.check(&format!("{step}: lands on {to}"), first.is_some(), format!("first whole frame at {:.0} ms", first.unwrap_or(f64::NAN)));
    first
}

#[test]
fn a_page_switches_whole() {
    let mut run = Run::start_slow(4791, DELAY_MS);
    let groceries = format!("{PAGE}/buy-groceries");
    let titles = [(PAGE, "rune-spike"), (groceries.as_str(), "Buy groceries")];
    let settled = page_of(&parts(&run), &titles);
    run.check("the scratch page shows whole", settled.as_deref() == Ok(PAGE), format!("{settled:?}"));

    let (x, y) = run.rt.find(&format!("open:{}", run.uid("Buy groceries"))).unwrap();
    run.rt.pointer_move(x, y);
    run.rt.frame(1.0 / 60.0);
    let start = Instant::now();
    run.rt.pointer_down(x, y);
    run.rt.pointer_up(x, y);
    run.rt.pointer_move(2.0, 300.0);
    switch(&mut run, "Open a todo", &groceries, &titles, start);

    // Another device writes into the folder, so what the worker holds of it is stale when Back returns there.
    std::fs::write(format!("/tmp/ori-rune-spike-{}/my/{PAGE}/written-elsewhere.md", run.port), "Written elsewhere\n").unwrap();
    let start = Instant::now();
    while start.elapsed().as_millis() < 1500 { run.rt.frame(1.0 / 60.0); std::thread::sleep(std::time::Duration::from_millis(20)); }
    run.settle();

    let start = Instant::now();
    run.rt.key(KeyEvent { key: Key::Command('['), mods: CMD });
    let back = switch(&mut run, "Back (Cmd-[)", PAGE, &titles, start);
    run.check("Back draws the held page before any read answers", back.is_some_and(|ms| ms < DELAY_MS as f64), format!("{back:?} ms, a read takes {DELAY_MS} ms"));
    run.check("then shows what changed", run.texts().contains(&"written-elsewhere.md".to_owned()), format!("{:?}", run.texts()));

    let start = Instant::now();
    run.rt.key(KeyEvent { key: Key::Command(']'), mods: CMD });
    switch(&mut run, "Forward (Cmd-])", &groceries, &titles, start);

    let (x, y) = run.rt.find(&format!("crumb:{PAGE}")).unwrap();
    run.rt.pointer_move(x, y);
    run.rt.frame(1.0 / 60.0);
    let start = Instant::now();
    run.rt.pointer_down(x, y);
    run.rt.pointer_up(x, y);
    switch(&mut run, "a breadcrumb", PAGE, &titles, start);
    run.finish();
}
