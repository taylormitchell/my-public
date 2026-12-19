use ori_store::{load, Client, Page, Result, Store, Written};
use serde_json::{json, Value};
use std::cell::RefCell;

fn folder(path: &str) -> Value {
    json!({ "path": path, "name": path.rsplit('/').next(), "entryKind": "directory", "type": "folder", "title": null, "frontmatter": {}, "hasChildren": true })
}

fn todo(path: &str) -> Value {
    json!({ "path": path, "name": path.rsplit('/').next(), "entryKind": "directory", "type": "todo", "title": path, "frontmatter": { "status": "ready" }, "hasChildren": false })
}

fn query(path: &str) -> Value {
    json!({ "path": path, "name": path, "entryKind": "directory", "type": "query", "title": path, "frontmatter": { "query": "type:todo" }, "hasChildren": true })
}

/// A workspace of `a` (todos `a/one`, `a/two`), `a/one` (empty) and the query `today`, whose results are `results`,
/// answering as the routes do, counting calls.
struct Fake {
    order: RefCell<Vec<&'static str>>,
    results: RefCell<Vec<&'static str>>,
    calls: RefCell<Vec<String>>,
}

impl Fake {
    fn new() -> Fake {
        Fake { order: RefCell::new(vec!["a/one", "a/two"]), results: RefCell::new(vec!["todos/one", "todos/two"]), calls: RefCell::default() }
    }
}

impl Client for Fake {
    fn call(&self, route: &str, body: Value) -> Result<Value> {
        let path = body["path"].as_str().unwrap_or_default().to_owned();
        let named: Option<Vec<String>> = body["entryPaths"].as_array().map(|paths| paths.iter().filter_map(|path| Some(path.as_str()?.to_owned())).collect());
        self.calls.borrow_mut().push(format!("{route} {path}{}", if named.is_some() { " (entries)" } else { "" }));
        let order: Vec<&str> = self.order.borrow().iter().copied().filter(|entry| named.as_ref().is_none_or(|named| named.iter().any(|path| path == entry))).collect();
        Ok(match route {
            "/get" if path == "a" => folder("a"),
            "/get" if path == "today" => query("today"),
            "/get" => todo(&path),
            "/query/get" => json!({ "query": query(&path), "children": [], "items": self.results.borrow().iter().map(|path| todo(path)).collect::<Vec<_>>(), "hiddenPaths": [], "filteredPaths": [] }),
            "/list" if path == "a" => json!({ "directory": folder("a"), "entries": order.iter().map(|path| todo(path)).collect::<Vec<_>>(), "hiddenPaths": [], "filteredPaths": [] }),
            "/list" => json!({ "directory": todo(&path), "entries": [], "hiddenPaths": [], "filteredPaths": [] }),
            "/view-state" => json!({ "collapsedMetadata": [] }),
            _ => return Err(format!("{route} is not served")),
        })
    }
}

fn options(page: &Page) -> Value {
    json!({ "mode": "page", "path": page.path, "today": "2026-11-29", "layout": "document", "expandedRows": page.expanded.keys().collect::<Vec<_>>() })
}

fn entry_paths(store: &mut Store, page: &Page) -> Vec<String> {
    let built = store.build(page, options(page)).unwrap();
    built.rows.iter().filter(|row| row["kind"] == "item").filter_map(|row| row["item"]["path"].as_str().map(str::to_owned)).collect()
}

#[test]
fn reads_only_what_it_does_not_hold() {
    let (client, mut store) = (Fake::new(), Store::new());
    let mut page = Page { path: "a".into(), ..Page::default() };
    assert_eq!(load(&mut store, &client, &page), 3);
    assert_eq!(entry_paths(&mut store, &page), ["a/one", "a/two"]);
    let plain = store.build(&page, options(&page)).unwrap();
    let mut asked = options(&page);
    asked["screen"] = json!({ "client": { "input": "pointer" } });
    let screened = store.build(&page, asked).unwrap();
    assert_eq!((plain.screen.is_none(), screened.rows == plain.rows, screened.options == plain.options), (true, true, true));
    assert_eq!(screened.screen.as_ref().map(|screen| screen.children.len()), Some(3), "the page's identity line, its closed drawer and its contents");
    let mut asked = options(&page);
    asked["screen"] = json!({ "client": { "input": "touch" } });
    let text = store.rows(&page, asked).unwrap();
    let answer: serde_json::Value = serde_json::from_str(&text).unwrap();
    assert_eq!((answer["rows"] == json!(plain.rows), answer["screen"]["component"].as_str()), (true, Some("page")), "rows carry the tree when asked, as `build` does");

    page.expanded.insert("directory:a:entry:a/one".into(), "a/one".into());
    assert_eq!(load(&mut store, &client, &page), 2, "the expanded row's item and listing");
    page.expanded.clear();
    assert_eq!(load(&mut store, &client, &page), 0, "a disclosure change reads nothing held");

    store.changed();
    client.calls.borrow_mut().clear();
    load(&mut store, &client, &page);
    assert_eq!(*client.calls.borrow(), ["/view-state ", "/list a"], "a known folder's listing brings its item along");
}

#[test]
fn a_reload_during_a_write_keeps_the_predicted_order() {
    let (client, mut store) = (Fake::new(), Store::new());
    let page = Page { path: "a".into(), ..Page::default() };
    load(&mut store, &client, &page);

    store.changed();
    let early = store.reads(&page);
    let write = store.begin_write();
    store.predict(write, &json!({ "kind": "reorder", "hostKind": "listing", "hostPath": "a", "paths": ["a/two"], "relativeTo": "a/one", "position": "above" })).unwrap();
    assert_eq!(entry_paths(&mut store, &page), ["a/two", "a/one"]);

    for read in early {
        let answer = client.call(read.route, read.body.clone());
        store.receive(read, answer);
    }
    assert_eq!(load(&mut store, &client, &page), 0, "nothing the write guards is read while it is open");
    assert_eq!(entry_paths(&mut store, &page), ["a/two", "a/one"], "the read that started before the write was dropped");

    *client.order.borrow_mut() = vec!["a/two", "a/one"];
    store.finish(write, true);
    load(&mut store, &client, &page);
    assert_eq!(entry_paths(&mut store, &page), ["a/two", "a/one"]);
}

#[test]
fn a_failed_write_takes_its_prediction_back() {
    let (client, mut store) = (Fake::new(), Store::new());
    let page = Page { path: "a".into(), ..Page::default() };
    load(&mut store, &client, &page);
    let write = store.begin_write();
    store.predict(write, &json!({ "kind": "reorder", "hostKind": "listing", "hostPath": "a", "paths": ["a/two"], "relativeTo": "a/one", "position": "above" })).unwrap();
    store.finish(write, false);
    assert_eq!(entry_paths(&mut store, &page), ["a/one", "a/two"]);
}

#[test]
fn a_write_that_says_what_it_wrote_reads_only_those_entries() {
    let (client, mut store) = (Fake::new(), Store::new());
    let page = Page { path: "a".into(), ..Page::default() };
    load(&mut store, &client, &page);

    let write = store.begin_write();
    *client.order.borrow_mut() = vec!["a/one", "a/two", "a/three"];
    store.finish_written(write, true, Some(Written::from_json(&json!({ "paths": ["a/three"], "placement": { "parentPath": "a", "relativeTo": "a/one", "position": "below" } }))));
    client.calls.borrow_mut().clear();
    load(&mut store, &client, &page);
    assert_eq!(*client.calls.borrow(), ["/list a (entries)"], "the view state and the folder's item are untouched");
    assert_eq!(entry_paths(&mut store, &page), ["a/one", "a/three", "a/two"], "the created entry goes where its write placed it");

    *client.order.borrow_mut() = vec!["a/one", "a/three"];
    store.wrote(Some(Written::from_json(&json!({ "paths": ["a/two"] }))));
    load(&mut store, &client, &page);
    assert_eq!(entry_paths(&mut store, &page), ["a/one", "a/three"], "an entry the answer lacks is gone");

    *client.order.borrow_mut() = vec!["a/four", "a/one", "a/three"];
    store.wrote(Some(Written::from_json(&json!({ "paths": ["a/four"] }))));
    client.calls.borrow_mut().clear();
    load(&mut store, &client, &page);
    assert_eq!(*client.calls.borrow(), ["/list a (entries)", "/list a"], "a new entry without a placement reads the listing whole");
    assert_eq!(entry_paths(&mut store, &page), ["a/four", "a/one", "a/three"]);

    store.changed();
    client.calls.borrow_mut().clear();
    load(&mut store, &client, &page);
    assert_eq!(*client.calls.borrow(), ["/view-state ", "/list a"], "another client's change reads everything whole");
}

/// What a client shows after one step of an interaction: the row keys of a build, with its drafts placed by `ori-view`.
struct Frame {
    step: &'static str,
    keys: Vec<String>,
}

/// Builds `page` and places `drafts` (submitted ones first, then the open one) among its rows, as every client draws them.
fn frame(store: &mut Store, page: &Page, drafts: &[Value], step: &'static str) -> Frame {
    let rows = store.build(page, options(page)).unwrap().rows;
    let request = json!({ "event": "place", "lines": rows, "drafts": drafts, "pagePath": page.path, "grouped": false });
    let order: Vec<Value> = serde_json::from_str(&ori_view::draft(&request.to_string()).unwrap()).unwrap();
    let keys = order.iter().map(|slot| match slot {
        Value::String(id) => id.clone(),
        index => rows[index.as_u64().unwrap() as usize]["key"].as_str().unwrap().to_owned(),
    });
    Frame { step, keys: keys.collect() }
}

fn log(frames: &[Frame]) -> String {
    frames.iter().map(|frame| format!("{}: {}\n", frame.step, frame.keys.join(", "))).collect()
}

/// The no-flicker invariant over the frames between an action and its settled state: a row never appears, vanishes and
/// comes back, and a stand-in row (an open draft, a pending one) is never shown with the row it stands for, nor leaves
/// before that row arrives. `stand_ins` pairs each stand-in's key with the key of what it becomes.
fn assert_no_flicker(frames: &[Frame], stand_ins: &[(&str, &str)]) {
    let shown = |index: usize, key: &str| frames[index].keys.iter().any(|shown| shown == key);
    let keys: std::collections::BTreeSet<&String> = frames.iter().flat_map(|frame| &frame.keys).collect();
    for key in keys {
        let at: Vec<usize> = (0..frames.len()).filter(|index| shown(*index, key)).collect();
        if let Some(gap) = at.windows(2).find(|pair| pair[1] != pair[0] + 1) {
            panic!("{key} vanished at \"{}\" and came back at \"{}\"\n{}", frames[gap[0] + 1].step, frames[gap[1]].step, log(frames));
        }
    }
    for (stand_in, real) in stand_ins {
        for index in 0..frames.len() {
            if shown(index, stand_in) && shown(index, real) {
                panic!("{stand_in} and the row it stands for, {real}, are both shown at \"{}\"\n{}", frames[index].step, log(frames));
            }
            let arrives = (index..frames.len()).any(|later| shown(later, real));
            if index > 0 && shown(index - 1, stand_in) && !shown(index, stand_in) && !shown(index, real) && arrives {
                panic!("{stand_in} left at \"{}\" before {real} arrived\n{}", frames[index].step, log(frames));
            }
        }
    }
}

/// A todo typed on a query page (Today) lands in the Todos destination and is listed as one of the query's results
/// (QRY-14). Its create answers while a read of the query is in flight, which brings the new result before the client's
/// own reload is done: the pending row gives way in that same build.
#[test]
fn creating_from_a_query_page_swaps_the_pending_row_for_its_entry() {
    let (client, mut store) = (Fake::new(), Store::new());
    let page = Page { path: "today".into(), ..Page::default() };
    load(&mut store, &client, &page);
    let top = json!({ "directoryPath": "today", "position": "top" });
    let draft = |id: &str, anchor: &Value| json!({ "id": id, "anchor": anchor, "depth": 0 });
    let mut frames = vec![frame(&mut store, &page, &[], "loaded")];
    frames.push(frame(&mut store, &page, &[draft("draft-1", &top)], "draft opened"));

    let mut pending = draft("pending-1", &top);
    let next = draft("draft-2", &json!({ "directoryPath": "today", "pending": "pending-1", "position": "below" }));
    frames.push(frame(&mut store, &page, &[pending.clone(), next.clone()], "submitted"));

    let write = store.begin_write();
    store.changed();
    let early = store.reads(&page);
    *client.results.borrow_mut() = vec!["todos/three", "todos/one", "todos/two"];
    pending["created"] = json!("todos/three");
    store.finish_written(write, true, Some(Written::from_json(&json!({ "paths": ["todos/three"], "placement": { "parentPath": "today", "position": "top" } }))));
    frames.push(frame(&mut store, &page, &[pending.clone(), next.clone()], "create answered"));

    for read in early {
        let answer = client.call(read.route, read.body.clone());
        store.receive(read, answer);
    }
    frames.push(frame(&mut store, &page, &[pending.clone(), next.clone()], "earlier read answered"));
    load(&mut store, &client, &page);
    frames.push(frame(&mut store, &page, &[pending, next], "reloaded"));
    let settled = draft("draft-2", &json!({ "directoryPath": "today", "relativeTo": "todos/three", "position": "below" }));
    frames.push(frame(&mut store, &page, &[settled], "settled"));

    assert_no_flicker(&frames, &[("draft-1", "pending-1"), ("pending-1", "query:today:item:todos/three")]);
    assert_eq!(
        log(&frames),
        "\
loaded: query:today:item:todos/one, query:today:item:todos/two
draft opened: draft-1, query:today:item:todos/one, query:today:item:todos/two
submitted: pending-1, draft-2, query:today:item:todos/one, query:today:item:todos/two
create answered: pending-1, draft-2, query:today:item:todos/one, query:today:item:todos/two
earlier read answered: query:today:item:todos/three, draft-2, query:today:item:todos/one, query:today:item:todos/two
reloaded: query:today:item:todos/three, draft-2, query:today:item:todos/one, query:today:item:todos/two
settled: query:today:item:todos/three, draft-2, query:today:item:todos/one, query:today:item:todos/two
"
    );
}

#[test]
fn an_item_opened_through_a_symlink_lists_where_it_lives() {
    let (client, mut store) = (Fake::new(), Store::new());
    let page = Page { path: "a/one".into(), ..Page::default() };
    load(&mut store, &client, &page);
    let names = |store: &mut Store, crossed: bool| {
        let mut asked = options(&page);
        asked["crossedSymlink"] = json!(crossed);
        store.build(&page, asked).unwrap().fields["names"].as_array().unwrap().iter().filter_map(|name| name.as_str().map(str::to_owned)).collect::<Vec<_>>()
    };
    assert_eq!(names(&mut store, true).first().map(String::as_str), Some("location"));
    assert!(!names(&mut store, false).contains(&"location".to_owned()));
}
