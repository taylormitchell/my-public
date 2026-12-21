//! Central telemetry: samples sum to one summary per route and window, a slow request is its own event, and what is pending
//! reaches the store as a batch with the desktop source.

use ori_desktop::telemetry::{self, Aggregator, Outcome, Sample};
use std::io::{Read, Write};
use std::net::TcpListener;
use std::sync::OnceLock;
use std::time::{Duration, Instant};

/// The hub reads its endpoint once, when the first test touches it, so every test that does starts here: nothing in this file reaches the real store.
fn store() -> &'static TcpListener {
    static STORE: OnceLock<TcpListener> = OnceLock::new();
    STORE.get_or_init(|| {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        listener.set_nonblocking(true).unwrap();
        unsafe {
            std::env::set_var("ORI_DESKTOP_TELEMETRY_URL", format!("http://{}/api/telemetry/events", listener.local_addr().unwrap()));
            std::env::set_var("ORI_DESKTOP_TELEMETRY_QUEUE", std::env::temp_dir().join(format!("ori-telemetry-queue-{}", std::process::id())));
        }
        listener
    })
}

fn accept(listener: &TcpListener) -> std::net::TcpStream {
    let deadline = Instant::now() + Duration::from_secs(15);
    loop {
        match listener.accept() {
            Ok((stream, _)) => { stream.set_nonblocking(false).unwrap(); return stream; }
            Err(_) if Instant::now() < deadline => std::thread::sleep(Duration::from_millis(20)),
            Err(error) => panic!("nothing was sent to the store: {error}"),
        }
    }
}

fn sample(route: &str, ms: f64, outcome: Outcome) -> Sample {
    Sample { probe: false, host: "my-pc".into(), route: route.into(), ms, bytes_out: 10, bytes_in: 100, outcome }
}

#[test]
fn sums_a_window_per_route() {
    let (start, wall) = (Instant::now(), chrono::Utc::now());
    let mut agg = Aggregator::default();
    for ms in [10.0, 20.0, 30.0, 40.0, 2000.0] { agg.add(&sample("/list", ms, Outcome::Status(200)), start, wall); }
    agg.add(&sample("/list", 50.0, Outcome::Failed("transport:Dns".into())), start, wall);
    agg.add(&sample("/list", 60.0, Outcome::Status(500)), start, wall);
    agg.add(&sample("/move", 5.0, Outcome::Status(200)), start, wall);
    agg.add(&sample("/changes/poll", 5.0, Outcome::Status(200)), start, wall);
    assert!(agg.due(start + Duration::from_secs(30), false).is_empty(), "a window stays open for its minute");
    let mut closed = agg.due(start + Duration::from_secs(61), false);
    closed.sort_by(|a, b| a.route.cmp(&b.route));
    assert_eq!(closed.iter().map(|s| s.route.as_str()).collect::<Vec<_>>(), ["/list", "/move"]);
    let list = &closed[0];
    assert_eq!((list.count, list.errors, list.min_ms, list.p50_ms, list.p95_ms, list.max_ms), (7, 2, 10.0, 40.0, 2000.0, 2000.0));
    assert_eq!((list.bytes_out, list.bytes_in, list.error_kinds["500"], list.error_kinds["transport:Dns"]), (70, 700, 1, 1));
    let rest = agg.due(start + Duration::from_secs(601), false);
    assert_eq!((rest.len(), rest[0].route.as_str(), rest[0].window_secs), (1, "/changes/poll", 600), "the app's own polling closes after ten minutes");
}

#[test]
fn names_routes_without_ids_and_hosts_by_machine() {
    assert_eq!(telemetry::route_of("/fs/raw/areas/a%20b.png?link=1"), "/fs/raw");
    assert_eq!(telemetry::route_of("/todo/update?x=1"), "/todo/update");
    assert_eq!(telemetry::route_of("/link/mark-read"), "/link/mark-read");
    assert_eq!(telemetry::host_name("https://my-pc.tailc0f1bc.ts.net:8443/api"), "my-pc");
    assert_eq!(telemetry::host_name("https://ori.taylors.tech/api"), "my-server");
}

#[test]
fn sends_what_it_recorded_to_the_store() {
    let listener = store();
    let server = std::thread::spawn(move || {
        let mut stream = accept(listener);
        let mut request = Vec::new();
        let mut chunk = [0u8; 4096];
        let body = loop {
            let n = stream.read(&mut chunk).unwrap();
            request.extend_from_slice(&chunk[..n]);
            let text = String::from_utf8_lossy(&request).into_owned();
            if let Some((head, body)) = text.split_once("\r\n\r\n") {
                let length: usize = head.lines().find_map(|line| line.to_lowercase().strip_prefix("content-length: ").map(|n| n.trim().parse().unwrap())).unwrap();
                if body.len() >= length { break body.to_owned(); }
            }
        };
        stream.write_all(b"HTTP/1.1 200 OK\r\ncontent-type: application/json\r\ncontent-length: 2\r\n\r\n{}").unwrap();
        serde_json::from_str::<serde_json::Value>(&body).unwrap()
    });
    telemetry::trigger("item.open");
    let flight = telemetry::begin("my-pc", "/list");
    std::thread::sleep(Duration::from_millis(1100));
    flight.finish(20, 300, Outcome::Status(200));
    telemetry::flush();
    let batch = server.join().unwrap();
    assert_eq!((batch["source"]["app"].as_str(), batch["source"]["runtime"].as_str()), (Some("ori"), Some("desktop")));
    let events = batch["events"].as_array().unwrap();
    let slow = events.iter().find(|event| event["message"] == "request.slow").expect("request.slow");
    assert_eq!((slow["context"]["route"].as_str(), slow["context"]["action"].as_str(), slow["context"]["host"].as_str()), (Some("/list"), Some("item.open"), Some("my-pc")));
    assert!(slow["request"]["durationMs"].as_f64().unwrap() >= 1100.0);
    let summary = events.iter().find(|event| event["message"] == "request.summary").expect("request.summary");
    assert_eq!((summary["context"]["count"].as_i64(), summary["context"]["bytesIn"].as_i64(), summary["context"]["bytesOut"].as_i64()), (Some(1), Some(300), Some(20)));
}

#[test]
fn the_sheet_reads_what_the_feed_did() {
    store();
    telemetry::feed_open("/Users/me/my", "/Users/me/.local/bin/tide");
    telemetry::feed_step("poll");
    telemetry::feed_round(telemetry::Round { poll_ms: 40.0, catch_up_ms: Some(1500.0), cursor_before: 100, cursor_after: Some(104), paths: 6, walk: false, error: None });
    telemetry::feed_round(telemetry::Round { poll_ms: 30.0, catch_up_ms: None, cursor_before: 104, cursor_after: None, paths: 0, walk: false, error: Some("tide changes: no such file".into()) });
    let text = telemetry::inspect_text();
    for expected in ["State: error", "Change feed cursor: 104", "Workspace this Mac follows: /Users/me/my", "tide changes: no such file", "feed cursor 100 to 104, 6 paths"] {
        assert!(text.contains(expected), "{expected} is missing from:\n{text}");
    }
}
