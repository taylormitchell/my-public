//! Prints the rows a page builds, without a window: `cargo run --release --bin rows -- <API URL or folder> <page path> [expanded path ...]`.
use ori_desktop::page::{Spec, load, row_key_for};
use ori_desktop::service::Worker;
use ori_desktop::workspace::Choice;
use std::time::Instant;

fn main() {
    let args: Vec<String> = std::env::args().collect();
    let start = Instant::now();
    let choice = Choice::parse(&args[1]).expect("a URL or folder");
    let client = choice.connect().unwrap();
    let opened = start.elapsed();
    let spec = Spec { path: args[2].clone(), today: chrono::Local::now().format("%Y-%m-%d").to_string(), layout: "document".into(), expanded: args[3..].iter().map(|path| (row_key_for(path), path.clone())).collect(), ..Spec::default() };
    let mut worker = Worker::new(client.clone(), std::sync::Arc::new(choice.live(&client)), Default::default());
    for round in ["first", "again"] {
        let start = Instant::now();
        let built = load(&mut worker, &spec).unwrap();
        eprintln!("{round} build: {} rows, {} fields, {:.1} ms (opened in {:.1} ms)", built.rows.len(), built.fields.len(), start.elapsed().as_secs_f64() * 1000.0, opened.as_secs_f64() * 1000.0);
        if round == "first" {
            for row in built.fields.iter().chain(&built.rows) { println!("{}{:?} {:?}", "  ".repeat(row.depth), row.text, std::mem::discriminant(&row.kind)); }
        }
    }
}
