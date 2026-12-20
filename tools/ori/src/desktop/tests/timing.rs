//! The interaction log: samples for one action become one summary line in `interactions.log`, and a frame over a second after
//! its input writes `stalls.log`.

use ori_desktop::timing;
use std::time::{Duration, Instant};

#[test]
fn writes_a_summary_and_a_stall() {
    let dir = std::env::temp_dir().join(format!("ori-timing-{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&dir);
    let start = Instant::now();
    for (i, ms) in [10u64, 20, 300, 1500].into_iter().enumerate() {
        let input = start + Duration::from_millis(i as u64);
        timing::label("item.open");
        timing::record(dir.clone(), "remote", "my-pc", input, input + Duration::from_millis(ms));
    }
    timing::flush();
    let read = |file: &str| (0..100).find_map(|_| { std::thread::sleep(Duration::from_millis(50)); std::fs::read_to_string(dir.join(file)).ok().filter(|text| text.ends_with('\n')) });
    let line: serde_json::Value = serde_json::from_str(read("interactions.log").expect("interactions.log").trim()).unwrap();
    assert_eq!((line["client"].as_str(), line["workspace"].as_str(), line["action"].as_str()), (Some("desktop"), Some("remote"), Some("item.open")));
    assert_eq!((line["count"].as_i64(), line["overBudget"].as_i64(), line["p50Ms"].as_f64(), line["maxMs"].as_f64()), (Some(4), Some(2), Some(300.0), Some(1500.0)));
    assert!(line["at"].as_str().unwrap().ends_with('Z') && line["host"].is_string());
    let stalls = read("stalls.log").expect("stalls.log");
    assert!(stalls.contains("desktop frame drawn 1500ms after item.open (remote workspace)"), "{stalls}");
    let _ = std::fs::remove_dir_all(&dir);
}
