//! Whether what a workspace's tabs show can be vouched for as current, which the dot at the window's top right says. A workspace
//! is in doubt from launch, when the window regains focus or the machine wakes, and while its change polls fail; it is out of
//! doubt once a poll that began after the doubt came back (and any reload that poll asked for has been applied). The dot shows
//! only after a grace period, so a quick confirmation shows nothing, and routine syncs while the window is focused and
//! connected never show it.

use crate::workspace::Choice;
use std::time::{Duration, Instant};

/// How long after the window regains focus a confirmation may take before the dot shows.
pub const FOCUS_GRACE: Duration = Duration::from_millis(300);
/// How long after a poll fails the dot waits before it shows.
pub const FAIL_GRACE: Duration = Duration::from_millis(300);
/// How long polls must keep failing before the workspace counts as unreachable.
pub const UNREACHABLE_AFTER: Duration = Duration::from_secs(4);

#[derive(Clone, Copy, Debug, PartialEq, Eq, PartialOrd, Ord)]
pub enum Dot { Catching, Unreachable }

#[derive(Clone, Copy, Debug)]
struct Doubt { since: Instant, shown_from: Instant }

#[derive(Debug)]
pub struct Freshness {
    doubt: Option<Doubt>,
    failing_since: Option<Instant>,
    /// Another client's change was seen while in doubt, and the tabs are reloading to show it.
    reload_pending: bool,
    /// A poll vouched for the workspace while that reload was pending.
    vouched: bool,
    kicked: bool,
}

impl Freshness {
    /// A workspace just opened: in doubt, and shown at once.
    pub fn new(now: Instant) -> Self {
        Freshness { doubt: Some(Doubt { since: now, shown_from: now }), failing_since: None, reload_pending: false, vouched: false, kicked: true }
    }

    /// Something happened that makes what is on screen unverified (focus, wake). Asks the poller to look at once.
    pub fn doubt(&mut self, now: Instant, grace: Duration) {
        let shown_from = self.doubt.map_or(now + grace, |doubt| doubt.shown_from.min(now + grace));
        self.doubt = Some(Doubt { since: now, shown_from });
        self.vouched = false;
        self.kicked = true;
    }

    /// A poll saw another client's change, which the tabs now reload to show.
    pub fn saw_change(&mut self) {
        if self.doubt.is_some() { self.reload_pending = true; }
    }

    /// A poll that began at `as_of` was answered, and what it found was current as of then. True when that ended the doubt, so
    /// the dot may need to go.
    pub fn confirmed(&mut self, as_of: Instant) -> bool {
        self.failing_since = None;
        let Some(doubt) = self.doubt else { return false };
        if as_of < doubt.since { return false; }
        if self.reload_pending { self.vouched = true; return false; }
        self.doubt = None;
        true
    }

    /// A poll failed at `now`: the workspace cannot be vouched for.
    pub fn failed(&mut self, now: Instant) {
        self.failing_since.get_or_insert(now);
        if self.doubt.is_none() { self.doubt = Some(Doubt { since: now, shown_from: now + FAIL_GRACE }); }
    }

    /// The tabs finished the reload a change asked for. True when that ended the doubt.
    pub fn reloaded(&mut self) -> bool {
        if !std::mem::take(&mut self.reload_pending) || !std::mem::take(&mut self.vouched) { return false; }
        self.doubt = None;
        true
    }

    pub fn reloading(&self) -> bool { self.reload_pending }

    /// Whether the poller should ask now rather than at its usual pace: a doubt asked for it, or it is waiting to confirm one.
    pub fn take_kick(&mut self) -> bool { std::mem::take(&mut self.kicked) }

    pub fn has_kick(&self) -> bool { self.kicked }

    pub fn in_doubt(&self) -> bool { self.doubt.is_some() }

    pub fn failing(&self) -> bool { self.failing_since.is_some() }

    pub fn shown(&self, now: Instant) -> Option<Dot> {
        let doubt = self.doubt?;
        if now < doubt.shown_from { return None; }
        Some(if self.failing_since.is_some_and(|since| now.duration_since(since) >= UNREACHABLE_AFTER) { Dot::Unreachable } else { Dot::Catching })
    }

    /// How long until `shown` changes by itself, for the window to wake then.
    pub fn next_change(&self, now: Instant) -> Option<Duration> {
        let doubt = self.doubt?;
        if now < doubt.shown_from { return Some(doubt.shown_from - now); }
        let since = self.failing_since?;
        UNREACHABLE_AFTER.checked_sub(now.duration_since(since)).filter(|left| !left.is_zero())
    }
}

/// What the dot's tooltip says about `choice`'s workspace.
pub fn help(dot: Dot, choice: &Choice) -> String {
    match (dot, choice) {
        (Dot::Catching, Choice::Local { .. }) => "Catching up with Tide's feed…".to_owned(),
        (Dot::Catching, choice) => format!("Catching up with {}…", choice.name()),
        (Dot::Unreachable, choice) => format!("Can't reach {}", choice.name()),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn ms(n: u64) -> Duration { Duration::from_millis(n) }

    #[test]
    fn shows_at_launch_and_hides_when_a_poll_confirms() {
        let t = Instant::now();
        let mut f = Freshness::new(t);
        assert_eq!(f.shown(t), Some(Dot::Catching));
        assert!(f.confirmed(t + ms(10)));
        assert_eq!(f.shown(t + ms(10)), None);
    }

    #[test]
    fn a_poll_that_began_before_the_doubt_does_not_confirm_it() {
        let t = Instant::now();
        let mut f = Freshness::new(t);
        f.confirmed(t);
        f.doubt(t + ms(100), FOCUS_GRACE);
        assert!(!f.confirmed(t + ms(50)));
        assert!(f.in_doubt());
        assert!(f.confirmed(t + ms(120)));
        assert!(!f.in_doubt());
    }

    #[test]
    fn focus_shows_nothing_when_confirmed_within_the_grace() {
        let t = Instant::now();
        let mut f = Freshness::new(t);
        f.confirmed(t);
        f.doubt(t + ms(1000), FOCUS_GRACE);
        assert_eq!(f.shown(t + ms(1100)), None);
        assert_eq!(f.next_change(t + ms(1100)), Some(ms(200)));
        f.confirmed(t + ms(1150));
        assert_eq!(f.shown(t + ms(1400)), None);
    }

    #[test]
    fn focus_shows_the_dot_when_confirming_takes_longer_than_the_grace() {
        let t = Instant::now();
        let mut f = Freshness::new(t);
        f.confirmed(t);
        f.doubt(t + ms(1000), FOCUS_GRACE);
        assert_eq!(f.shown(t + ms(1300)), Some(Dot::Catching));
    }

    #[test]
    fn a_wake_shows_at_once_even_while_a_focus_grace_runs() {
        let t = Instant::now();
        let mut f = Freshness::new(t);
        f.confirmed(t);
        f.doubt(t + ms(1000), FOCUS_GRACE);
        f.doubt(t + ms(1010), Duration::ZERO);
        assert_eq!(f.shown(t + ms(1010)), Some(Dot::Catching));
    }

    #[test]
    fn routine_changes_while_focused_never_show() {
        let t = Instant::now();
        let mut f = Freshness::new(t);
        f.confirmed(t);
        f.saw_change();
        f.confirmed(t + ms(500));
        assert!(!f.reloading());
        assert_eq!(f.shown(t + ms(500)), None);
        assert!(!f.reloaded());
    }

    #[test]
    fn a_confirming_poll_that_saw_changes_waits_for_the_reload() {
        let t = Instant::now();
        let mut f = Freshness::new(t);
        f.saw_change();
        assert!(!f.confirmed(t + ms(10)));
        assert_eq!(f.shown(t + ms(400)), Some(Dot::Catching));
        assert!(!f.confirmed(t + ms(500)));
        assert_eq!(f.shown(t + ms(600)), Some(Dot::Catching));
        assert!(f.reloaded());
        assert_eq!(f.shown(t + ms(700)), None);
    }

    #[test]
    fn a_reload_without_a_vouching_poll_leaves_the_doubt() {
        let t = Instant::now();
        let mut f = Freshness::new(t);
        f.saw_change();
        assert!(!f.reloaded());
        assert!(f.in_doubt());
        assert!(f.confirmed(t + ms(10)));
    }

    #[test]
    fn failing_polls_show_amber_then_red() {
        let t = Instant::now();
        let mut f = Freshness::new(t);
        f.confirmed(t);
        f.failed(t + ms(1000));
        assert_eq!(f.shown(t + ms(1100)), None);
        assert_eq!(f.shown(t + ms(1400)), Some(Dot::Catching));
        f.failed(t + ms(3000));
        assert_eq!(f.shown(t + ms(4900)), Some(Dot::Catching));
        assert_eq!(f.shown(t + ms(5000)), Some(Dot::Unreachable));
        assert_eq!(f.next_change(t + ms(4000)), Some(ms(1000)));
    }

    #[test]
    fn a_poll_answering_after_failures_clears_the_red_dot() {
        let t = Instant::now();
        let mut f = Freshness::new(t);
        f.confirmed(t);
        f.failed(t + ms(1000));
        f.failed(t + ms(6000));
        assert_eq!(f.shown(t + ms(6000)), Some(Dot::Unreachable));
        assert!(f.confirmed(t + ms(6100)));
        assert_eq!(f.shown(t + ms(6100)), None);
        assert!(!f.failing());
    }

    #[test]
    fn a_doubt_asks_the_poller_to_look_at_once() {
        let t = Instant::now();
        let mut f = Freshness::new(t);
        assert!(f.take_kick());
        assert!(!f.take_kick());
        f.doubt(t, FOCUS_GRACE);
        assert!(f.take_kick());
    }
}
