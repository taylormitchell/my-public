//! Prints the engine's answers as JSON, for the differential check and for timing.
//!
//! `ori-dump <root> get <path>`, `list <path> [hidden]`, `complete <path> <true|false> <asOf> [timeZone]`,
//! `page <path> [expanded row keys]`, and `walk <paths-file>`, which prints one JSON line per path with its `get` and `list`
//! results and the microseconds each took. `ori-dump <root> date` reads `[input, asOf]` JSON lines from stdin and prints the typed date each reads as.

use ori_data::Engine;
use serde_json::{json, Value};
use std::time::Instant;

fn timed<T>(run: impl FnOnce() -> ori_data::Result<T>) -> (Result<T, String>, u128) {
    let start = Instant::now();
    let result = run().map_err(|error| error.to_string());
    (result, start.elapsed().as_micros())
}

fn main() {
    let args: Vec<String> = std::env::args().collect();
    if args.get(2).is_some_and(|command| command == "date") {
        for line in std::io::stdin().lines().map_while(Result::ok) {
            let case: Vec<String> = serde_json::from_str(&line).expect("[input, asOf]");
            println!("{}", json!(ori_data::normalize_schedule_date(&case[0], &case[1])));
        }
        return;
    }
    let engine = Engine::open(&args[1]).expect("open");
    let value = |result: Result<Value, String>| result.unwrap_or_else(|error| json!({ "error": error }));
    match args[2].as_str() {
        "get" => println!("{}", value(engine.get(&args[3]).map(|item| json!(item)).map_err(|e| e.to_string()))),
        "list" => println!("{}", value(engine.list(&args[3], args.get(4).is_some_and(|flag| flag == "hidden")).map(|listing| json!(listing)).map_err(|e| e.to_string()))),
        "complete" => println!("{}", value(engine.complete(&args[3], args[4] == "true", args.get(5).map(String::as_str), args.get(6).map(String::as_str)).map(|done| json!(done)).map_err(|e| e.to_string()))),
        "mutate" => println!("{}", Value::Object(mutate(&engine, &mut ori_data::History::new(), false, &args[3]))),
        "serve" => {
            let walking = args.get(3).is_some_and(|flag| flag == "walk");
            let mut history = ori_data::History::new();
            for line in std::io::stdin().lines() {
                let line = line.expect("stdin");
                let start = Instant::now();
                let mut answer = mutate(&engine, &mut history, walking, &line);
                answer.insert("us".into(), json!(start.elapsed().as_micros() as u64));
                answer.insert("depth".into(), json!(history.list().undo.len()));
                println!("{}", Value::Object(answer));
            }
        }
        "walk" => {
            let paths = std::fs::read_to_string(&args[3]).expect("paths file");
            for path in paths.lines() {
                let (item, get_us) = timed(|| engine.get(path));
                let (listing, list_us) = timed(|| engine.list(path, true));
                let shown = engine.list(path, false).map(|l| json!(l)).map_err(|e| e.to_string());
                println!(
                    "{}",
                    json!({
                        "path": path,
                        "get": value(item.map(|i| json!(i))),
                        "list": value(listing.map(|l| json!(l))),
                        "listShown": value(shown),
                        "getUs": get_us,
                        "listUs": list_us,
                    })
                );
            }
        }
        "index" => {
            let (status, us) = timed(|| match args[3].as_str() {
                "status" => engine.index_status(),
                "rebuild" => engine.index_rebuild(),
                "refresh" => engine.index_refresh(&args[4..]),
                other => panic!("unknown index command {other}"),
            });
            println!("{}", json!({ "status": value(status.map(|s| json!(s))), "us": us }));
        }
        "batch" => {
            let requests = std::fs::read_to_string(&args[3]).expect("requests file");
            let mut host: Option<ori_host::Host> = None;
            for line in requests.lines() {
                let request: Value = serde_json::from_str(line).expect("request json");
                let text = |key: &str| request.get(key).and_then(Value::as_str).map(str::to_string);
                let (result, us) = timed(|| match request["op"].as_str().unwrap_or_default() {
                    "list" => engine
                        .list_with(&text("path").unwrap_or_default(), &ori_data::ListOptions { include_hidden: request["includeHidden"] == true, as_of: text("asOf"), time_zone: text("timeZone"), entry_paths: None, visibility: None })
                        .map(|listing| json!(listing)),
                    "evaluate" => engine
                        .evaluate(&text("expression").unwrap_or_default(), &ori_data::QueryOptions { as_of: text("asOf"), time_zone: text("timeZone"), query_path: text("queryPath") })
                        .map(|items| json!({ "items": items })),
                    "search" => engine.search(&text("text").unwrap_or_default(), request["limit"].as_u64().unwrap_or(50) as usize).map(|items| json!({ "items": items })),
                    "route" => {
                        let host = host.get_or_insert_with(|| ori_host::Host::open(&args[1]).expect("host"));
                        match host.route(request["path"].as_str().unwrap_or_default(), &request["body"], None) {
                            Some(Ok(reply)) => Ok(reply.body),
                            Some(Err(failure)) => Err(ori_data::Error::Invalid(failure.error.to_string())),
                            None => Err(ori_data::Error::Invalid("not served".into())),
                        }
                    }
                    other => panic!("unknown op {other}"),
                });
                println!("{}", json!({ "us": us, "result": value(result) }));
            }
        }
        other => panic!("unknown command {other}"),
    }
}

/// One JSON line: a mutation, or `{"op": "undo" | "redo" | "history"}`, answered with the outcome as JSON.
fn mutate(engine: &Engine, history: &mut ori_data::History, walking: bool, mutation: &str) -> serde_json::Map<String, Value> {
    let applied = serde_json::from_str::<Value>(mutation).map_err(|e| e.to_string()).and_then(|value| match value.get("op").and_then(Value::as_str) {
        Some("undo") => engine.undo(history).map(|result| json!({ "result": result })).map_err(|e| e.to_string()),
        Some("redo") => engine.redo(history).map(|result| json!({ "result": result })).map_err(|e| e.to_string()),
        Some("history") => Ok(json!({ "history": history.list() })),
        Some("index-rebuild") => engine.index_rebuild().map(|status| json!(status)).map_err(|e| e.to_string()),
        Some("document-read") => serde_json::from_value::<ori_data::mutations::DocumentView>(value.clone())
            .map_err(|e| e.to_string())
            .and_then(|view| engine.document_read(value["path"].as_str().unwrap_or(""), &view).map_err(|e| e.to_string()))
            .map(|document| json!(document)),
        Some("rewrites") => rewrites(engine, value["path"].as_str().unwrap_or(""), value["newPath"].as_str().unwrap_or("")).map_err(|e| e.to_string()),
        _ => {
            let mutation = serde_json::from_value(value).map_err(|e| e.to_string())?;
            let outcome = if walking { engine.apply_in(history, mutation, &ori_data::mutations::WalkReferences(engine)) } else { engine.apply_in(history, mutation, &ori_data::IndexReferences(engine)) };
            outcome.map(|outcome| json!(outcome)).map_err(|e| e.to_string())
        }
    });
    match applied {
        Ok(outcome) => match json!(outcome) {
            Value::Object(map) => map,
            _ => Default::default(),
        },
        Err(error) => [("error".to_string(), json!(error))].into_iter().collect(),
    }
}

/// The rewrites a move of `path` to `new_path` would make, planned once from the index lookup and once from a walk of the workspace.
fn rewrites(engine: &Engine, path: &str, new_path: &str) -> ori_data::Result<Value> {
    use ori_data::mutations::{PathMapping, WalkReferences};
    let mapping = || vec![PathMapping { old_path: path.into(), new_path: new_path.into() }];
    let plan = |lookup: &dyn ori_data::mutations::ReferenceLookup| -> ori_data::Result<std::collections::BTreeMap<String, String>> {
        Ok(engine.prepare_move(lookup, mapping())?.sources.into_iter().map(|source| (format!("{} -> {}", source.old_path, source.new_path), source.content)).collect())
    };
    let (index, walk) = (plan(&ori_data::IndexReferences(engine))?, plan(&WalkReferences(engine))?);
    let only = |a: &std::collections::BTreeMap<String, String>, b: &std::collections::BTreeMap<String, String>| a.iter().filter(|(key, content)| b.get(*key) != Some(content)).map(|(key, _)| key.clone()).collect::<Vec<_>>();
    Ok(json!({ "index": index.len(), "walk": walk.len(), "onlyIndex": only(&index, &walk), "onlyWalk": only(&walk, &index) }))
}
