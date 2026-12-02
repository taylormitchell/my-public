use ori_host::Host;
use serde_json::{json, Value};

fn post(host: &Host, path: &str, body: Value) -> Value {
    match host.route(path, &body, Some("test")) {
        Some(Ok(reply)) => reply.body,
        Some(Err(failure)) => panic!("{path} failed: {}", failure.error),
        None => panic!("{path} is not served"),
    }
}

#[test]
fn a_session_of_routes_over_a_scratch_workspace() {
    let root = std::env::temp_dir().join(format!("ori-host-routes-{}", std::process::id()));
    std::fs::create_dir_all(&root).unwrap();
    let host = Host::open(&root).unwrap();

    let poll = host.changes_poll(None, Some("test"));
    assert_eq!(poll["changed"], false);

    let folder = post(&host, "/directory/create", json!({ "parentPath": "", "title": "Inbox" }));
    assert_eq!(folder["path"], "Inbox");
    let todo = post(&host, "/todo/create", json!({ "parentPath": "Inbox", "title": "Buy milk", "asOf": "2026-11-27", "timeZone": "America/Toronto" }));
    assert_eq!(todo["status"], "ready");
    let path = todo["path"].as_str().unwrap().to_string();

    let done = post(&host, "/todo/complete", json!({ "path": path, "completed": true, "asOf": "2026-11-27", "timeZone": "America/Toronto" }));
    assert_eq!(done["todo"]["status"], "done");
    let listing = post(&host, "/list", json!({ "path": "Inbox", "includeHidden": true }));
    assert_eq!(listing["entries"].as_array().unwrap().len(), 1);

    let latest = post(&host, "/history/latest", json!({}));
    let receipt = latest["receipt"]["id"].as_str().unwrap().to_string();
    let undone = post(&host, "/history/undo", json!({ "receiptId": receipt }));
    assert_eq!(undone["nextReceipt"]["direction"], "redo");
    assert_eq!(post(&host, "/get", json!({ "path": path }))["frontmatter"]["status"], "ready");

    let found = post(&host, "/search", json!({ "query": "milk", "limit": 5 }));
    assert_eq!(found["items"].as_array().unwrap().len(), 1);
    let statuses = post(&host, "/todo/statuses", json!({}));
    assert_eq!(statuses.as_object().unwrap().len(), 1);

    let removal = post(&host, "/remove", json!({ "paths": [path] }));
    assert_eq!(removal["results"].as_array().unwrap().len(), 1);
    assert_eq!(post(&host, "/trash/list", json!({}))["entries"].as_array().unwrap().len(), 1);
    assert!(host.route("/changes/poll", &json!({ "after": 0 }), Some("other")).is_some());
    assert_eq!(host.changes_poll(Some(0), Some("other"))["changed"], true);
    assert_eq!(host.changes_poll(Some(0), Some("test"))["changed"], false);
    assert!(host.route("/todo/assign", &json!({ "path": "inbox" }), None).is_none());
    assert_eq!(post(&host, "/config", json!({}))["todoParent"], "");

    std::fs::remove_dir_all(&root).ok();
}

#[test]
fn placement_in_queries_views_headings_and_links() {
    let root = std::env::temp_dir().join(format!("ori-host-structure-{}", std::process::id()));
    std::fs::create_dir_all(&root).unwrap();
    let host = Host::open(&root).unwrap();
    let paths = |reply: &Value| reply["entries"].as_array().unwrap().iter().map(|entry| entry["path"].as_str().unwrap().to_string()).collect::<Vec<_>>();

    post(&host, "/directory/create", json!({ "parentPath": "", "title": "Todos" }));
    post(&host, "/query/create", json!({ "parentPath": "", "title": "Active", "fields": { "query": "type:todo status:active" } }));
    let existing = post(&host, "/todo/create", json!({ "parentPath": "Todos", "title": "First", "status": "active", "asOf": "2026-11-27" }));
    post(&host, "/settings/update", json!({ "patch": { "todoParent": "Todos" }, "expected": {} }));

    let made = post(&host, "/todo/create", json!({
        "parentPath": "Active", "title": "From the view", "asOf": "2026-11-27", "relativeTo": existing["path"], "position": "above",
        "view": { "queryPath": "Active" }, "timeZone": "America/Toronto",
    }));
    assert_eq!(made["status"], "active");
    assert_eq!(made["parentPath"], "Todos");
    let page = post(&host, "/list", json!({ "path": "Active", "includeHidden": true, "asOf": "2026-11-27" }));
    assert_eq!(paths(&page), [made["path"].as_str().unwrap(), existing["path"].as_str().unwrap()]);

    let reordered = post(&host, "/reorder", json!({ "hostKind": "query", "hostPath": "Active", "path": made["path"], "relativeTo": existing["path"], "position": "below", "asOf": "2026-11-27" }));
    assert_eq!(reordered["path"], "Active");
    let page = post(&host, "/list", json!({ "path": "Active", "includeHidden": true, "asOf": "2026-11-27" }));
    assert_eq!(paths(&page), [existing["path"].as_str().unwrap(), made["path"].as_str().unwrap()]);

    post(&host, "/file/create-many", json!({ "parentPath": "Todos", "texts": ["# Plan", "one", "two"], "position": "end" }));
    let placed = post(&host, "/file/create", json!({ "parentPath": "Todos", "title": "note", "name": "note.md", "heading": "plan" }));
    let listing = post(&host, "/list", json!({ "path": "Todos", "includeHidden": true }));
    let order = paths(&listing);
    let heading = order.iter().position(|path| path.ends_with("plan.md")).unwrap();
    assert_eq!(order[heading + 1], placed["path"].as_str().unwrap());

    let entries = |reply: &Value| reply["entries"].as_array().unwrap().len();
    let link = post(&host, "/paste", json!({ "parentPath": "", "items": [{ "kind": "heading-link", "directoryPath": "Todos", "entryPath": "Todos/plan.md", "text": "Plan" }], "position": "end" }));
    assert_eq!(link["items"][0]["name"], "plan.uri");
    assert!(entries(&post(&host, "/list", json!({ "path": "", "includeHidden": true }))) >= 3);

    post(&host, "/directory/create", json!({ "parentPath": "", "title": "Archive" }));
    let moved = post(&host, "/move-and-leave-links", json!({ "paths": ["Todos/one.md"], "parentPath": "Archive", "position": "end" }));
    assert_eq!(moved["results"][0]["oldPath"], "Todos/one.md");
    assert_eq!(post(&host, "/get", json!({ "path": "Todos/one.md" }))["entryKind"], "symlink");
    let both = post(&host, "/move-and-link", json!({ "parentPath": "Archive", "items": [{ "kind": "move", "path": "Todos/two.md" }, { "paste": "link", "path": "Todos/note.md" }], "position": "end" }));
    assert_eq!(both["moved"][0]["oldPath"], "Todos/two.md");
    assert_eq!(both["linked"].as_array().unwrap().len(), 1);

    let file = post(&host, "/get", json!({ "path": "Archive/one.md" }));
    let read = post(&host, "/fs/read", json!({ "path": file["path"] }));
    let shifted = post(&host, "/file/shift-many", json!({ "entries": [{ "path": "Archive/one.md", "expectedHash": read["contentHash"] }], "direction": "indent" }));
    assert_eq!(shifted["changedCount"], 1);
    assert_eq!(std::fs::read_to_string(root.join("Archive/one.md")).unwrap(), "- one\n");

    let denied = host.route("/remove", &json!({ "paths": ["Todos/note.md"], "targets": [{ "path": "Todos/note.md", "entryKind": "directory", "type": "todo" }] }), None).unwrap();
    assert!(denied.err().unwrap().error.to_string().contains("changed kind or location"));
    std::fs::remove_dir_all(&root).ok();
}
