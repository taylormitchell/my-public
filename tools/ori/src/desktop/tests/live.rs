//! A folder on this machine has no OpenCode, so its items name a session without describing it; its todos still show the
//! assigned agent's state, from the `/live` answer of another server (`ORI_DESKTOP_LIVE`, my-pc's by default).

mod harness;

use harness::Run;
use ori_desktop::page::Todo;
use std::io::{Read, Write};

const AGENT: &str = "drawer/commands/fix-the-build";
const BLOCKED: &str = "drawer/commands/print-the-letter";

/// Serves the one `/live` answer an OpenCode server gives for a busy session, on a free port.
fn serve_live() -> String {
    let listener = std::net::TcpListener::bind(("127.0.0.1", 0)).unwrap();
    let url = format!("http://127.0.0.1:{}/api", listener.local_addr().unwrap().port());
    let assignee = serde_json::json!({ "uri": "opencode://session/ses_scratch", "details": { "state": "working", "stateLabel": "Running bun test", "title": "Fix the build", "provider": "opencode", "uri": "opencode://session/ses_scratch" } });
    let body = serde_json::json!({ "items": [{ "path": AGENT, "assignee": assignee }, { "path": BLOCKED, "assignee": assignee }] }).to_string();
    std::thread::spawn(move || {
        for stream in listener.incoming().flatten() {
            let mut stream = stream;
            let mut request = Vec::new();
            let mut chunk = [0u8; 4096];
            while let Ok(read) = stream.read(&mut chunk) {
                request.extend_from_slice(&chunk[..read]);
                let text = String::from_utf8_lossy(&request);
                let Some((head, body)) = text.split_once("\r\n\r\n") else { continue };
                let length = head.lines().find_map(|line| line.to_ascii_lowercase().strip_prefix("content-length:").and_then(|length| length.trim().parse::<usize>().ok())).unwrap_or(0);
                if read == 0 || body.len() >= length { break; }
            }
            let _ = write!(stream, "HTTP/1.1 200 OK\r\ncontent-type: application/json\r\ncontent-length: {}\r\nconnection: close\r\n\r\n{body}", body.len());
        }
    });
    url
}

#[test]
fn local_workspace_shows_a_remote_sessions_state() {
    unsafe { std::env::set_var("ORI_DESKTOP_LIVE", serve_live()); }
    let mut run = Run::start_with(4809, true);
    run.rt.update(|s, _| s.tab_mut().open("drawer/commands"));
    run.settle();
    let working = |run: &Run| run.rt.state.tab().lines.iter().find(|line| line.row.path == AGENT).and_then(|line| line.row.todo()).is_some_and(|todo| todo.agent.as_deref() == Some("working"));
    for _ in 0..150 {
        run.rt.update(|s, _| s.settle_blocking());
        run.settle();
        if working(&run) { break; }
        std::thread::sleep(std::time::Duration::from_millis(100));
    }
    let agent = run.rt.state.tab().lines.iter().find(|line| line.row.path == AGENT).and_then(|line| line.row.todo().cloned());
    run.check("a local todo's glyph shows its remote agent working", agent.as_ref().and_then(|todo| todo.agent.as_deref()) == Some("working"), format!("{agent:?}"));
    let glyph = |path: &str| {
        let tab = run.rt.state.tab();
        let line = tab.lines.iter().find(|line| line.row.path == path).unwrap();
        let glyph = tab.node_of(line).and_then(|node| node.children.iter().find(|part| part.component == Some(ori_view::Component::Glyph))).unwrap();
        (glyph.variants["state"].clone(), Todo::drawn(glyph))
    };
    let (blocked, working) = (glyph(BLOCKED), glyph(AGENT));
    let (state, drawn) = blocked;
    run.check("a blocked todo's glyph shows blocked while its agent works, and the window draws what the tree's glyph says", state == "blocked" && drawn.display == "blocked" && drawn.agent.is_none() && drawn.title == "Blocked", format!("{state} {drawn:?}"));
    let (state, drawn) = working;
    run.check("an unblocked todo's glyph draws its agent working", state == "agent-working" && drawn.display == "ready" && drawn.agent.as_deref() == Some("working"), format!("{state} {drawn:?}"));
    run.finish();
}
