//! Drives the real window headless through an HTML file against a scratch Ori service (FIL-05): the page runs in place of the
//! title, Edit shows its source and Preview runs it again, the page's requests reach the workspace (its file, the files beside
//! it, Ori's API), a change elsewhere reloads it, and its web view follows tab switches, splits and the quick switcher. A
//! headless run has no native window, so this checks what the view asks of the web views (`State::html`), and the requests
//! the web view's scheme passes on; `ran.txt` in the scratch page shows a real web view ran it in the app.

mod harness;

use harness::{CMD, Run};
use ori_desktop::client::{Http, OriClient};
use rune::{Key, Mods};

const DEMO: &str = "drawer/html-demo/index.html";

#[test]
fn html_pages() {
    for local in [false, true] {
        println!("{}", if local { "\nRust engine in process" } else { "Ori server" });
        walk(Run::start_with(4793, local), local);
    }
}

fn shown(run: &Run) -> Vec<(u64, String, [f32; 4])> {
    run.rt.state.html.borrow().shown.iter().map(|shown| (shown.tab, shown.url.clone(), shown.rect)).collect()
}

fn hidden(run: &Run) -> Vec<u64> { run.rt.state.html.borrow().hidden.clone() }

fn walk(mut run: Run, local: bool) {
    run.rt.update(|s, _| s.tab_mut().open(DEMO));
    run.settle();
    let first = run.rt.state.active_id().unwrap();
    let pane = run.rect(&format!("pane:{}", run.rt.state.root.panes()[0].id));
    let page = shown(&run);
    let inside = page.first().is_some_and(|(_, _, [x, y, w, h])| *x >= pane[0] && *y > pane[1] + 40.0 && x + w <= pane[0] + pane[2] + 0.5 && y + h <= pane[1] + pane[3] + 0.5 && *w > 300.0);
    run.check("an HTML file runs as a page over the pane's body, below the toolbar", page.len() == 1 && page[0].0 == first && page[0].1.ends_with("/api/fs/raw/drawer/html-demo/index.html") && inside, format!("{page:?} in {pane:?}"));
    run.check("the running page takes the place of the title", run.rt.find("title").is_none() && run.rt.find("file-mode").is_some(), String::new());

    let client = run.rt.state.tab().conn.client.clone();
    let html = client.serve("GET", "/fs/raw/drawer/html-demo/index.html", "", b"");
    let script = client.serve("GET", "/fs/raw/drawer/html-demo/app.js", "", b"");
    let listing = client.serve("POST", "/list", "application/json", br#"{"path":"drawer/html-demo"}"#);
    let outside = client.serve("GET", "/fs/raw/drawer/../../etc/hosts", "", b"");
    let listed = serde_json::from_slice::<serde_json::Value>(&listing.body).ok().and_then(|listing| listing["entries"].as_array().map(|entries| entries.len())).unwrap_or(0);
    run.check("the page's file, the files beside it and Ori's API answer through the workspace client",
        html.status == 200 && html.media_type.starts_with("text/html") && String::from_utf8_lossy(&html.body).contains("Static heading")
            && script.status == 200 && script.media_type.starts_with("text/javascript") && listing.status == 200 && listed >= 4 && outside.status != 200,
        format!("{} {} / {} {} / {} {listed} entries / {}", html.status, html.media_type, script.status, script.media_type, listing.status, outside.status));

    run.tap("file-mode");
    run.check("Edit shows the source in the editor and takes the page down", !run.rt.state.tab().runs_html() && shown(&run).is_empty() && hidden(&run).is_empty() && run.rt.find("content").is_some(), format!("{:?}", shown(&run)));
    run.tap("file-mode");
    run.check("Preview runs the file again", run.rt.state.tab().runs_html() && shown(&run).len() == 1, format!("{:?}", shown(&run)));

    if !local {
        let version = run.rt.state.html.borrow().shown[0].version.clone();
        let other = Http::new(format!("http://127.0.0.1:{}/api", run.port));
        let source = std::fs::read_to_string(format!("/tmp/ori-rune-spike-{}/my/{DEMO}", run.port)).unwrap();
        other.call("/fs/write", serde_json::json!({ "path": DEMO, "content": source.replace("Static heading", "Changed heading") })).unwrap();
        let start = std::time::Instant::now();
        while start.elapsed().as_secs_f64() < 5.0 && run.rt.state.html.borrow().shown.first().is_none_or(|shown| shown.version == version) { run.settle(); }
        let now = run.rt.state.html.borrow().shown.first().map(|shown| shown.version.clone());
        run.check("a change made elsewhere gives the page a new version, which reloads it", now.as_ref().is_some_and(|now| *now != version && !now.is_empty()), format!("{version} -> {now:?}"));
    }

    run.press("Cmd-T", Key::Command('t'), CMD);
    run.rt.update(|s, _| s.palette = None);
    run.settle();
    run.check("another tab in the pane hides the page and keeps it", shown(&run).is_empty() && hidden(&run) == [first], format!("{:?} hidden {:?}", shown(&run), hidden(&run)));
    run.press("Cmd-1", Key::Command('1'), CMD);
    run.check("coming back shows it again", shown(&run).len() == 1 && hidden(&run).is_empty(), format!("{:?}", shown(&run)));

    run.press("Cmd-\\ (split)", Key::Command('\\'), CMD);
    let pages = shown(&run);
    let apart = pages.len() == 2 && (pages[0].2[0] + pages[0].2[2] <= pages[1].2[0] + 0.5 || pages[1].2[0] + pages[1].2[2] <= pages[0].2[0] + 0.5);
    run.check("a split runs the page in both panes, side by side", apart, format!("{pages:?}"));

    run.press("Cmd-P", Key::Command('p'), CMD);
    run.check("the quick switcher hides the pages it would sit under", run.rt.state.palette.is_some() && shown(&run).is_empty() && hidden(&run).len() == 2, format!("{:?} hidden {:?}", shown(&run), hidden(&run)));
    run.press("Escape", Key::Escape, Mods::default());
    run.check("closing it shows them again", shown(&run).len() == 2, format!("{:?}", shown(&run)));

    run.press("Cmd-W", Key::Command('w'), CMD);
    run.check("closing a tab drops its page", shown(&run).len() == 1 && hidden(&run).is_empty(), format!("{:?} hidden {:?}", shown(&run), hidden(&run)));

    // A video file shows in the web view too (FIL-11), and its bytes come in ranges, which WebKit's player asks for.
    let video = "drawer/html-demo/clip.mp4";
    std::fs::write(format!("/tmp/ori-rune-spike-{}/my/{video}", run.port), vec![7u8; 1000]).unwrap();
    run.rt.update(|s, _| s.tab_mut().open(video));
    run.settle();
    let page = shown(&run);
    run.check("a video file shows in the web view in place of the title", page.len() == 1 && page[0].1.ends_with("/api/fs/raw/drawer/html-demo/clip.mp4") && run.rt.find("title").is_none(), format!("{page:?}"));
    let raw = client.serve("GET", &format!("/fs/raw/{video}"), "", b"");
    run.check("its raw bytes are served as video", raw.status == 200 && raw.media_type == "video/mp4" && raw.body.len() == 1000, format!("{} {}", raw.status, raw.media_type));
    run.finish();
}
