//! A folder on this machine has no OpenCode, so its items name a session without describing it; its todos still show the
//! assigned agent's state, from the `/live` answer of another server (`ORI_DESKTOP_LIVE`, my-pc's by default).

mod harness;

use harness::Run;
use std::io::{Read, Write};

const AGENT: &str = "drawer/commands/fix-the-build";

/// Serves the one `/live` answer an OpenCode server gives for a busy session, on a free port.
fn serve_live() -> String {
    let listener = std::net::TcpListener::bind(("127.0.0.1", 0)).unwrap();
    let url = format!("http://127.0.0.1:{}/api", listener.local_addr().unwrap().port());
    let body = serde_json::json!({ "items": [{ "path": AGENT, "assignee": { "uri": "opencode://session/ses_scratch", "details": { "state": "working", "stateLabel": "Running bun test", "title": "Fix the build", "provider": "opencode", "uri": "opencode://session/ses_scratch" } } }] }).to_string();
    std::thread::spawn(move || {
        for stream in listener.incoming().flatten() {
            let mut stream = stream;
            let mut request = [0u8; 8192];
            let _ = stream.read(&mut request);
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
    run.rt.update(|s, _| s.settle_blocking());
    run.settle();
    let agent = run.rt.state.tab().lines.iter().find(|line| line.row.path == AGENT).and_then(|line| line.row.todo().cloned());
    run.check("a local todo's glyph shows its remote agent working", agent.as_ref().and_then(|todo| todo.agent.as_deref()) == Some("working"), format!("{agent:?}"));
    run.finish();
}
