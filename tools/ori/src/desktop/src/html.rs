//! HTML files run as web pages (FIL-05, ORI-124). Rune draws no HTML, so a tab running one gets a native `WKWebView` (through
//! `wry`) laid over the space its page leaves for it. The page loads at `ori://<workspace>/api/fs/raw/<path>`, the web's raw
//! URL on a scheme of the app's own, so the files beside it and its `/api/...` requests resolve as they do on the web; the
//! scheme's handler answers them through the tab's workspace client (`OriClient::serve`), the local engine or the server.
//!
//! The view says each frame which pages are on screen and where (`Plan`), and `sync` moves, shows, hides, reloads and drops
//! the web views to match; a tab whose page is not on screen keeps its web view hidden, so it comes back as it was. Clicks and
//! window keys inside a web view come back to the window through `take_events`.

use crate::client::{OriClient, Served, percent_encode};
use crate::panes::TabId;
use std::cell::RefCell;
use std::collections::HashMap;
use std::sync::Arc;

const SCHEME: &str = "ori";

pub fn is_html(path: &str) -> bool {
    let path = path.to_lowercase();
    path.ends_with(".html") || path.ends_with(".htm")
}

/// The page's address: under `/api/fs/raw/` as on the web, on a host named for the workspace, so pages of different
/// workspaces keep their storage apart.
pub fn url(place: &str, path: &str) -> String {
    let label: String = place.to_lowercase().chars().map(|c| if c.is_ascii_alphanumeric() { c } else { ' ' }).collect();
    let mut host = label.split_whitespace().collect::<Vec<_>>().join("-");
    host.truncate(63);
    format!("{SCHEME}://{}/api/fs/raw/{}", host.trim_end_matches('-'), path.split('/').map(percent_encode).collect::<Vec<_>>().join("/"))
}

/// A page on screen this frame: its tab, what it loads, which version of the file it runs, and where it goes in the window.
#[derive(Clone, Debug, PartialEq)]
pub struct Shown { pub tab: TabId, pub url: String, pub version: String, pub rect: [f32; 4] }

/// What the last frame asked of the web views: the pages on screen, and the tabs whose page runs hidden (behind another tab,
/// or under the quick switcher or a tab drag).
#[derive(Default, Debug)]
pub struct Plan { pub shown: Vec<Shown>, pub hidden: Vec<TabId> }

/// What happened inside a web view that the window acts on.
#[derive(Debug, PartialEq)]
pub enum Event {
    /// A click in the tab's page, which makes its pane the active one.
    Pressed(TabId),
    /// The page asked for a new window on a workspace file, which opens in a new tab.
    Open(TabId, String),
}

thread_local! {
    static WINDOW: RefCell<Option<rune::WindowHandle>> = const { RefCell::new(None) };
    static PAGES: RefCell<HashMap<TabId, Page>> = RefCell::new(HashMap::new());
    static EVENTS: RefCell<Vec<Event>> = const { RefCell::new(Vec::new()) };
    static WAKER: RefCell<Option<rune::Waker>> = const { RefCell::new(None) };
}

fn push(event: Event) {
    EVENTS.with_borrow_mut(|events| events.push(event));
    WAKER.with_borrow(|waker| if let Some(waker) = waker { waker() });
}

struct Page { view: wry::WebView, url: String, version: String, rect: Option<[f32; 4]> }

/// The native window, each time it is created: pages are built in it from the next `sync`.
pub fn attach(window: &rune::WindowHandle) {
    PAGES.with_borrow_mut(HashMap::clear);
    WINDOW.set(Some(window.clone()));
    native::watch_input();
}

pub fn take_events() -> Vec<Event> { EVENTS.with_borrow_mut(std::mem::take) }

/// Brings the web views to `plan`: builds a page when its tab first shows it, reloads it when its file's version changed,
/// moves it with its pane, hides it while its tab is not on screen, and drops it when its tab no longer runs it. Without a
/// native window (a headless run) there is nothing to do.
pub fn sync(plan: &Plan, client: impl Fn(TabId) -> Option<Arc<dyn OriClient>>, waker: Option<rune::Waker>) {
    WAKER.set(waker);
    WINDOW.with_borrow(|window| {
        let Some(window) = window else { return };
        PAGES.with_borrow_mut(|pages| {
            pages.retain(|tab, page| plan.hidden.contains(tab) || plan.shown.iter().any(|shown| shown.tab == *tab && shown.url == page.url));
            for (tab, page) in pages.iter_mut() {
                if plan.hidden.contains(tab) && page.rect.take().is_some() { let _ = page.view.set_visible(false); }
            }
            for shown in &plan.shown {
                if !pages.contains_key(&shown.tab) {
                    let Some(client) = client(shown.tab) else { continue };
                    match build(window, shown, client) {
                        Ok(view) => { pages.insert(shown.tab, Page { view, url: shown.url.clone(), version: shown.version.clone(), rect: Some(shown.rect) }); }
                        Err(error) => eprintln!("ori-desktop: web view for {}: {error}", shown.url),
                    }
                    continue;
                }
                let page = pages.get_mut(&shown.tab).unwrap();
                if page.version != shown.version {
                    page.version = shown.version.clone();
                    let _ = page.view.reload();
                }
                if page.rect != Some(shown.rect) {
                    let _ = page.view.set_bounds(bounds(shown.rect));
                    if page.rect.is_none() { let _ = page.view.set_visible(true); }
                    page.rect = Some(shown.rect);
                }
            }
        });
    });
}

fn bounds([x, y, w, h]: [f32; 4]) -> wry::Rect {
    wry::Rect { position: wry::dpi::LogicalPosition::new(x as f64, y as f64).into(), size: wry::dpi::LogicalSize::new(w as f64, h as f64).into() }
}

/// A web view over `shown.rect` running its page. It has no bridge into the app: what it reaches is its workspace's API through
/// the scheme, as on the web. A new window on a workspace file opens it in a new tab, and any other in the browser.
fn build(window: &rune::WindowHandle, shown: &Shown, client: Arc<dyn OriClient>) -> Result<wry::WebView, String> {
    let tab = shown.tab;
    let prefix = shown.url.split("/api/fs/raw/").next().unwrap_or_default().to_owned() + "/api/fs/raw/";
    let builder = wry::WebViewBuilder::new()
        .with_url(&shown.url)
        .with_bounds(bounds(shown.rect))
        .with_background_color((255, 255, 255, 255))
        .with_devtools(true)
        .with_accept_first_mouse(true)
        .with_asynchronous_custom_protocol(SCHEME.into(), move |_, request, responder| {
            let client = client.clone();
            std::thread::spawn(move || {
                let path = request.uri().path_and_query().map_or("/", |path| path.as_str()).to_owned();
                let content_type = request.headers().get("content-type").and_then(|value| value.to_str().ok()).unwrap_or_default().to_owned();
                let served = match path.strip_prefix("/api") {
                    Some(route) if route.starts_with('/') => client.serve(request.method().as_str(), route, &content_type, request.body()),
                    _ => Served::text(404, format!("Not in Ori's API: {path}")),
                };
                let range = request.headers().get("range").and_then(|value| value.to_str().ok()).and_then(|value| byte_range(value, served.body.len()));
                let response = http::Response::builder().header("Content-Type", served.media_type).header("Cache-Control", "no-cache").header("Accept-Ranges", "bytes");
                // WebKit plays audio and video only from a server that answers byte ranges.
                let response = match range {
                    Some((start, end)) if served.status == 200 => response.status(206).header("Content-Range", format!("bytes {start}-{end}/{}", served.body.len())).body(served.body[start..=end].to_vec()),
                    _ => response.status(served.status).body(served.body),
                };
                if let Ok(response) = response { responder.respond(response); }
            });
        })
        .with_new_window_req_handler(move |url, _| {
            match url.strip_prefix(&prefix) {
                Some(path) => push(Event::Open(tab, crate::client::percent_decode(path.split(['?', '#']).next().unwrap_or_default()))),
                None if url.starts_with("https:") || url.starts_with("http:") || url.starts_with("mailto:") => { let _ = std::process::Command::new("open").arg(&url).spawn(); }
                None => {}
            }
            wry::NewWindowResponse::Deny
        });
    window.with_raw_handle(|handle| builder.build_as_child(&handle).map_err(|error| error.to_string()))?
}

/// The bytes a `Range: bytes=a-b` header asks of a body `len` long, inclusive; none for a range it cannot satisfy.
fn byte_range(header: &str, len: usize) -> Option<(usize, usize)> {
    let (start, end) = header.strip_prefix("bytes=")?.split(',').next()?.split_once('-')?;
    let (start, end) = match (start.trim(), end.trim()) {
        ("", suffix) => (len.checked_sub(suffix.parse::<usize>().ok()?.min(len))?, len.checked_sub(1)?),
        (start, "") => (start.parse().ok()?, len.checked_sub(1)?),
        (start, end) => (start.parse().ok()?, end.parse::<usize>().ok()?.min(len.checked_sub(1)?)),
    };
    (start <= end && end < len).then_some((start, end))
}

/// Which tab's page holds `view`, a view in the window (the first responder, or what a click hit).
#[cfg(target_os = "macos")]
fn tab_holding(view: &objc2_app_kit::NSView) -> Option<TabId> {
    use wry::WebViewExtMacOS;
    PAGES.with_borrow(|pages| pages.iter().find(|(_, page)| page.rect.is_some() && view.isDescendantOf(&page.view.webview())).map(|(tab, _)| *tab))
}

#[cfg(target_os = "macos")]
mod native {
    use super::*;
    use objc2_app_kit::{NSEvent, NSEventMask, NSEventModifierFlags, NSEventType, NSView};
    use std::ptr::NonNull;

    /// The keys that, with Cmd, are the window's (`app::window_keys`, Edit, and Back and Forward); the page keeps every other.
    const WINDOW_KEYS: &str = "tw[]{}123456789\\|pkfe";

    /// Watches the app's mouse-downs and key-downs before AppKit hands them on: a click in a page makes its tab active, and a
    /// window key typed in a page goes to the window instead, so Cmd-W, the tab keys and Cmd-P work as they do anywhere else.
    /// Installed once.
    pub fn watch_input() {
        thread_local! { static WATCHING: std::cell::Cell<bool> = const { std::cell::Cell::new(false) }; }
        if WATCHING.replace(true) { return; }
        let handler = block2::RcBlock::new(|event: NonNull<NSEvent>| -> *mut NSEvent {
            let raw = event.as_ptr();
            let event = unsafe { event.as_ref() };
            let Some(window) = event.window(objc2::MainThreadMarker::new().unwrap()) else { return raw };
            if event.r#type() == NSEventType::KeyDown {
                let window_key = event.charactersIgnoringModifiers().is_some_and(|key| { let key = key.to_string(); !key.is_empty() && key.chars().all(|c| WINDOW_KEYS.contains(c.to_ascii_lowercase())) });
                if !event.modifierFlags().contains(NSEventModifierFlags::Command) || !window_key { return raw; }
                let Some(responder) = window.firstResponder() else { return raw };
                let Ok(view) = responder.downcast::<NSView>() else { return raw };
                if tab_holding(&view).is_none() { return raw; }
                use wry::WebViewExtMacOS;
                let parent = PAGES.with_borrow(|pages| pages.values().next().and_then(|page| unsafe { page.view.webview().superview() }));
                if let Some(parent) = parent { window.makeFirstResponder(Some(&parent)); }
            } else if let Some(hit) = window.contentView().and_then(|content| content.hitTest(event.locationInWindow())) && let Some(tab) = tab_holding(&hit) {
                push(Event::Pressed(tab));
            }
            raw
        });
        let monitor = unsafe { NSEvent::addLocalMonitorForEventsMatchingMask_handler(NSEventMask::LeftMouseDown | NSEventMask::KeyDown, &handler) };
        std::mem::forget(monitor);
    }
}

#[cfg(not(target_os = "macos"))]
mod native {
    pub fn watch_input() {}
}

#[cfg(test)]
mod tests {
    use super::byte_range;

    #[test]
    fn byte_ranges() {
        assert_eq!(byte_range("bytes=0-1", 10), Some((0, 1)));
        assert_eq!(byte_range("bytes=4-", 10), Some((4, 9)));
        assert_eq!(byte_range("bytes=-3", 10), Some((7, 9)));
        assert_eq!(byte_range("bytes=2-99", 10), Some((2, 9)));
        assert_eq!(byte_range("bytes=12-", 10), None);
        assert_eq!(byte_range("items=0-1", 10), None);
    }
}
