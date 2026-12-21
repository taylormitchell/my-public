//! `ori://` links, which the OS hands the app (macOS: the get-URL Apple event, also the one that launches it). The hosts are iOS's
//! (`src/ios/app/Sources/Ori/OriRoot.swift`, `open`): `open/<path>` opens a folder or file with the folders above it kept for Back,
//! `show/<path>` opens it over Today, and `new/<page>` opens the page over Today with a new draft. `share` and `sync-token` are the
//! phone's and are ignored here.
use crate::app::State;
use crate::tab::Status;
use crate::workspace::Choice;

const TODAY: &str = "views/today";

#[derive(Debug, PartialEq)]
pub enum Link {
    Open(String),
    Show(String),
    New(String),
}

/// What an `ori://<host>/<path>` link asks for: its path decoded and cleaned of empty and `.` parts; none for another host or a `..`.
pub fn parse(url: &str) -> Option<Link> {
    let (scheme, rest) = url.trim().split_once("://")?;
    if !scheme.eq_ignore_ascii_case("ori") { return None; }
    let rest = rest.split(['?', '#']).next()?;
    let (host, path) = rest.split_once('/').unwrap_or((rest, ""));
    let parts: Vec<String> = decode(path).split('/').filter(|part| !part.is_empty() && *part != ".").map(str::to_owned).collect();
    if parts.iter().any(|part| part == "..") { return None; }
    let path = parts.join("/");
    match host {
        "open" => Some(Link::Open(path)),
        "show" => Some(Link::Show(path)),
        "new" => Some(Link::New(path)),
        _ => None,
    }
}

fn decode(text: &str) -> String {
    let bytes = text.as_bytes();
    let (mut out, mut i) = (Vec::with_capacity(bytes.len()), 0);
    while i < bytes.len() {
        let hex = bytes.get(i + 1..i + 3).and_then(|pair| std::str::from_utf8(pair).ok()).and_then(|pair| u8::from_str_radix(pair, 16).ok());
        match (bytes[i], hex) {
            (b'%', Some(byte)) => { out.push(byte); i += 3; }
            (byte, _) => { out.push(byte); i += 1; }
        }
    }
    String::from_utf8_lossy(&out).into_owned()
}

/// The folders above `path`, the workspace root first: the pages Back climbs through.
fn parents(path: &str) -> Vec<String> {
    let mut trail = vec![String::new()];
    let mut at = String::new();
    for part in path.split('/').filter(|part| !part.is_empty()).collect::<Vec<_>>().split_last().map_or(&[][..], |(_, parents)| parents) {
        if !at.is_empty() { at.push('/'); }
        at.push_str(part);
        trail.push(at.clone());
    }
    trail
}

impl State {
    /// Opens a link in the active tab. A path the workspace does not have (when it is a folder on this Mac, which can say) opens
    /// its nearest folder that exists, and a toast names the path.
    pub fn open_link(&mut self, url: &str) {
        let Some(link) = parse(url) else { return };
        let Some(id) = self.active_id() else { return };
        let (mut path, over_today, draft) = match link {
            Link::Open(path) => (path, false, false),
            Link::Show(path) => (path, true, false),
            Link::New(page) => (page, true, true),
        };
        let mut missing = None;
        if let Some(Choice::Local { root, .. }) = self.tabs.get(&id).map(|tab| &tab.conn.choice) {
            while !path.is_empty() && !root.join(&path).exists() {
                missing.get_or_insert_with(|| path.clone());
                path = path.rsplit_once('/').map_or(String::new(), |(parent, _)| parent.to_owned());
            }
        }
        if over_today && path.is_empty() { path = TODAY.to_owned(); }
        let trail = if over_today { vec![TODAY.to_owned()] } else { parents(&path) };
        let trail: Vec<String> = trail.into_iter().filter(|page| *page != path).collect();
        self.act(id, |tab| {
            let here = tab.pending.is_none() && tab.spec.path == path && tab.spec.zoom.is_empty() && !tab.loading;
            tab.open_trail(trail, &path);
            if draft && missing.is_none() {
                if here { tab.new_item(); } else { tab.draft_on_load = true; }
            }
            if let Some(missing) = missing { tab.status = Status::error(format!("{missing} is not in this workspace")); }
        });
    }
}

impl State {
    /// Opens a link handed in from outside in a new tab after the active one, even when that tab already shows the page.
    pub fn open_link_in_new_tab(&mut self, url: &str) {
        if parse(url).is_none() { return }
        if let Some(id) = self.active_id() { self.open_from(id, "", crate::tab::Open::NewTab); }
        self.open_link(url);
    }
}

/// Rune's `on_open_url` hook: opens the link in a new tab and brings the app forward.
pub fn on_open_url(s: &mut State, url: &str, _: &mut rune::Tx) {
    s.open_link_in_new_tab(url);
    #[cfg(target_os = "macos")]
    if let Some(mtm) = objc2::MainThreadMarker::new() {
        #[allow(deprecated)]
        objc2_app_kit::NSApplication::sharedApplication(mtm).activateIgnoringOtherApps(true);
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_the_hosts() {
        assert_eq!(parse("ori://open/areas/home/note.md"), Some(Link::Open("areas/home/note.md".into())));
        assert_eq!(parse("ori://open/my%20notes/a%2Bb.md?x=1#y"), Some(Link::Open("my notes/a+b.md".into())));
        assert_eq!(parse("ori://show/views/today"), Some(Link::Show("views/today".into())));
        assert_eq!(parse("ori://new/views/today"), Some(Link::New("views/today".into())));
        assert_eq!(parse("ori://open"), Some(Link::Open(String::new())));
        assert_eq!(parse("ori://open/../etc"), None);
        assert_eq!(parse("ori://sync-token?key=1"), None);
        assert_eq!(parse("https://open/a"), None);
    }

    #[test]
    fn climbs_through_the_folders() {
        assert_eq!(parents("a/b/c.md"), vec!["", "a", "a/b"]);
        assert_eq!(parents("drawer"), vec![""]);
        assert!(parents("").len() == 1);
    }
}
