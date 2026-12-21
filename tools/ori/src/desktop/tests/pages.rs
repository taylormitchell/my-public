//! Drives the real window headless through navigation against a scratch Ori service: opening a todo, Back, Forward and the
//! breadcrumbs, expanding a row in place, a flat layout, search, and Undo through the service's history. The same walk runs
//! over an Ori server and over the Rust engine in process. Then drags into an expanded row's children on a query page and
//! from one pane to another.

mod harness;

use harness::{CMD, NONE, PAGE, Run};
use ori_desktop::commands::Effect;
use ori_desktop::page::Kind;
use ori_desktop::sheets::Sheet;
use rune::Key;
use serde_json::json;

#[test]
fn navigation() {
    for local in [false, true] {
        println!("{}", if local { "\nRust engine in process" } else { "Ori server" });
        walk(Run::start_with(4797, local));
    }
    let mut run = Run::start(4806);
    kanban(&mut run);
    run.finish();
    let mut run = Run::start(4805);
    drags_into_children(&mut run);
    settings_form(&mut run);
    assignee_opens(&mut run);
    run.finish();
}

/// The scratch page of headings and cards that the Kanban checks use.
const BOARD: &str = "drawer/kanban-board";

/// The words of a column's heading, which its group row draws from its node.
fn head_label(tab: &ori_desktop::tab::Tab, line: usize) -> String {
    tab.lines[line].node.and_then(|node| tab.nodes[node].label.clone()).unwrap_or_default()
}

/// The board's columns as the window holds them: each heading's words and its cards' words, left to right.
fn board_shape(run: &Run) -> Vec<(String, Vec<String>)> {
    let tab = run.rt.state.tab();
    ori_desktop::board::columns(tab).iter().map(|column| {
        let head = column.head.map_or(String::new(), |i| head_label(tab, i));
        (head, column.cards.iter().map(|&i| tab.lines[i].edit.text.clone()).collect())
    }).collect()
}

/// A page with headings is a Kanban board: a column per heading with its cards under it. A card dragged into
/// another column moves into that heading's section, and a column's heading drags its whole column.
fn kanban(run: &mut Run) {
    run.rt.update(|s, _| s.tab_mut().open(BOARD));
    run.settle();
    run.tap(&format!("page-menu:{}", run.rt.state.tab().id));
    let _ = run.rt.resolve_popup(Some("layout:kanban"));
    run.settle();
    let want = vec![("Next".to_owned(), vec!["plan-the-sprint.md".to_owned(), "write-the-parser.md".to_owned()]), ("Doing".to_owned(), vec!["test-the-board.md".to_owned(), "parser-notes.md".to_owned()])];
    let shape = board_shape(run);
    run.check("the Kanban layout draws a column per heading, with its cards under it", run.rt.state.tab().spec.layout == "kanban" && shape == want && run.rt.find("column:1").is_some(), format!("{shape:?} layout {}", run.rt.state.tab().spec.layout));
    let preview = run.rt.state.tab().lines.iter().find(|line| line.edit.text == "parser-notes.md").and_then(|line| line.row.preview.clone());
    run.check("a file card previews its first lines", preview.as_deref() == Some("Handles nested lists. First pass only."), format!("{preview:?}"));

    let test = run.rect(&format!("row:{}", run.uid("test-the-board.md")));
    let doing = run.rect("column:1");
    run.drag(&format!("handle:{}", run.uid("write-the-parser.md")), doing[0] + doing[2] / 2.0, test[1] + test[3] - 3.0);
    let moved = board_shape(run);
    let landed = vec![("Next".to_owned(), vec!["plan-the-sprint.md".to_owned()]), ("Doing".to_owned(), vec!["test-the-board.md".to_owned(), "write-the-parser.md".to_owned(), "parser-notes.md".to_owned()])];
    run.check("dragging a card into another column moves it into that heading's section", moved == landed, format!("{moved:?} status {:?}", run.rt.state.tab().status));

    let doing = run.rect("column:1");
    let next_head = { let tab = run.rt.state.tab(); tab.lines[(0..tab.lines.len()).find(|&i| head_label(tab, i) == "Next").expect("no Next column")].uid };
    run.drag(&format!("handle:{next_head}"), doing[0] + doing[2] - 60.0, doing[1] + 20.0);
    let reordered = board_shape(run);
    let swapped = vec![("Doing".to_owned(), vec!["test-the-board.md".to_owned(), "write-the-parser.md".to_owned(), "parser-notes.md".to_owned()]), ("Next".to_owned(), vec!["plan-the-sprint.md".to_owned()])];
    run.check("dragging a column's heading moves its whole column past the one it lands beyond", reordered == swapped, format!("{reordered:?} status {:?}", run.rt.state.tab().status));
}

/// The Settings sheet draws the form's Chips on rows section, and a choice changed in it goes into the patch as `display.chips`.
fn settings_form(run: &mut Run) {
    run.rt.update(|s, _| s.open_settings());
    run.settle();
    let section = run.rt.find("settings-section:Chips on rows").is_some();
    run.rt.update(|s, _| s.set_setting(json!({ "chips": "agent" }), json!("hidden")));
    let patch = match &run.rt.state.sheet { Some(Sheet::Settings(settings)) => settings.patch(&json!({})).ok(), _ => None };
    let chips = patch.as_ref().map(|patch| patch["display"]["chips"]["agent"].clone());
    run.check("the Settings sheet draws Chips on rows, and a choice changed there sends display.chips", section && chips == Some(json!("hidden")), format!("section {section} patch {patch:?}"));
    run.rt.update(|s, _| s.sheet = None);
}

/// Opening a todo's assignee emits the open effect the agent chip's URI gets, and the seeded `opencode://` assignee is that URI.
fn assignee_opens(run: &mut Run) {
    const AGENT: &str = "drawer/commands/fix-the-build";
    run.rt.update(|s, _| s.tab_mut().open(AGENT));
    run.settle();
    let (mut uri, mut effect) = (None, None);
    run.rt.update(|s, _| {
        let item = s.tab().header.item.clone();
        uri = item["assignee"]["uri"].as_str().map(str::to_owned);
        s.tab_mut().open_assignee(&item);
        effect = s.tab_mut().effects.pop();
    });
    let opened = matches!(&effect, Some(Effect::OpenUrl(url)) if uri.as_deref() == Some(url.as_str()));
    run.check("clicking an assignee opens its URI, as the agent chip does", opened && uri.as_deref() == Some("opencode://session/ses_scratch"), format!("assignee {uri:?} opened {opened}"));
}

fn walk(mut run: Run) {
    let groceries = format!("{PAGE}/buy-groceries");

    let uid = run.uid("Buy groceries");
    run.tap(&format!("open:{uid}"));
    let title = run.rt.state.tab().header.item["title"].as_str().map(str::to_owned);
    run.check("Open on a todo row opens its page, with its entries and title", run.rt.state.tab().spec.path == groceries && run.texts().contains(&"Milk".to_owned()) && title.as_deref() == Some("Buy groceries"), format!("{} {title:?} rows {:?}", run.rt.state.tab().spec.path, run.texts()));

    run.press("Cmd-[", Key::Command('['), CMD);
    run.check("Cmd-[ goes back", run.rt.state.tab().spec.path == PAGE, run.rt.state.tab().spec.path.clone());
    run.press("Cmd-]", Key::Command(']'), CMD);
    run.check("Cmd-] goes forward", run.rt.state.tab().spec.path == groceries, run.rt.state.tab().spec.path.clone());
    run.tap(&format!("crumb:{PAGE}"));
    run.check("a breadcrumb opens its folder", run.rt.state.tab().spec.path == PAGE && run.rt.state.tab().back.last() == Some(&groceries), format!("{} back {:?}", run.rt.state.tab().spec.path, run.rt.state.tab().back));

    let uid = run.uid("Buy groceries");
    run.tap(&format!("disclose:{uid}"));
    let milk = run.rt.state.tab().lines.iter().find(|line| line.edit.text == "Milk").map(|line| line.row.depth);
    run.check("the disclosure triangle expands a todo in place", milk == Some(1), format!("Milk at depth {milk:?}, rows {:?}", run.texts()));

    run.tap(&format!("page-menu:{}", run.rt.state.tab().id));
    let _ = run.rt.resolve_popup(Some("layout:cards"));
    run.settle();
    let tiles = run.rt.elements().iter().filter(|element| element.key.as_deref().is_some_and(|key| key.starts_with("tile:"))).count();
    run.check("Cards draws the page's entries as tiles", tiles >= 6, format!("{tiles} tiles"));
    run.rt.update(|s, _| s.tab_mut().set_layout("document"));
    run.settle();

    run.tap("search");
    run.typed("milk");
    let listed: Vec<(String, ori_desktop::palette::Hit)> = run.rt.state.palette.as_ref().map(|palette| palette.hits()).unwrap_or_default();
    let hits: Vec<String> = run.rt.state.palette.as_ref().map(|palette| palette.search.hits.iter().map(|hit| hit.path.clone()).collect()).unwrap_or_default();
    run.check("the sidebar's Search opens the palette, which finds items as you type", hits.iter().any(|path| path.ends_with("buy-groceries/milk.md")), format!("{hits:?}"));
    let found = hits.iter().position(|path| path.ends_with("milk.md")).unwrap_or(0);
    let at = listed.iter().position(|(_, hit)| *hit == ori_desktop::palette::Hit::Item(found)).unwrap_or(0);
    run.rt.update(|s, _| s.palette.as_mut().unwrap().search.selected = at);
    run.press("Enter on a result", Key::Enter, NONE);
    let content = run.rt.state.tab().header.content.as_ref().map(|file| file.edit.text.clone());
    run.check("Enter opens the result; a file's page shows its text, as a preview", run.rt.state.tab().spec.path.ends_with("milk.md") && content.as_deref().map(str::trim) == Some("Milk") && run.rt.state.tab().previews_file(), format!("{} {content:?}", run.rt.state.tab().spec.path));
    run.tap("file-mode");
    run.rt.update(|s, _| { let file = s.tab_mut().header.content.as_mut().unwrap(); let end = file.edit.text.trim_end().len(); file.edit.set_caret(end); });
    run.typed(", oat");
    run.press("Cmd-S", Key::Command('s'), CMD);
    let milk = std::fs::read_to_string(format!("/tmp/ori-rune-spike-{}/my/{PAGE}/buy-groceries/milk.md", run.port)).unwrap_or_default();
    run.check("Edit opens a file's editor; Cmd-S writes it", milk.trim() == "Milk, oat", format!("{milk:?} status {:?}", run.rt.state.tab().status));

    // Five levels deep, the crumbs are the root, a menu of the middle levels, and the last two, as on the web.
    let id = run.rt.state.active_id().unwrap();
    let shown = (run.rt.find("crumb:").is_some(), run.rt.find(&format!("crumb:{PAGE}")).is_none(), run.rt.find(&format!("crumb:{PAGE}/buy-groceries")).is_some());
    run.tap(&format!("crumb-more:{id}"));
    let _ = run.rt.resolve_popup(Some(PAGE));
    run.settle();
    run.check("a deep page's middle crumbs are in a menu that opens them", shown == (true, true, true) && run.rt.state.tab().spec.path == PAGE, format!("{shown:?} {}", run.rt.state.tab().spec.path));
    run.click("Short note", 10);
    run.typed("!");
    run.press("Escape", Key::Escape, NONE);
    run.check("an edit is written", run.file("short-note.md").as_deref() == Some("Short note!"), format!("{:?}", run.file("short-note.md")));
    run.press("Cmd-Z (undo)", Key::Command('z'), CMD);
    let status = run.rt.state.tab().status.clone();
    run.check("Cmd-Z outside a field undoes the last change through the service", run.file("short-note.md").as_deref() == Some("Short note") && run.texts().contains(&"Short note".to_owned()), format!("{:?} status {status:?}", run.file("short-note.md")));
    run.press("Shift-Cmd-Z (redo)", Key::Command('z'), rune::Mods { shift: true, ..CMD });
    run.check("Shift-Cmd-Z redoes it", run.file("short-note.md").as_deref() == Some("Short note!"), format!("{:?} status {:?}", run.file("short-note.md"), run.rt.state.tab().status));

    // Placement: drags and Move to top, through ori-view's rules.
    let row = |run: &Run, text: &str| run.rect(&format!("row:{}", run.uid(text)));
    let target = row(&run, "Plan the desktop client");
    let handle = |run: &Run, text: &str| { let key = format!("handle:{}", run.uid(text)); (key.clone(), run.rt.find(&key).unwrap().0) };
    let (key, x) = handle(&run, "Short note!");
    run.drag(&key, x, target[1] + 3.0);
    let texts = run.texts();
    let (short, plan) = (run.index("Short note!"), run.index("Plan the desktop client"));
    let depth = run.rt.state.tab().lines[short].row.depth;
    run.check("dragging a row's handle reorders it at its depth", short + 1 == plan && depth == 0, format!("depth {depth} rows {texts:?} status {:?}", run.rt.state.tab().status));

    let groceries = row(&run, "Buy groceries");
    let (key, x) = handle(&run, "Last line");
    run.drag(&key, x + 24.0, groceries[1] + groceries[3] + 2.0);
    let path = run.rt.state.tab().lines[run.index("Last line")].row.path.clone();
    run.check("dragging a row under a todo and to the right nests it there", path.contains("buy-groceries/last-line"), format!("{path} status {:?}", run.rt.state.tab().status));

    run.click("Last line", 0);
    run.press("Cmd-Alt-Down (move to bottom)", Key::Down, rune::Mods { alt: true, ..CMD });
    let i = run.index("Last line");
    let last = run.rt.state.tab().lines.iter().rposition(|line| line.row.directory.ends_with("buy-groceries"));
    run.check("Cmd-Alt-Down moves the row to the bottom of its list", last == Some(i) && i > run.index("Eggs"), format!("at {i}, last child at {last:?}, rows {:?} status {:?}", run.texts(), run.rt.state.tab().status));
    run.press("Escape", Key::Escape, NONE);

    run.rt.update(|s, _| s.tab_mut().set_grouping("status"));
    run.settle();
    let groups: Vec<String> = run.rt.state.tab().lines.iter().filter(|line| matches!(line.row.kind, ori_desktop::page::Kind::Group { .. })).map(|line| format!("{:?}", line.row.kind)).collect();
    let trip = row(&run, "Plan the trip");
    let (key, x) = handle(&run, "Call the bank");
    run.drag(&key, x, trip[1] + trip[3] - 3.0);
    let meta = std::fs::read_to_string(format!("/tmp/ori-rune-spike-{}/my/{PAGE}/call-the-bank/.ori.json", run.port)).unwrap_or_default();
    run.check("dragging a todo into another status group sets that status", meta.contains("\"active\""), format!("rows {:?} meta {:?} groups {groups:?} status {:?}", run.rt.state.tab().lines.iter().map(|line| (line.row.text.clone(), line.row.depth)).collect::<Vec<_>>(), meta.lines().find(|line| line.contains("status")), run.rt.state.tab().status));

    fields(&mut run);
    header(&mut run);
    query_texts(&mut run);
    view_editing(&mut run);
    link_routes(&mut run);
    run.finish();
}

/// Runs a page command as the … menu does; its sheet opens on the next frames.
fn page_command(run: &mut Run, id: &'static str) {
    run.rt.update(|s, _| s.tab_mut().ask_commands(ori_desktop::commands::Targets::default(), false, move |tab, targets, answer| tab.run_command(&targets, id, &answer)));
    run.settle();
}

/// A query's sort and expression from their sheet, the view's filter from the facet sheet and Clear filter, the layer
/// commands, a heading's fold, and zooming into its section from its marker with Up and Back.
fn view_editing(run: &mut Run) {
    let item = |run: &Run| run.rt.state.tab().header.item["frontmatter"].clone();
    page_command(run, "view.sort.add");
    run.rt.update(|s, _| s.sheet_edit(0).replace_text("title".to_owned()));
    run.tap("query-save");
    run.settle();
    run.check("Add sort on a query saves its sort", item(run)["sort"] == "title" && run.rt.state.sheet.is_none(), format!("{}", item(run)));
    page_command(run, "query.expression");
    run.rt.update(|s, _| s.sheet_edit(0).replace_text("type:todo".to_owned()));
    run.tap("query-save");
    run.settle();
    run.check("Edit expression saves the query", item(run)["query"] == "type:todo", format!("{}", item(run)));

    run.rt.update(|s, _| s.tab_mut().open(PAGE));
    run.settle();
    let settings = |run: &Run| serde_json::from_str::<serde_json::Value>(&std::fs::read_to_string(format!("/tmp/ori-rune-spike-{}/my/.ori/settings.json", run.port)).unwrap_or_default()).unwrap_or_default();
    page_command(run, "view.filter");
    run.rt.update(|s, _| s.sheet_edit(0).replace_text("type:todo".to_owned()));
    run.settle();
    run.tap("facet-hide:type:todo");
    run.tap("facet-apply");
    run.settle();
    let folded = run.rt.state.tab().lines.iter().any(|line| matches!(line.row.kind, Kind::Filtered { .. }));
    run.check("Filter… hides a facet; the page folds what it filters", settings(run)["filter"].as_str().is_some_and(|filter| filter.split(' ').any(|token| token == "-type:todo")) && folded && !run.texts().contains(&"Call the bank".to_owned()), format!("{} rows {:?}", settings(run)["filter"], run.rt.state.tab().lines.iter().map(|line| format!("{:?}", line.row.kind).chars().take(40).collect::<String>()).collect::<Vec<_>>()));
    page_command(run, "view.filter-clear");
    run.settle();
    run.check("Clear filter shows them again", settings(run)["filter"] == "" && run.texts().contains(&"Call the bank".to_owned()), format!("{} rows {:?}", settings(run)["filter"], run.texts()));

    let milk = |run: &Run| run.texts().contains(&"Eggs".to_owned());
    page_command(run, "view.expand-all");
    let expanded = milk(run);
    page_command(run, "view.collapse-all");
    let collapsed = !milk(run) && run.rt.state.tab().spec.expanded.is_empty();
    page_command(run, "view.expand-to-layers.1");
    run.check("Expand all, Collapse all and Show 1 layer open and close the page's folders and todos", expanded && collapsed && milk(run), format!("{expanded} {collapsed} {:?}", run.texts()));

    let heading = run.uid("Section!");
    let below = run.texts().len();
    run.rt.update(|s, _| { let tab = s.tab_mut(); if let Some(i) = tab.index_of_uid(heading) { tab.toggle_expanded(i) } });
    run.settle();
    let folded = run.texts().len() == 1;
    run.rt.update(|s, _| { let tab = s.tab_mut(); if let Some(i) = tab.index_of_uid(heading) { tab.toggle_expanded(i) } });
    run.settle();
    run.check("a heading folds and unfolds its section", folded && run.texts().len() == below, format!("{folded} {:?}", run.texts()));

    run.tap(&format!("marker:{heading}"));
    run.settle();
    let zoomed = run.rt.state.tab().spec.zoom.len() == 1 && !run.texts().contains(&"Section!".to_owned()) && run.texts().contains(&"Short note!".to_owned()) && run.rt.find("crumb-zoom:0").is_some();
    let after_tap = format!("{} {:?} {:?}", run.rt.state.tab().spec.path, run.rt.state.tab().spec.zoom, run.texts());
    run.rt.update(|s, _| s.tab_mut().go_up());
    run.settle();
    let up = run.rt.state.tab().spec.zoom.is_empty() && run.rt.state.tab().spec.path == PAGE && run.texts().contains(&"Section!".to_owned());
    run.rt.update(|s, _| s.tab_mut().go_back());
    run.settle();
    run.check("the heading's marker zooms into its section; Up leaves it and Back returns", zoomed && up && run.rt.state.tab().spec.zoom.len() == 1, format!("{zoomed} {up} after the tap {after_tap}; now {:?} {:?}", run.rt.state.tab().spec.zoom, run.texts()));
}

/// Drags into an expanded row's children on a query page, which otherwise drags along one flat order, and drags from one pane
/// to another: one row, then a selected run, which keeps its order.
fn drags_into_children(run: &mut Run) {
    let groceries = format!("{PAGE}/buy-groceries");
    let path = groceries.clone();
    run.rt.update(|s, _| s.tab_mut().write("write", move |worker| worker.client.call("/todo/update", serde_json::json!({ "path": path, "patch": { "status": "active" } }))));
    run.rt.update(|s, _| s.tab_mut().open("drawer/today"));
    run.settle();
    let uid = run.uid("Buy groceries");
    run.tap(&format!("disclose:{uid}"));
    let row = |run: &Run, text: &str| run.rect(&format!("row:{}", run.uid(text)));
    let handle = |run: &Run, text: &str| { let key = format!("handle:{}", run.uid(text)); (key.clone(), run.rt.find(&key).unwrap().0) };
    let path_of = |run: &Run, text: &str| run.rt.state.tab().lines[run.index(text)].row.path.clone();
    let eggs = row(run, "Eggs");
    let (key, x) = handle(run, "Christmas shopping");
    run.drag(&key, x, eggs[1] + 3.0);
    let (moved, milk, eggs) = (run.index("Christmas shopping"), run.index("Milk"), run.index("Eggs"));
    run.check("on a query page a text dragged among an expanded result's children moves there", path_of(run, "Christmas shopping").starts_with(&format!("{groceries}/")) && milk < moved && moved + 1 == eggs, format!("{} rows {:?} status {:?}", path_of(run, "Christmas shopping"), run.texts(), run.rt.state.tab().status));

    run.click("Maybe", 0);
    run.press("Escape", Key::Escape, NONE);
    run.press("Shift-Down", Key::Down, rune::Mods { shift: true, ..NONE });
    let milk = row(run, "Milk");
    let (key, x) = handle(run, "Maybe");
    run.drag(&key, x, milk[1] + 3.0);
    let (maybe, milk) = (run.index("Maybe"), run.index("Milk"));
    let spacer = run.rt.state.tab().lines[maybe + 1].row.path.clone();
    run.check("a selected run of texts dragged there moves together, in order", path_of(run, "Maybe").starts_with(&format!("{groceries}/")) && spacer.starts_with(&format!("{groceries}/")) && maybe + 2 == milk, format!("{} then {spacer} rows {:?} status {:?}", path_of(run, "Maybe"), run.texts(), run.rt.state.tab().status));

    // Two panes: the page on the left, Buy groceries on the right.
    run.rt.update(|s, _| s.tab_mut().open(PAGE));
    run.settle();
    let left = run.rt.state.active_id().unwrap();
    run.press("Escape", Key::Escape, NONE);
    run.rt.update(|s, _| s.split(ori_desktop::panes::Edge::Right));
    run.settle();
    let right = run.rt.state.active_id().unwrap();
    run.rt.update(|s, _| s.tab_mut().open(&groceries));
    run.settle();
    let line = |run: &Run, tab: u64, text: &str| run.rt.state.tabs[&tab].lines.iter().find(|line| line.edit.text == text).map(|line| (line.uid, line.row.path.clone())).unwrap_or_else(|| panic!("no row {text:?} in {} {:?}", run.rt.state.tabs[&tab].spec.path, run.rt.state.tabs[&tab].lines.iter().map(|line| &line.edit.text).collect::<Vec<_>>()));
    let rows = |run: &Run, tab: u64| run.rt.state.tabs[&tab].lines.iter().map(|line| line.edit.text.clone()).collect::<Vec<_>>();
    let drag_across = |run: &mut Run, text: &str, before: &str| {
        let key = format!("handle:{}", line(run, left, text).0);
        let target = run.rect(&format!("row:{}", line(run, right, before).0));
        run.drag(&key, target[0] + 40.0, target[1] + 3.0);
    };
    drag_across(run, "Short note", "Eggs");
    let shown = rows(run, right);
    let at = |text: &str| shown.iter().position(|shown| shown == text);
    run.check("a row dragged to another pane's page moves there, where it was dropped", line(run, right, "Short note").1.starts_with(&format!("{groceries}/")) && at("Short note").zip(at("Eggs")).is_some_and(|(note, eggs)| note + 1 == eggs) && !rows(run, left).contains(&"Short note".to_owned()), format!("right {shown:?} left {:?} status {:?}", rows(run, left), run.rt.state.tabs[&right].status));

    run.rt.update(|s, _| s.focus_tab(left));
    run.click("Plan the desktop client", 0);
    run.press("Escape", Key::Escape, NONE);
    run.press("Shift-Down", Key::Down, rune::Mods { shift: true, ..NONE });
    let second = run.rt.state.tab().lines[run.index("Plan the desktop client") + 1].edit.text.clone();
    drag_across(run, "Plan the desktop client", "Milk");
    let shown = rows(run, right);
    let at = |text: &str| shown.iter().position(|shown| shown == text);
    run.check("a selected run dragged to another pane moves together, in order", at("Plan the desktop client").zip(at(&second)).zip(at("Milk")).is_some_and(|((first, next), milk)| first + 1 == next && next + 1 == milk), format!("{second:?} right {shown:?} status {:?}", run.rt.state.tabs[&right].status));
}

/// A query's own texts show as their text, as Today's do on the web: a heading, a text, a blank spacer, then its results.
fn query_texts(run: &mut Run) {
    run.rt.update(|s, _| s.tab_mut().open("drawer/today"));
    run.settle();
    let rows: Vec<(String, Kind)> = run.rt.state.tab().lines.iter().map(|line| (line.edit.text.clone(), line.row.kind.clone())).collect();
    let text = |shown: &str, level: Option<usize>| rows.iter().any(|(text, kind)| text == shown && *kind == Kind::Text { heading: level, as_file: false });
    let result = rows.iter().any(|(text, kind)| text == "Plan the trip" && matches!(kind, Kind::Item { .. }));
    run.check("a query's content texts show as text, blanks as spacers, above its results", text("Maybe", Some(2)) && text("Christmas shopping", None) && text("", None) && result, format!("{rows:?}"));

    // `n` puts the draft where its todo is saved, above the results, and it does not move when it commits.
    run.typed("n");
    run.settle();
    let drafted = run.rt.state.tab().lines.iter().position(|line| line.row.is_draft());
    run.typed("Zed thing");
    run.press("Enter", Key::Enter, NONE);
    let saved = run.rt.state.tab().lines.iter().position(|line| line.edit.text == "Zed thing");
    run.press("Escape", Key::Escape, NONE);
    run.check("n on a query page puts the draft above its results, where its todo is saved", drafted == Some(0) && saved == Some(0), format!("draft {drafted:?} saved {saved:?} rows {:?}", run.texts()));

    // A todo another device writes reaches the open query through the change feed, as Tide delivers it, and leaves it when it is done there.
    // Only over the server: the scratch server has a feed of its own (`scratch-server.ts`), a scratch folder in process has no Tide.
    if !std::env::var("ORI_DESKTOP_WORKSPACE").is_ok_and(|workspace| workspace.starts_with("http")) { return; }
    let folder = format!("/tmp/ori-rune-spike-{}/my/{PAGE}/water-the-plants", run.port);
    let write = |status: &str| {
        std::fs::create_dir_all(&folder).unwrap();
        std::fs::write(format!("{folder}/.ori.json"), format!(r#"{{"type": "todo", "status": "{status}", "title": "Water the plants", "id": "5f0c2d6e-0d4b-4c43-9d0e-1b7a3c9e2f10"}}"#)).unwrap();
    };
    let shown = |run: &Run| run.texts().iter().any(|text| text == "Water the plants");
    write("active");
    let arrived = wait(run, 5.0, shown);
    run.check("a todo changed on disk joins the open query", shown(run), format!("after {arrived:.0} ms, rows {:?}", run.texts()));
    write("done");
    let left = wait(run, 5.0, |run| !shown(run));
    run.check("a todo finished on disk leaves the open query", !shown(run), format!("after {left:.0} ms, rows {:?}", run.texts()));
}

/// Draws frames until `done` or `seconds` pass, and says how many milliseconds it took.
fn wait(run: &mut Run, seconds: f64, done: impl Fn(&Run) -> bool) -> f64 {
    let start = std::time::Instant::now();
    while start.elapsed().as_secs_f64() < seconds && !done(run) {
        std::thread::sleep(std::time::Duration::from_millis(20));
        run.rt.frame(1.0 / 60.0);
    }
    start.elapsed().as_secs_f64() * 1000.0
}

/// The page header and the sidebar's New item: a heading's marker stays out of its field and in its file, the header's
/// checkbox completes the todo, and its title renames it.
fn header(run: &mut Run) {
    run.rt.update(|s, _| s.tab_mut().open(PAGE));
    run.settle();
    run.tap("new-item");
    run.typed("## Section");
    run.press("Escape (leave the new row)", Key::Escape, NONE);
    run.settle();
    let line = run.rt.state.tab().lines.iter().find(|line| line.edit.text == "Section").map(|line| (line.row.kind.clone(), line.row.path.clone()));
    let path = line.as_ref().map(|(_, path)| path.clone()).unwrap_or_default();
    let written = |run: &Run| std::fs::read_to_string(format!("/tmp/ori-rune-spike-{}/my/{path}", run.port)).unwrap_or_default();
    run.check("New item types a row at the top; a heading shows without its marker", matches!(line, Some((Kind::Text { heading: Some(2), .. }, _))) && written(run).trim_end() == "## Section", format!("{line:?} {:?}", written(run)));
    run.click("Section", 7);
    run.typed("!");
    run.press("Escape (save the heading)", Key::Escape, NONE);
    run.check("an edited heading keeps its marker in the file", written(run).trim_end() == "## Section!", format!("{:?}", written(run)));

    let groceries = format!("{PAGE}/buy-groceries");
    run.rt.update(|s, _| s.tab_mut().open(&groceries));
    run.settle();
    run.tap("header-check");
    let status = run.rt.state.tab().header.item["frontmatter"]["status"].clone();
    run.check("the header's checkbox completes the todo", status == "done", format!("{status}"));

    let id = run.rt.state.active_id().unwrap();
    run.tap(&format!("title:{id}"));
    run.rt.update(|s, _| s.tab_mut().title.replace_text("Buy food".to_owned()));
    run.press("Enter (rename)", Key::Enter, NONE);
    run.settle();
    let tab = run.rt.state.tab();
    let (title, shown, crumb) = (tab.header.item["title"].clone(), tab.title.text.clone(), tab.conn.title_of(&tab.spec.path));
    run.check("the header's title renames the item", title == "Buy food" && shown == "Buy food" && crumb == "Buy food", format!("{title} {shown:?} {crumb:?}"));

    // Settings writes the workspace's settings; favourites added there show in the sidebar, where a favourite moves and goes.
    let settings = |run: &Run| std::fs::read_to_string(format!("/tmp/ori-rune-spike-{}/my/.ori/settings.json", run.port)).unwrap_or_default();
    run.tap("settings");
    run.rt.update(|s, _| if let Some(ori_desktop::sheets::Sheet::Settings(form)) = &mut s.sheet { form.edits[1].replace_text(PAGE.to_owned()) });
    run.tap("settings-save");
    run.check("Settings saves a destination", settings(run).contains(&format!("\"todoParent\": \"{PAGE}\"")) && run.rt.state.sheet.is_none(), settings(run));
    run.rt.update(|s, _| { let id = s.active_id().unwrap(); s.act(id, |tab| tab.save_favourites(vec![PAGE.to_owned(), groceries.clone()])); });
    run.settle();
    run.rt.update(|s, _| { let id = s.active_id().unwrap(); s.act(id, |tab| tab.shift_favourite(PAGE, 1)); });
    run.settle();
    run.tap(&format!("unfav:{PAGE}"));
    let written = serde_json::from_str::<serde_json::Value>(&settings(run)).map(|settings| settings["favourites"].clone()).unwrap_or_default();
    let icons = run.rt.state.home.as_ref().unwrap().favourite_items.borrow().contains_key(&groceries);
    run.check("a favourite moves down and × removes it; each has its item for its icon", written == serde_json::json!([groceries]) && icons, format!("{written} items {icons}"));
}

/// Field editing on a todo's page and in an expanded todo's field rows, through `/todo/update`.
fn fields(run: &mut Run) {
    let groceries = format!("{PAGE}/buy-groceries");
    let id = run.rt.state.active_id().unwrap();
    let front = |run: &Run| run.rt.state.tab().header.item["frontmatter"].clone();
    let shown = |run: &Run, name: &str| run.rt.state.tab().header.fields.iter().find_map(|field| match &field.kind { Kind::Field { name: n, value, .. } if n == name => Some(value.clone()), _ => None });
    run.rt.update(|s, _| s.tab_mut().open(&groceries));
    run.settle();

    run.tap(&format!("fv:{id}:field:{groceries}:status"));
    let offered: Vec<String> = run.rt.popup_menu().map(|menu| menu.entries().iter().filter_map(|entry| match entry { rune::PopupEntry::Item(item) => Some(item.title().to_owned()), _ => None }).collect()).unwrap_or_default();
    let _ = run.rt.resolve_popup(Some("active"));
    run.settle();
    run.check("the header's status field picks a status from a menu", front(run)["status"] == "active" && shown(run, "status").as_deref() == Some("In progress"), format!("offered {offered:?}, {} status {:?}", front(run)["status"], run.rt.state.tab().status));

    run.rt.update(|s, _| s.tab_mut().add_field("next"));
    run.settle();
    let editing = run.rt.state.tab().editor.as_ref().map(|editor| (editor.name.clone(), editor.edits[0].focused));
    run.typed("Call the shop");
    run.press("Enter (save the field)", Key::Enter, NONE);
    run.check("Add field opens an editor in place; Enter saves it", front(run)["next"] == "Call the shop" && shown(run, "next").as_deref() == Some("Call the shop") && run.rt.state.tab().editor.is_none(), format!("editing {editing:?}, next {} status {:?}", front(run)["next"], run.rt.state.tab().status));

    let key = format!("field:{groceries}:next");
    run.tap(&format!("fv:{id}:{key}"));
    run.rt.update(|s, _| { s.tab_mut().editor.as_mut().unwrap().edits[0].replace_text(String::new()); });
    run.typed("Ignore this");
    run.press("Escape (drop the edit)", Key::Escape, NONE);
    run.check("Escape drops an edit", front(run)["next"] == "Call the shop", format!("{}", front(run)["next"]));

    run.rt.update(|s, _| s.tab_mut().add_field("schedule"));
    run.settle();
    run.typed("tomorrow");
    run.tap("schedule-save");
    let tomorrow = (chrono::Local::now() + chrono::Duration::days(1)).format("%Y-%m-%d").to_string();
    run.check("Add field's Schedule opens the schedule sheet; a typed date saves, read as the web reads it", front(run)["schedule"]["by"] == tomorrow.as_str(), format!("{} status {:?}", front(run)["schedule"], run.rt.state.tab().status));

    run.tap(&format!("clear:{id}:{key}"));
    run.check("× clears a field", front(run)["next"].is_null() && shown(run, "next").is_none(), format!("{} status {:?}", front(run)["next"], run.rt.state.tab().status));

    run.tap(&format!("crumb:{PAGE}"));
    run.rt.update(|s, _| s.tab_mut().set_grouping("none"));
    run.settle();
    let opened = groceries.clone();
    run.rt.update(move |s, _| { let tab = s.tab_mut(); if !tab.item_metadata_open(&opened, true) { tab.toggle_item_metadata(&opened, true); } });
    run.settle();
    let status_row = run.rt.state.tab().lines.iter().find(|line| matches!(&line.row.kind, Kind::Field { name, item, .. } if name == "status" && item["path"] == groceries.as_str())).map(|line| line.row.key.clone());
    run.check("an expanded todo shows its fields as rows", status_row.is_some(), format!("{:?}", run.rt.state.tab().lines.iter().map(|line| line.row.key.clone()).collect::<Vec<_>>()));
    if let Some(key) = status_row {
        run.tap(&format!("fv:{id}:{key}"));
        let _ = run.rt.resolve_popup(Some("backlog"));
        run.settle();
        let meta = std::fs::read_to_string(format!("/tmp/ori-rune-spike-{}/my/{groceries}/.ori.json", run.port)).unwrap_or_default();
        run.check("a field row sets the status of its todo", meta.contains("\"backlog\""), format!("{:?}", meta.lines().find(|line| line.contains("status"))));
    }
}

/// `.` and Enter on a symlink row open the target through the link, so the crumbs show where the link lives and Up returns there; Where it lives and the Location link open it at its own path.
fn link_routes(run: &mut Run) {
    const LINKS: &str = "drawer/commands";
    const TARGET: &str = "drawer/html-demo";
    let on_link = |run: &mut Run| {
        run.rt.update(|s, _| s.tab_mut().open(LINKS));
        run.settle();
        let i = run.index("html-demo");
        run.rt.update(|s, _| s.tab_mut().cursor = Some(i));
    };
    let labels = |run: &Run| run.rt.state.tab().spec.levels().into_iter().map(|level| level.label).collect::<Vec<_>>();

    on_link(run);
    run.typed(".");
    let (path, shown) = (run.rt.state.tab().spec.path.clone(), labels(run));
    let (link_crumb, target_crumb) = (run.rt.find(&format!("crumb:{LINKS}")).is_some(), run.rt.find(&format!("crumb:{TARGET}")).is_some());
    run.check("`.` on a symlink opens the target through the link: its crumbs name the link's place", path == TARGET && shown == ["drawer", "commands", "html-demo"] && link_crumb && target_crumb, format!("{path} {shown:?} {link_crumb} {target_crumb}"));
    run.rt.update(|s, _| s.tab_mut().open_physical(TARGET));
    run.settle();
    let (path, shown) = (run.rt.state.tab().spec.path.clone(), labels(run));
    run.check("Where it lives reopens the page without the route through the link", path == TARGET && shown == ["drawer", "html-demo"], format!("{path} {shown:?}"));
    on_link(run);
    run.typed(".");
    run.rt.update(|s, _| s.tab_mut().go_up());
    run.settle();
    run.check("Up from a page opened through a symlink returns to the link's folder", run.rt.state.tab().spec.path == LINKS, run.rt.state.tab().spec.path.clone());

    on_link(run);
    run.press("Enter", Key::Enter, NONE);
    let (path, shown) = (run.rt.state.tab().spec.path.clone(), labels(run));
    run.check("Enter on a symlink opens the target through the link", path == TARGET && shown == ["drawer", "commands", "html-demo"], format!("{path} {shown:?}"));
    run.rt.update(|s, _| s.tab_mut().go_up());
    run.settle();
    run.check("Up from a page opened with Enter returns to the link's folder", run.rt.state.tab().spec.path == LINKS, run.rt.state.tab().spec.path.clone());
}
