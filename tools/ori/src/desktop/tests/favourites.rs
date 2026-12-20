//! A favourite removed from the sidebar stays gone in every frame the window draws, and one added stays: an answer the service
//! gave to a read of the config that was asked before the write must not put the old favourites back.

mod harness;

use harness::{PAGE, Run};
use ori_desktop::tab::Tab;

type Shown = Vec<Vec<String>>;

fn sidebar(run: &Run) -> Vec<String> {
    run.rt.elements().into_iter().filter_map(|element| element.key?.strip_prefix("fav:").map(str::to_owned)).collect()
}

/// Runs `act`, then draws until every call has landed and a few frames more; the favourites each frame drew.
fn frames_during(run: &mut Run, act: impl FnOnce(&mut Tab)) -> Shown {
    run.rt.update(|s, _| { let id = s.active_id().unwrap(); s.act(id, act); });
    let mut frames = vec![sidebar(run)];
    let start = std::time::Instant::now();
    while run.rt.state.in_flight() > 0 && start.elapsed().as_secs_f64() < 5.0 {
        std::thread::sleep(std::time::Duration::from_millis(2));
        run.rt.frame(1.0 / 60.0);
        frames.push(sidebar(run));
    }
    for _ in 0..20 { run.rt.frame(1.0 / 60.0); frames.push(sidebar(run)); }
    frames
}

fn favourites(run: &mut Run, groceries: &str) {
    let all = vec![PAGE.to_owned(), groceries.to_owned()];
    frames_during(run, |tab| tab.save_favourites(all));
    assert_eq!(sidebar(run), vec![PAGE.to_owned(), groceries.to_owned()]);
}

fn removal(run: &mut Run, label: &str, act: impl FnOnce(&mut Tab), gone: &[&str], kept: &[&str]) {
    let groceries = format!("{PAGE}/buy-groceries");
    favourites(run, &groceries);
    let frames = frames_during(run, act);
    let back = frames.iter().skip(1).position(|frame| gone.iter().any(|path| frame.contains(&path.replace("GROCERIES", &groceries))));
    let lost = frames.iter().skip(1).position(|frame| kept.iter().any(|path| !frame.contains(&path.replace("GROCERIES", &groceries))));
    run.check(label, back.is_none() && lost.is_none(), format!("a removed favourite drew in frame {back:?}, a kept one was missing in frame {lost:?}, of {} frames, last {:?}", frames.len(), frames.last()));
}

fn checks(run: &mut Run) {
    let groceries = format!("{PAGE}/buy-groceries");
    let remove = groceries.clone();
    removal(run, "a favourite removed while a config read is out stays gone", move |tab| { tab.read_config(); tab.remove_favourite(&remove) }, &["GROCERIES"], &[PAGE]);
    let (first, second) = (PAGE.to_owned(), groceries.clone());
    removal(run, "two favourites removed one after the other stay gone", move |tab| { tab.remove_favourite(&second); tab.remove_favourite(&first) }, &["GROCERIES", PAGE], &[]);

    run.rt.update(|s, _| { let id = s.active_id().unwrap(); s.act(id, |tab| tab.save_favourites(vec![])); });
    run.settle();
    let frames = frames_during(run, |tab| { tab.read_config(); tab.save_favourites(vec![PAGE.to_owned(), format!("{PAGE}/buy-groceries")]) });
    let missing = frames.iter().skip(1).position(|frame| frame.len() != 2);
    run.check("a favourite added while a config read is out is drawn in every frame after it", missing.is_none(), format!("missing in frame {:?} of {}, last {:?}", missing.map(|i| i + 1), frames.len(), frames.last()));
}

#[test]
fn a_removed_favourite_never_comes_back_in_the_sidebar() {
    let mut run = Run::start_slow(4812, 30);
    checks(&mut run);
    run.finish();

    let mut local = Run::start_with(4813, true);
    checks(&mut local);
    local.finish();
}
