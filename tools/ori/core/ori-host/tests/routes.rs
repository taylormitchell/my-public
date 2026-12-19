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
