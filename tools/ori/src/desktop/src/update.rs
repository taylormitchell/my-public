//! Picking up new builds: `build-app.sh` swaps a rebuilt bundle in under the running app, the app sees that the executable on
//! disk is no longer the one it started from, and relaunches itself when it is idle, so the layout `app.rs` keeps in `Prefs`
//! comes back as a flicker. When it stays busy for a minute it offers "Ori updated – restart" instead.

use std::path::PathBuf;
use std::time::{Duration, Instant};

/// How often the executable on disk is looked at.
pub const EVERY: Duration = Duration::from_secs(2);
/// A new build must look the same this long before it counts as complete.
const SETTLE: Duration = Duration::from_secs(2);
/// No keyboard or pointer input for this long counts as idle.
const IDLE: Duration = Duration::from_secs(5);
/// Busy for this long after a new build is complete, and the app offers a restart.
const OFFER_AFTER: Duration = Duration::from_secs(60);
/// The new instance has this long to say it is ready before the app stays as it is.
const READY_WITHIN: Duration = Duration::from_secs(20);

/// An executable's identity: its modification time and size, which `build-app.sh` carries over from cargo's output, so a
/// build that changed nothing is not a new build.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Build(pub String);

impl Build {
    fn of(exe: &std::path::Path) -> Option<Build> {
        let meta = std::fs::metadata(exe).ok()?;
        let secs = meta.modified().ok()?.duration_since(std::time::UNIX_EPOCH).ok()?.as_secs();
        Some(Build(format!("{secs}-{}", meta.len())))
    }
}

/// What the app is doing that a relaunch would interrupt.
#[derive(Clone, Copy, Debug, Default)]
pub struct Activity {
    /// Time since the last keyboard or pointer input; `None` when the app is not the one in front.
    pub input_idle: Option<Duration>,
    /// A sheet, the palette, a drag or the like is open.
    pub open: bool,
    /// A field has focus or a write is in flight: text that might not be saved.
    pub unsaved: bool,
}

#[derive(Debug, PartialEq, Eq)]
pub enum Step { Wait, Offer, Relaunch }

pub struct Updater {
    exe: PathBuf,
    bundle: PathBuf,
    running: Build,
    seen: Option<(Build, Instant)>,
    offered: bool,
    forced: bool,
    relaunching: Option<(PathBuf, Instant)>,
    stuck: bool,
    next_check: Instant,
}

impl Updater {
    /// Watches the bundle this process runs from; none when it runs from a bare binary (tests, snapshots, `cargo run`).
    pub fn watching() -> Option<Updater> {
        if std::env::var_os("ORI_DESKTOP_NO_UPDATE").is_some() { return None; }
        let exe = std::env::current_exe().ok()?;
        let bundle = exe.ancestors().find(|path| path.extension().is_some_and(|ext| ext == "app"))?.to_owned();
        let running = Build::of(&exe)?;
        log(&format!("started build {}", running.0));
        Some(Updater::new(exe, bundle, running))
    }

    fn new(exe: PathBuf, bundle: PathBuf, running: Build) -> Updater {
        Updater { exe, bundle, running, seen: None, offered: false, forced: false, relaunching: None, stuck: false, next_check: Instant::now() }
    }

    /// The toast "Ori updated – restart" shows while this is true.
    pub fn offered(&self) -> bool { self.offered && !self.forced }

    /// The toast's button: relaunch as soon as nothing is unsaved.
    pub fn force(&mut self) { self.forced = true; }

    pub fn relaunching(&self) -> bool { self.relaunching.is_some() }

    pub fn due(&self, now: Instant) -> bool { !self.stuck && now >= self.next_check }

    pub fn stuck(&self) -> bool { self.stuck }

    pub fn until_check(&self, now: Instant) -> Duration { self.next_check.saturating_duration_since(now) }

    pub fn checked(&mut self, now: Instant) { self.next_check = now + EVERY; }

    pub fn disk(&self) -> Option<Build> { Build::of(&self.exe) }

    /// What to do now, given the build on disk and what the app is doing.
    pub fn step(&mut self, now: Instant, disk: Option<Build>, activity: Activity) -> Step {
        let Some(disk) = disk.filter(|disk| *disk != self.running) else { self.seen = None; self.offered = false; self.forced = false; return Step::Wait };
        let since = match &self.seen {
            Some((seen, since)) if *seen == disk => *since,
            _ => { self.seen = Some((disk, now)); self.offered = false; return Step::Wait }
        };
        if now.duration_since(since) < SETTLE || activity.unsaved { return Step::Wait; }
        let idle = activity.input_idle.is_none_or(|idle| idle >= IDLE) && !activity.open;
        if self.forced || idle { return Step::Relaunch; }
        if !self.offered && now.duration_since(since) >= SETTLE + OFFER_AFTER { self.offered = true; return Step::Offer; }
        Step::Wait
    }

    /// Opens the new bundle beside this process; the caller quits once `ready` says it is up.
    pub fn launch(&mut self, now: Instant) {
        let dir = std::env::temp_dir().join(format!("ori-desktop-ready-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        let _ = std::fs::create_dir_all(&dir);
        let started = std::process::Command::new("open").arg("-n").arg("--env").arg(format!("RUNE_READY_DIR={}", dir.display())).arg(&self.bundle).status();
        let disk = self.disk().map_or_else(|| "?".to_owned(), |build| build.0);
        log(&format!("relaunching from build {} into {disk}: open {}", self.running.0, if started.is_ok_and(|status| status.success()) { "ok" } else { "failed" }));
        self.relaunching = Some((dir, now));
    }

    /// True once the new instance wrote its ready receipt; gives up (and stops watching) after 20 seconds.
    pub fn ready(&mut self, now: Instant) -> bool {
        let Some((dir, since)) = &self.relaunching else { return false };
        if std::fs::read_dir(dir).is_ok_and(|mut entries| entries.next().is_some()) {
            log("new build is ready, quitting");
            let _ = std::fs::remove_dir_all(dir);
            return true;
        }
        if now.duration_since(*since) >= READY_WITHIN {
            log("new build did not become ready in 20 s, staying");
            let _ = std::fs::remove_dir_all(dir);
            self.relaunching = None;
            self.stuck = true;
        }
        false
    }
}

/// Appends a line to `~/Library/Logs/ori-desktop-update.log`.
pub fn log(line: &str) {
    use std::io::Write;
    let Some(home) = std::env::var_os("HOME") else { return };
    let dir = PathBuf::from(home).join("Library/Logs");
    let _ = std::fs::create_dir_all(&dir);
    let stamp = chrono::Local::now().format("%Y-%m-%d %H:%M:%S");
    if let Ok(mut file) = std::fs::OpenOptions::new().create(true).append(true).open(dir.join("ori-desktop-update.log")) {
        let _ = writeln!(file, "{stamp} pid {} {line}", std::process::id());
    }
}

/// Seconds since the last keyboard or pointer input anywhere on this Mac, or `None` when this app is not the one in front
/// (a relaunch then happens behind the app that is).
#[cfg(target_os = "macos")]
pub fn input_idle() -> Option<Duration> {
    #[link(name = "CoreGraphics", kind = "framework")]
    unsafe extern "C" {
        fn CGEventSourceSecondsSinceLastEventType(state: i32, event: u32) -> f64;
    }
    let active = objc2::MainThreadMarker::new().is_some_and(|mtm| objc2_app_kit::NSApplication::sharedApplication(mtm).isActive());
    if !active { return None; }
    // SAFETY: a plain query of the combined session state (0) for any input event (all bits set).
    let seconds = unsafe { CGEventSourceSecondsSinceLastEventType(0, u32::MAX) };
    Some(Duration::from_secs_f64(seconds.max(0.0)))
}

#[cfg(not(target_os = "macos"))]
pub fn input_idle() -> Option<Duration> { None }

#[cfg(test)]
mod tests {
    use super::*;

    fn updater() -> Updater { Updater::new(PathBuf::from("/x/Ori.app/Contents/MacOS/ori-desktop"), PathBuf::from("/x/Ori.app"), Build("1-1".into())) }
    fn build(id: &str) -> Option<Build> { Some(Build(id.into())) }
    fn idle() -> Activity { Activity { input_idle: Some(Duration::from_secs(9)), ..Activity::default() } }
    fn typing() -> Activity { Activity { input_idle: Some(Duration::from_secs(1)), ..Activity::default() } }

    #[test]
    fn the_same_build_waits_forever() {
        let (mut u, t) = (updater(), Instant::now());
        assert_eq!(u.step(t, build("1-1"), idle()), Step::Wait);
        assert_eq!(u.step(t + Duration::from_secs(600), build("1-1"), idle()), Step::Wait);
        assert_eq!(u.step(t + Duration::from_secs(601), None, idle()), Step::Wait);
    }

    #[test]
    fn a_new_build_must_hold_still_before_it_counts() {
        let (mut u, t) = (updater(), Instant::now());
        assert_eq!(u.step(t, build("2-1"), idle()), Step::Wait);
        assert_eq!(u.step(t + Duration::from_secs(1), build("2-1"), idle()), Step::Wait);
        assert_eq!(u.step(t + Duration::from_secs(3), build("3-1"), idle()), Step::Wait, "it changed again, so the wait starts over");
        assert_eq!(u.step(t + Duration::from_secs(4), build("3-1"), idle()), Step::Wait);
        assert_eq!(u.step(t + Duration::from_secs(5), build("3-1"), idle()), Step::Relaunch);
    }

    #[test]
    fn it_relaunches_only_when_idle() {
        let (mut u, t) = (updater(), Instant::now());
        u.step(t, build("2-1"), idle());
        let later = t + Duration::from_secs(3);
        assert_eq!(u.step(later, build("2-1"), typing()), Step::Wait);
        assert_eq!(u.step(later, build("2-1"), Activity { open: true, ..idle() }), Step::Wait);
        assert_eq!(u.step(later, build("2-1"), Activity { unsaved: true, ..idle() }), Step::Wait);
        assert_eq!(u.step(later, build("2-1"), idle()), Step::Relaunch);
        assert_eq!(u.step(later, build("2-1"), Activity { input_idle: None, ..Activity::default() }), Step::Relaunch, "behind another app");
    }

    #[test]
    fn a_busy_app_offers_a_restart_once_and_the_button_relaunches() {
        let (mut u, t) = (updater(), Instant::now());
        u.step(t, build("2-1"), typing());
        assert_eq!(u.step(t + Duration::from_secs(30), build("2-1"), typing()), Step::Wait);
        assert!(!u.offered());
        assert_eq!(u.step(t + Duration::from_secs(63), build("2-1"), typing()), Step::Offer);
        assert!(u.offered());
        assert_eq!(u.step(t + Duration::from_secs(70), build("2-1"), typing()), Step::Wait);
        u.force();
        assert!(!u.offered());
        assert_eq!(u.step(t + Duration::from_secs(71), build("2-1"), Activity { unsaved: true, ..typing() }), Step::Wait, "never with unsaved text");
        assert_eq!(u.step(t + Duration::from_secs(72), build("2-1"), Activity { open: true, ..typing() }), Step::Relaunch);
    }

    #[test]
    fn a_build_that_goes_back_to_the_running_one_cancels() {
        let (mut u, t) = (updater(), Instant::now());
        u.step(t, build("2-1"), idle());
        assert_eq!(u.step(t + Duration::from_secs(1), build("1-1"), idle()), Step::Wait);
        assert_eq!(u.step(t + Duration::from_secs(10), build("1-1"), idle()), Step::Wait);
    }
}
