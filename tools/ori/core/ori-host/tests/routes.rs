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

    let shared = post(&host, "/file/create", json!({ "parentPath": "Todos", "name": "Page.uri", "body": "https://a.example" }));
    let again = post(&host, "/file/create", json!({ "parentPath": "Todos", "name": "Page.uri", "body": "https://b.example" }));
    assert_eq!((shared["name"].as_str(), again["name"].as_str()), (Some("Page.uri"), Some("Page-2.uri")));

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

#[test]
fn undoing_a_todo_made_in_a_view_removes_the_destination_it_created() {
    let root = std::env::temp_dir().join(format!("ori-host-view-undo-{}", std::process::id()));
    std::fs::create_dir_all(&root).unwrap();
    let host = Host::open(&root).unwrap();
    post(&host, "/query/create", json!({ "parentPath": "", "title": "Upcoming", "fields": { "query": "type:todo scheduled:true" } }));
    post(&host, "/directory/create", json!({ "parentPath": "", "title": "Inbox" }));
    post(&host, "/directory/create", json!({ "parentPath": "Inbox", "title": "Todos" }));
    post(&host, "/settings/update", json!({ "patch": { "todoParent": "Inbox/Todos" }, "expected": {} }));
    std::fs::remove_dir_all(root.join("Inbox")).unwrap();
    let before = std::fs::read_dir(&root).unwrap().map(|entry| entry.unwrap().file_name()).collect::<std::collections::BTreeSet<_>>();

    let made = post(&host, "/todo/create", json!({
        "parentPath": "Upcoming", "title": "Call the bank", "asOf": "2026-11-27", "timeZone": "America/Toronto",
        "view": { "queryPath": "Upcoming", "group": { "field": "schedule.by", "key": "2026-11-28" } },
    }));
    assert_eq!(made["parentPath"], "Inbox/Todos");
    assert_eq!(made["schedule"]["by"], "2026-11-28");

    let receipt = post(&host, "/history/latest", json!({}))["receipt"]["id"].as_str().unwrap().to_string();
    let undone = post(&host, "/history/undo", json!({ "receiptId": receipt }));
    assert_eq!(undone["conflicts"].as_array().map_or(0, Vec::len), 0, "{undone}");
    assert!(!root.join("Inbox").exists());
    let after = std::fs::read_dir(&root).unwrap().map(|entry| entry.unwrap().file_name()).collect::<std::collections::BTreeSet<_>>();
    assert_eq!(before, after);

    post(&host, "/history/redo", json!({ "receiptId": undone["nextReceipt"]["id"] }));
    assert!(root.join(made["path"].as_str().unwrap()).exists());
    let receipt = post(&host, "/history/latest", json!({}))["receipt"]["id"].as_str().unwrap().to_string();
    post(&host, "/history/undo", json!({ "receiptId": receipt }));
    assert!(!root.join("Inbox").exists());

    let text = post(&host, "/file/create-many", json!({ "parentPath": "Upcoming", "texts": ["Pay rent"], "position": "end" }))["items"][0].clone();
    let hash = post(&host, "/fs/read", json!({ "path": text["path"] }))["contentHash"].clone();
    let converted = post(&host, "/file/convert-to-todos", json!({
        "entries": [{ "path": text["path"], "expectedHash": hash }], "asOf": "2026-11-27", "timeZone": "America/Toronto",
        "view": { "queryPath": "Upcoming", "group": { "field": "schedule.by", "key": "2026-11-30" } },
    }));
    let todo = converted["converted"][0]["todoPath"].as_str().unwrap_or_else(|| panic!("{converted}")).to_string();
    assert!(todo.starts_with("Inbox/Todos/"), "{converted}");
    let receipt = post(&host, "/history/latest", json!({}))["receipt"]["id"].as_str().unwrap().to_string();
    let undone = post(&host, "/history/undo", json!({ "receiptId": receipt }));
    assert_eq!(undone["conflicts"].as_array().map_or(0, Vec::len), 0, "{undone}");
    assert!(!root.join("Inbox").exists());
    assert!(root.join(text["path"].as_str().unwrap()).exists());
    std::fs::remove_dir_all(&root).ok();
}

#[test]
fn undoing_the_paste_of_a_cut_link_puts_it_back_in_the_trash() {
    let root = std::env::temp_dir().join(format!("ori-host-cut-link-{}", std::process::id()));
    std::fs::create_dir_all(&root).unwrap();
    let host = Host::open(&root).unwrap();
    post(&host, "/directory/create", json!({ "parentPath": "", "title": "F0" }));
    post(&host, "/directory/create", json!({ "parentPath": "", "title": "G" }));
    let todo = post(&host, "/todo/create", json!({ "parentPath": "F0", "title": "Buy milk", "asOf": "2026-12-14", "timeZone": "America/Toronto" }));
    let in_g = format!("../{}", todo["path"].as_str().unwrap());
    for (name, target, site, pasted_target) in [("lnk0", "F0", "", "F0"), ("lnk1", todo["path"].as_str().unwrap(), "G", in_g.as_str())] {
        post(&host, "/symlink/create", json!({ "parentPath": "", "targetPath": target, "name": name }));
        let cut = post(&host, "/view/remove", json!({ "rows": [{ "delete": name, "link": true }], "command": "Cut", "asOf": "2026-12-14", "timeZone": "America/Toronto" }));
        assert!(std::fs::symlink_metadata(root.join(name)).is_err());
        let pasted = post(&host, "/trash/paste-cut-many", json!({ "entries": [{ "id": cut["records"][0]["id"] }], "placement": { "parentPath": site } }));
        assert_eq!(pasted["failures"].as_array().unwrap().len(), 0, "{pasted}");
        let pasted_at = root.join(site).join(name);
        assert_eq!(std::fs::read_link(&pasted_at).unwrap(), std::path::Path::new(pasted_target));

        let receipt = post(&host, "/history/latest", json!({}))["receipt"]["id"].as_str().unwrap().to_string();
        let undone = post(&host, "/history/undo", json!({ "receiptId": receipt }));
        assert_eq!(undone["conflicts"].as_array().map_or(0, Vec::len), 0, "{undone}");
        assert!(std::fs::symlink_metadata(&pasted_at).is_err(), "{name} is still at the paste site");
        let receipt = post(&host, "/history/latest", json!({}))["receipt"]["id"].as_str().unwrap().to_string();
        let undone = post(&host, "/history/undo", json!({ "receiptId": receipt }));
        assert_eq!(undone["conflicts"].as_array().map_or(0, Vec::len), 0, "{undone}");
        assert_eq!(std::fs::read_link(root.join(name)).unwrap(), std::path::Path::new(target));
    }
    std::fs::remove_dir_all(&root).ok();
}

#[test]
fn a_write_through_a_symlinked_folder_lands_in_the_folder() {
    let root = std::env::temp_dir().join(format!("ori-host-symlinked-{}", std::process::id()));
    std::fs::create_dir_all(root.join("areas")).unwrap();
    std::fs::create_dir_all(root.join("drawer")).unwrap();
    let host = Host::open(&root).unwrap();
    let folder = post(&host, "/directory/create", json!({ "parentPath": "areas", "title": "Gifts" }))["path"].as_str().unwrap().to_string();
    assert_eq!(folder, "areas/Gifts");
    std::os::unix::fs::symlink("../areas/Gifts", root.join("drawer/gifts")).unwrap();
    let [blank] = <[Value; 1]>::try_from(post(&host, "/file/create-many", json!({ "parentPath": folder, "texts": [""] }))["items"].as_array().unwrap().clone()).unwrap();
    let blank = blank["path"].as_str().unwrap();
    let read = post(&host, "/fs/read", json!({ "path": blank }));

    let through = format!("drawer/gifts/{}", blank.rsplit('/').next().unwrap());
    let replaced = post(&host, "/file/replace-blank", json!({ "path": through, "baseVersion": read["contentHash"], "directoryPath": "drawer/gifts", "type": "folder", "name": "Ideas" }));
    assert_eq!(replaced["path"], "areas/Gifts/Ideas");
    let created = post(&host, "/file/create", json!({ "parentPath": "drawer/gifts", "name": "list.md", "body": "x\n" }));
    assert_eq!(created["path"], "areas/Gifts/list.md");
    assert!(std::fs::symlink_metadata(root.join("drawer/gifts")).unwrap().file_type().is_symlink());

    std::fs::remove_dir_all(&root).ok();
}

#[test]
fn a_todo_write_through_a_symlink_to_the_todo_lands_in_the_todo() {
    let root = std::env::temp_dir().join(format!("ori-host-todo-link-{}", std::process::id()));
    std::fs::create_dir_all(root.join("areas")).unwrap();
    std::fs::create_dir_all(root.join("drawer")).unwrap();
    let host = Host::open(&root).unwrap();
    post(&host, "/directory/create", json!({ "parentPath": "areas", "title": "Gifts" }));
    let todo = post(&host, "/todo/create", json!({ "parentPath": "areas/Gifts", "title": "Buy socks", "asOf": "2026-11-27", "timeZone": "America/Toronto" }));
    let todo = todo["path"].as_str().unwrap().to_string();
    std::os::unix::fs::symlink(format!("../{todo}"), root.join("drawer/socks")).unwrap();

    let done = post(&host, "/todo/complete", json!({ "path": "drawer/socks", "completed": true, "asOf": "2026-11-27", "timeZone": "America/Toronto" }));
    assert_eq!(done["todo"]["path"], todo);
    assert_eq!(post(&host, "/get", json!({ "path": todo }))["frontmatter"]["status"], "done");
    let updated = post(&host, "/todo/update", json!({ "path": "drawer/socks", "patch": { "title": "Buy wool socks" } }));
    assert_eq!(updated["title"], "Buy wool socks");
    assert_eq!(post(&host, "/todo/get", json!({ "path": "drawer/socks" }))["path"], todo);
    assert!(std::fs::symlink_metadata(root.join("drawer/socks")).unwrap().file_type().is_symlink());

    std::fs::remove_dir_all(&root).ok();
}

/// Every file, folder and link under `root`, with what it holds; the caches Ori writes on a read are left out.
fn tree(root: &std::path::Path) -> std::collections::BTreeMap<String, String> {
    fn visit(root: &std::path::Path, directory: &std::path::Path, out: &mut std::collections::BTreeMap<String, String>) {
        for entry in std::fs::read_dir(directory).unwrap().map(Result::unwrap) {
            let path = entry.path();
            let name = path.strip_prefix(root).unwrap().to_string_lossy().to_string();
            if name == ".ori/cache" {
                continue;
            }
            let kind = entry.file_type().unwrap();
            if kind.is_dir() {
                out.insert(name, "directory".into());
                visit(root, &path, out);
            } else if kind.is_symlink() {
                out.insert(name, format!("link {}", std::fs::read_link(&path).unwrap().display()));
            } else {
                out.insert(name, String::from_utf8_lossy(&std::fs::read(&path).unwrap()).into_owned());
            }
        }
    }
    let mut out = Default::default();
    visit(root, root, &mut out);
    out
}

#[test]
fn from_schema_5_no_route_writes_an_old_format_todo() {
    let root = std::env::temp_dir().join(format!("ori-host-schema-5-{}", std::process::id()));
    std::fs::create_dir_all(root.join(".ori")).unwrap();
    std::fs::write(root.join(".ori/schema.json"), r#"{"schemaVersion":4}"#).unwrap();
    let host = Host::open(&root).unwrap();
    let day = |mut body: Value| {
        body["asOf"] = json!("2026-12-28");
        body["timeZone"] = json!("America/Toronto");
        body
    };
    let folder = |title: &str| post(&host, "/directory/create", json!({ "parentPath": "", "title": title }));
    let todo = |parent: &str, title: &str| post(&host, "/todo/create", day(json!({ "parentPath": parent, "title": title })))["path"].as_str().unwrap().to_string();

    folder("Work");
    folder("Plain");
    folder("Holder");
    let milk = todo("Work", "milk");
    todo("Holder", "held");
    let gone = todo("Work", "gone");
    post(&host, "/comments/add", json!({ "path": milk, "body": "note" }));
    let comment = post(&host, "/comments/list", json!({ "path": milk }))["entries"][0]["path"].as_str().unwrap().to_string();
    post(&host, "/query/create", json!({ "parentPath": "", "title": "Ready", "fields": { "query": "type:todo status:ready" } }));
    post(&host, "/settings/update", json!({ "patch": { "todoParent": "Work" }, "expected": {} }));
    let note = post(&host, "/file/create", json!({ "parentPath": "Plain", "name": "note.md", "body": "buy bread" }))["path"].as_str().unwrap().to_string();
    let blank = post(&host, "/file/create-many", json!({ "parentPath": "Plain", "texts": [""] }))["items"][0]["path"].as_str().unwrap().to_string();
    let hash = |path: &str| post(&host, "/fs/read", json!({ "path": path }))["contentHash"].clone();
    post(&host, "/todo/update", json!({ "path": milk, "patch": { "description": "see [note](../../Plain/note.md)" } }));
    let cut = post(&host, "/remove", json!({ "paths": [gone] }))["records"][0]["id"].clone();
    let lifted = todo("Work", "lifted");
    let lifted = post(&host, "/view/remove", day(json!({ "rows": [{ "delete": lifted }], "command": "Cut" })))["records"][0]["id"].clone();
    post(&host, "/todo/update", json!({ "path": milk, "patch": { "title": "oat milk" } }));
    let latest = || post(&host, "/history/latest", json!({}))["receipt"]["id"].clone();
    let redo = post(&host, "/history/undo", json!({ "receiptId": latest() }))["nextReceipt"]["id"].clone();
    std::fs::write(root.join(".ori/schema.json"), r#"{"schemaVersion":5}"#).unwrap();

    let refused = "Todos have moved to the Todo app (todo.taylors.tech), so Ori can't change them.";
    let view = json!({ "queryPath": "Ready" });
    let cases: Vec<(&str, Value)> = vec![
        ("/history/redo", json!({ "receiptId": redo })),
        ("/todo/create", day(json!({ "parentPath": "Plain", "title": "New" }))),
        ("/todo/create", day(json!({ "parentPath": "Ready", "title": "From a view", "view": view }))),
        ("/todo/update", json!({ "path": milk, "patch": { "status": "active" } })),
        ("/todo/update", json!({ "path": milk, "patch": { "assignee": "https://agent.test/1" } })),
        ("/todo/update-many", json!({ "paths": [milk], "patch": { "title": "x" } })),
        ("/todo/complete", day(json!({ "path": milk, "completed": true }))),
        ("/todo/complete-many", day(json!({ "paths": [milk], "completed": true }))),
        ("/todo/schedule-later", day(json!({ "path": milk }))),
        ("/todo/schedule-many", day(json!({ "paths": [milk], "action": "today" }))),
        ("/todo/schedule-many", day(json!({ "paths": [milk], "action": "later" }))),
        ("/comments/add", json!({ "path": milk, "body": "another" })),
        ("/comments/update", json!({ "path": comment, "body": "changed" })),
        ("/rename", json!({ "path": milk, "title": "renamed", "field": "title" })),
        ("/rename", json!({ "path": milk, "title": "renamed" })),
        ("/rename", json!({ "path": "Holder", "title": "Held" })),
        ("/move", json!({ "path": milk, "parentPath": "Plain" })),
        ("/move", json!({ "path": "Holder", "parentPath": "Plain" })),
        ("/move", json!({ "path": note, "parentPath": milk })),
        ("/move-many", json!({ "paths": [note, "Holder"], "parentPath": "Plain" })),
        ("/move-and-leave-links", json!({ "paths": [milk], "parentPath": "Plain" })),
        ("/move-and-link", json!({ "parentPath": "Plain", "items": [{ "paste": "link", "path": note }, { "kind": "move", "path": milk }] })),
        ("/copy", json!({ "path": milk, "parentPath": "Plain" })),
        ("/copy", json!({ "path": "Holder", "parentPath": "" })),
        ("/paste", json!({ "parentPath": "Plain", "items": [{ "kind": "text", "text": "a" }, { "paste": "copy", "path": milk }] })),
        ("/paste", json!({ "parentPath": milk, "items": [{ "kind": "text", "text": "a" }] })),
        ("/file/create", json!({ "parentPath": milk, "name": "inside.md", "body": "x" })),
        ("/file/create-many", json!({ "parentPath": milk, "texts": ["x"] })),
        ("/directory/create", json!({ "parentPath": milk, "title": "inside" })),
        ("/query/create", json!({ "parentPath": "", "title": "Typed", "fields": { "type": "todo" } })),
        ("/reorder", json!({ "hostKind": "listing", "hostPath": milk, "path": comment, "position": "top" })),
        ("/display/set-default", json!({ "path": milk, "display": "content" })),
        ("/field-order/set", json!({ "path": milk, "names": ["status"] })),
        ("/listing/update", json!({ "path": milk, "field": "sort", "value": "title" })),
        ("/document/write", json!({ "path": "Plain", "content": "<todo title=\"made\" status=\"ready\">\n</todo>\n" })),
        ("/file/convert-to-todos", day(json!({ "entries": [{ "path": note, "expectedHash": hash(&note) }] }))),
        ("/file/replace-blank", day(json!({ "path": blank, "baseVersion": hash(&blank), "directoryPath": "Plain", "type": "todo", "title": "made" }))),
        ("/view/drop", day(json!({ "paths": [milk], "group": { "field": "schedule.by", "key": "2027-01-02" }, "hostKind": "query", "hostPath": "Ready", "position": "end" }))),
        ("/view/remove", day(json!({ "rows": [{ "delete": note }, { "unmatch": { "path": milk, "query": "Ready" } }], "command": "Remove" }))),
        ("/view/move", day(json!({ "rows": [{ "move": milk }], "parentPath": "Plain" }))),
        ("/view/move", day(json!({ "rows": [{ "link": milk, "unmatch": { "path": milk, "query": "Ready" } }], "parentPath": "Plain" }))),
        ("/trash/restore", json!({ "ids": [cut] })),
        ("/trash/paste-cut", json!({ "id": lifted, "placement": { "parentPath": "Plain" } })),
        ("/trash/paste-cut-many", json!({ "entries": [{ "id": lifted }], "placement": { "parentPath": "Plain" } })),
    ];
    let before = tree(&root);
    let mut wrong = vec![];
    for (path, body) in cases {
        let said = match host.route(path, &body, Some("test")) {
            Some(Ok(reply)) => reply.body.to_string(),
            Some(Err(failure)) => failure.error.to_string(),
            None => "not served".into(),
        };
        let now = tree(&root);
        if !said.contains(refused) || now != before {
            let changed: Vec<_> = now.iter().filter(|(path, content)| before.get(*path) != Some(*content)).map(|(path, _)| path.as_str()).chain(before.keys().filter(|path| !now.contains_key(*path)).map(String::as_str)).collect();
            wrong.push(format!("{path} {body}\n    said {said}\n    changed {changed:?}"));
        }
    }
    assert!(wrong.is_empty(), "{}", wrong.join("\n"));

    let failed = host.route("/history/undo", &json!({ "receiptId": latest() }), Some("test")).unwrap();
    let said = match failed {
        Ok(reply) => reply.body.to_string(),
        Err(failure) => failure.error.to_string(),
    };
    assert!(tree(&root) == before, "undo changed the tree: {said}");

    assert_eq!(post(&host, "/get", json!({ "path": milk }))["type"], "todo");
    post(&host, "/comments/add", json!({ "path": "Plain", "body": "still works" }));
    let todo_before = std::fs::read_to_string(root.join(&milk).join(".ori/meta.json")).unwrap();
    post(&host, "/rename", json!({ "path": note, "title": "bread.md" }));
    assert_eq!(std::fs::read_to_string(root.join(&milk).join(".ori/meta.json")).unwrap(), todo_before);
    post(&host, "/reorder", json!({ "hostKind": "listing", "hostPath": "Plain", "path": "Plain/bread.md", "position": "top" }));
    post(&host, "/settings/update", json!({ "patch": { "favourites": ["Plain"] }, "expected": {} }));
    let removed = post(&host, "/remove", json!({ "paths": [milk, "Holder"] }));
    assert_eq!(removed["results"].as_array().unwrap().len(), 2, "{removed}");
    std::fs::remove_dir_all(&root).ok();
}
