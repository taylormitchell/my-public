//! The sync dot at the window's top right against a scratch Ori service: it shows at launch until a poll answers, a focus that
//! is confirmed at once shows nothing, a workspace that stops answering shows amber and then red, and it goes once the
//! workspace answers again.

mod harness;

use harness::Run;
use ori_desktop::sync::Dot;
use std::time::{Duration, Instant};

fn shown(run: &Run) -> Option<Dot> { run.rt.state.sync_dot.as_ref().map(|(dot, _)| *dot) }

/// Runs frames until `done` or `limit`, returning how long it took and whether the dot was ever up while waiting.
fn until(run: &mut Run, limit: Duration, done: impl Fn(&Run) -> bool) -> (Option<Duration>, Vec<Dot>) {
    let (start, mut seen) = (Instant::now(), Vec::new());
    while start.elapsed() < limit {
        run.rt.frame(1.0 / 60.0);
        if let Some(dot) = shown(run) && seen.last() != Some(&dot) { seen.push(dot); }
        if done(run) { return (Some(start.elapsed()), seen); }
        std::thread::sleep(Duration::from_millis(5));
    }
    (None, seen)
}

fn signal(pid: u32, name: &str) { std::process::Command::new("kill").args([name, &pid.to_string()]).status().unwrap(); }

#[test]
fn the_dot_shows_only_when_the_app_cannot_vouch_for_what_it_shows() {
    let mut run = Run::start(4792);

    let (took, _) = until(&mut run, Duration::from_secs(3), |run| shown(run).is_none());
    run.check("the dot at launch goes once a poll has answered", took.is_some(), format!("{took:?}"));

    run.rt.window_focus(false);
    run.rt.frame(1.0 / 60.0);
    run.rt.window_focus(true);
    let (took, seen) = until(&mut run, Duration::from_secs(3), |run| !run.rt.state.home.as_ref().unwrap().sync.lock().unwrap().in_doubt());
    println!("focus to confirmed: {took:?}");
    run.check("a focus the server confirms at once shows no dot", took.is_some_and(|took| took < Duration::from_millis(300)) && seen.is_empty(), format!("{took:?} {seen:?}"));

    let pid = run.server_pid();
    signal(pid, "-STOP");
    let (took, seen) = until(&mut run, Duration::from_secs(5), |run| shown(run) == Some(Dot::Catching));
    println!("server stopped to amber dot: {took:?}");
    run.check("polls failing show the amber dot", took.is_some(), format!("{took:?} {seen:?}"));
    let help = run.rt.state.sync_dot.as_ref().map(|(_, help)| help.clone()).unwrap_or_default();
    let [x, y, w, h] = run.rect("sync-dot:shown");
    run.check("it sits in the title bar row at the window's right edge and is small", y + h <= 34.0 && x + w > 730.0 && w <= 7.0, format!("{:?}", [x, y, w, h]));

    let (took, seen) = until(&mut run, Duration::from_secs(10), |run| shown(run) == Some(Dot::Unreachable));
    println!("amber to red: {took:?}");
    run.check("polls still failing after a few seconds show the red dot", took.is_some(), format!("{took:?} {seen:?}"));
    let red_help = run.rt.state.sync_dot.as_ref().map(|(_, help)| help.clone()).unwrap_or_default();
    run.check("the tooltip says what is happening", help.starts_with("Catching up with ") && red_help.starts_with("Can't reach "), format!("{help:?} {red_help:?}"));

    signal(pid, "-CONT");
    let (took, _) = until(&mut run, Duration::from_secs(5), |run| shown(run).is_none());
    println!("server back to no dot: {took:?}");
    run.check("the dot goes once the workspace answers again", took.is_some(), format!("{took:?}"));
    run.finish();
}
