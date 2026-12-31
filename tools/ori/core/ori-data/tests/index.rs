//! The index and queries on a small workspace: a build, an incremental refresh, query folders and search.

use ori_data::{Engine, ListOptions, QueryOptions};
use std::fs;
use std::path::Path;

fn todo(root: &Path, path: &str, fields: &str) {
    let directory = root.join(path).join(".ori");
    fs::create_dir_all(&directory).unwrap();
    fs::write(directory.join("meta.json"), format!("{{\"type\":\"todo\",{fields}}}")).unwrap();
}

fn workspace() -> tempfile::TempDir {
    let dir = tempfile::tempdir().unwrap();
    let root = dir.path();
    fs::create_dir_all(root.join(".ori")).unwrap();
    todo(root, "tasks/write-report", r#""title":"Write report","status":"ready","id":"t1","schedule":{"by":"2026-11-30"}"#);
    todo(root, "tasks/review-plan", r#""title":"Review plan","status":"active","id":"t2","review":{"ask":"look"}"#);
    todo(root, "tasks/wait", r#""title":"Wait","status":"ready","id":"t3","blocked":{"by":"t1"}"#);
    todo(root, "tasks/old", r#""title":"Old","status":"done","id":"t4""#);
    fs::write(root.join("tasks/notes.md"), "# Notes\n\nSee [the report](write-report) and [[tasks/old]].\n").unwrap();
    let view = root.join("views/open/.ori");
    fs::create_dir_all(&view).unwrap();
    fs::write(view.join("meta.json"), r#"{"query":"type:todo -status:done","sort":"title"}"#).unwrap();
    dir
}

fn paths(items: Vec<ori_data::Item>) -> Vec<String> {
    items.into_iter().map(|item| item.path).collect()
}

fn evaluate(engine: &Engine, expression: &str) -> Vec<String> {
    paths(engine.evaluate(expression, &QueryOptions { as_of: Some("2026-11-27".into()), time_zone: Some("America/Toronto".into()), query_path: None }).unwrap())
}

#[test]
fn queries_read_derived_fields() {
    let dir = workspace();
    let engine = Engine::open(dir.path()).unwrap();
    assert_eq!(evaluate(&engine, "type:todo status:review"), ["tasks/review-plan"]);
    assert_eq!(evaluate(&engine, "type:todo blocked:true"), ["tasks/wait"]);
    assert_eq!(evaluate(&engine, "type:todo due<=today+7d"), ["tasks/write-report"]);
    assert_eq!(evaluate(&engine, "type:todo actionable:true"), ["tasks/write-report"]);
    assert_eq!(evaluate(&engine, "linked-from:tasks/notes.md type:todo"), ["tasks/old", "tasks/write-report"]);
    assert_eq!(engine.evaluate("type:todo wat:x", &QueryOptions::default()).unwrap_err().to_string(), "Unknown query field: wat in predicate wat:x");
}

#[test]
fn a_finished_blocker_unblocks() {
    let dir = workspace();
    let engine = Engine::open(dir.path()).unwrap();
    assert_eq!(evaluate(&engine, "type:todo blocked:true"), ["tasks/wait"]);
    todo(dir.path(), "tasks/write-report", r#""title":"Write report","status":"done","id":"t1""#);
    engine.index_refresh(&["tasks/write-report/.ori/meta.json".to_string()]).unwrap();
    assert!(evaluate(&engine, "type:todo blocked:true").is_empty());
}

#[test]
fn refresh_follows_adds_deletes_and_comments() {
    let dir = workspace();
    let engine = Engine::open(dir.path()).unwrap();
    let before = engine.index_status().unwrap();
    todo(dir.path(), "tasks/new-one", r#""title":"New one","status":"ready""#);
    fs::remove_dir_all(dir.path().join("tasks/old")).unwrap();
    let comments = dir.path().join("tasks/review-plan/.ori/comments");
    fs::create_dir_all(&comments).unwrap();
    fs::write(comments.join("2026-11-01T10-00-00Z.md"), "---\nsummary: hello\n---\nBody\n").unwrap();
    let after = engine.index_refresh(&["tasks/new-one".into(), "tasks/old".into(), "tasks/review-plan/.ori/comments/2026-11-01T10-00-00Z.md".into()]).unwrap();
    assert_eq!(after.generation, before.generation + 1);
    assert_eq!(evaluate(&engine, "type:todo -status:review -blocked:true"), ["tasks/new-one", "tasks/write-report"]);
    assert_eq!(evaluate(&engine, "type:comment"), ["tasks/review-plan/.ori/comments/2026-11-01T10-00-00Z.md"]);
    let rebuilt = engine.index_rebuild().unwrap();
    assert_eq!(rebuilt.item_count, after.item_count);
}

#[test]
fn a_query_folder_lists_its_results_with_order_slots() {
    let dir = workspace();
    fs::write(dir.path().join("views/open/.ori/meta.json"), r#"{"query":"type:todo -status:done","sort":"title","order":["/tasks/wait"]}"#).unwrap();
    let engine = Engine::open(dir.path()).unwrap();
    let listing = engine.list_with("views/open", &ListOptions { include_hidden: true, ..ListOptions::default() }).unwrap();
    let rows: Vec<(String, bool)> = listing.entries.iter().map(|entry| (entry.item.path.clone(), entry.is_result)).collect();
    assert_eq!(rows, [("tasks/review-plan".into(), true), ("tasks/write-report".into(), true), ("tasks/wait".into(), true)]);
}

#[test]
fn search_ranks_names_and_paths() {
    let dir = workspace();
    let engine = Engine::open(dir.path()).unwrap();
    assert_eq!(paths(engine.search("write-report", 5).unwrap()).first().map(String::as_str), Some("tasks/write-report"));
    assert!(paths(engine.search("zzzzqq", 5).unwrap()).is_empty());
}

#[test]
fn search_ranks_a_folder_above_what_it_holds() {
    let dir = workspace();
    for path in ["tools/ori/todos/docs", "tools/ori/todos/ideas.md", "tools/ori/todos/Agent queue", "tools/ori/todos/page-creation-ux"] {
        fs::create_dir_all(dir.path().join(path)).unwrap();
    }
    fs::write(dir.path().join("tools/ori/todos/README.md"), "# Todos\n").unwrap();
    let engine = Engine::open(dir.path()).unwrap();
    let found = paths(engine.search("ori todos", 10).unwrap());
    assert_eq!(found.first().map(String::as_str), Some("tools/ori/todos"));
    assert!(found.contains(&"tools/ori/todos/README.md".to_string()));
}

#[test]
fn a_feed_checkpoint_is_kept() {
    let dir = workspace();
    let engine = Engine::open(dir.path()).unwrap();
    let checkpoint = ori_data::Checkpoint { feed_cursor: Some(42), feed_device_id: Some("device".into()), ..Default::default() };
    engine.set_index_checkpoint(&checkpoint).unwrap();
    assert_eq!(Engine::open(dir.path()).unwrap().index_checkpoint().unwrap(), checkpoint);
}

#[test]
fn the_index_finds_the_sources_a_move_may_rewrite() {
    use ori_data::mutations::ReferenceLookup;
    let dir = workspace();
    fs::write(dir.path().join("tasks/plan.md"), "---\nlinks:\n  - tasks/write-report\n---\n[wait](wait)\n").unwrap();
    let engine = Engine::open(dir.path()).unwrap();
    let sources = ori_data::IndexReferences(&engine).sources_for_move("tasks/write-report").unwrap();
    assert!(sources.contains(&"tasks/notes.md".to_string()));
    assert!(sources.contains(&"tasks/plan.md".to_string()));
    assert_eq!(evaluate(&engine, "linked-from:tasks/plan.md type:todo"), ["tasks/wait"]);
    assert!(sources.contains(&"views/open/.ori/meta.json".to_string()));
    assert!(!sources.contains(&"tasks/wait/.ori/meta.json".to_string()) || sources.contains(&"tasks/write-report/.ori/meta.json".to_string()));
}

#[test]
fn touched_at_counts_the_activity_of_a_todos_assignee() {
    let dir = workspace();
    let root = dir.path();
    todo(root, "tasks/write-report", r#""title":"Write report","status":"ready","id":"t1","assignee":"https://agent.test/a""#);
    todo(root, "tasks/review-plan", r#""title":"Review plan","status":"ready","id":"t2","assignee":"https://agent.test/b""#);
    todo(root, "tasks/linked", r#""title":"Linked","status":"ready","id":"t5","links":["https://agent.test/c"]"#);
    fs::write(root.join("views/open/.ori/meta.json"), r#"{"query":"type:todo -status:done","sort":"-touchedAt","group":"touchedAt"}"#).unwrap();
    let activity = |assignees: &str| {
        fs::create_dir_all(root.join(".ori/agent-activity")).unwrap();
        fs::write(root.join(".ori/agent-activity/my-pc.json"), format!(r#"{{"assignees":{{{assignees}}}}}"#)).unwrap();
    };
    let listed = |engine: &Engine| engine.list_with("views/open", &ListOptions::default()).unwrap().entries.into_iter().map(|entry| entry.item.path).collect::<Vec<_>>();
    activity(r#""https://agent.test/a":"2099-01-02T00:00:00.000Z","https://agent.test/b":"2099-01-01T00:00:00.000Z","https://agent.test/c":"2099-01-05T00:00:00.000Z""#);
    let engine = Engine::open(root).unwrap();
    assert_eq!(listed(&engine)[..2], ["tasks/write-report", "tasks/review-plan"]);
    assert_eq!(engine.get("tasks/write-report").unwrap().touched_at, Some(Some("2099-01-02T00:00:00.000Z".into())));
    assert_eq!(evaluate(&engine, "type:todo touchedAt>=2099-01-01"), ["tasks/review-plan", "tasks/write-report"]);

    let linked = engine.get("tasks/linked").unwrap();
    assert_eq!(linked.touched_at, linked.activity_at);

    activity(r#""https://agent.test/a":"2099-01-02T00:00:00.000Z","https://agent.test/b":"2099-01-03T00:00:00.000Z""#);
    assert_eq!(listed(&engine)[..2], ["tasks/review-plan", "tasks/write-report"]);
    let wait = engine.get("tasks/wait").unwrap();
    assert_eq!(wait.touched_at, wait.activity_at);
}

#[test]
fn opened_at_is_when_the_user_last_opened_an_item_on_any_device() {
    let dir = workspace();
    let root = dir.path();
    fs::write(root.join("notes-a.md"), "A").unwrap();
    fs::write(root.join("photo.jpg"), "B").unwrap();
    fs::write(root.join("script.ts"), "C").unwrap();
    fs::create_dir_all(root.join(".ori/opened")).unwrap();
    fs::write(root.join(".ori/opened/phone.json"), r#"{"opened":{"photo.jpg":"2099-01-01T00:00:00.000Z"}}"#).unwrap();
    fs::write(root.join("views/open/.ori/meta.json"), r#"{"query":"type:document openedAt>=2020-01-01","sort":"-openedAt"}"#).unwrap();
    let engine = Engine::open(root).unwrap();
    let listed = || engine.list_with("views/open", &ListOptions::default()).unwrap().entries.into_iter().filter(|entry| entry.is_result).map(|entry| entry.item.path).collect::<Vec<_>>();
    engine.record_open("notes-a.md", "laptop").unwrap();
    engine.record_open("script.ts", "laptop").unwrap();
    assert_eq!(listed(), ["photo.jpg", "notes-a.md"]);
    assert_eq!(engine.get("photo.jpg").unwrap().opened_at.as_deref(), Some("2099-01-01T00:00:00.000Z"));

    let shared = || fs::read_to_string(root.join(".ori/opened/laptop.json")).unwrap();
    let before = shared();
    assert!(before.contains("script.ts"));
    engine.record_open("photo.jpg", "laptop").unwrap();
    listed();
    assert_eq!(shared(), before);
    assert!(engine.record_open("photo.jpg", "../laptop").is_err());
}

#[test]
fn a_saved_view_with_a_field_this_engine_does_not_know_still_lists() {
    let dir = workspace();
    let engine = Engine::open(dir.path()).unwrap();
    let listed = |meta: &str| {
        fs::write(dir.path().join("views/open/.ori/meta.json"), meta).unwrap();
        let listing = engine.list_with("views/open", &ListOptions::default()).unwrap();
        (listing.entries.into_iter().map(|entry| entry.item.path).collect::<Vec<_>>(), listing.notices, listing.group.map(|group| group.field))
    };
    let notice = "This view uses fooAt, which this app version doesn't know yet";
    let results = ["tasks/review-plan", "tasks/wait", "tasks/write-report"];

    let (paths, notices, group) = listed(r#"{"query":"type:todo -status:done","sort":"-fooAt"}"#);
    assert_eq!((paths, notices, group), (results.map(String::from).to_vec(), vec![notice.to_string()], None));

    let (paths, notices, group) = listed(r#"{"query":"type:todo -status:done","sort":"title","group":"fooAt"}"#);
    assert_eq!((paths, notices, group), (results.map(String::from).to_vec(), vec![notice.to_string()], None));

    let (paths, notices, group) = listed(r#"{"query":"type:todo -status:done fooAt>=2099-01-01 -fooAt:x","sort":"title"}"#);
    assert_eq!((paths, notices, group), (results.map(String::from).to_vec(), vec![notice.to_string()], None));

    let (_, notices, _) = listed(r#"{"query":"type:todo -status:done","sort":"title"}"#);
    assert!(notices.is_empty());

    let (_, notices, _) = listed(r#"{"query":"type:todo -status:done"}"#);
    assert!(notices.is_empty());

    let (_, notices, _) = listed(r#"{"query":"directory:tasks"}"#);
    assert!(notices.is_empty());
}
