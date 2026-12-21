//! Drawing: the workspace picker, or the sidebar (workspace, search, favourites) beside the panes. Each pane has a tab strip
//! over its active tab's page (toolbar with Back, Forward and the breadcrumbs, the header with the item's fields, and the rows
//! `ori-view` built). The palette draws over everything.

use crate::app::{State, TabDrop, split_key};
use crate::board;
use crate::drag::{Bar, INDENT};
use crate::fields;
use crate::look::{self, GLYPH_GAP, GLYPH_W, GUTTER, Look, ROW_H};
use crate::markdown;
use crate::outline::{Nav, field_keys};
use crate::page::{Kind, Row, Todo};
use crate::panes::{Axis, Edge, Node, Pane, TabId};
use crate::tab::{Line, Open, Tab};
use crate::workspace::{self, Choice};
use ori_view::{Action, Component, Node as Part, Place};
use ori_view::markdown::Scope;
use rune::tok::type_;
use rune::{Color, Cursor, Cx, El, GrowthSpec, Icon, PointerButton, PointerEvent, PointerPress, PopupItem, PopupMenu, ScrollSpec, Tx, col, el, icon, row, text, text_input};
use std::borrow::Cow;
use std::rc::Rc;

const STRIP: f32 = look::STRIP_H;

/// A quiet text button: dim 12 px text that a hover tints, as web's crumbs and secondary buttons.
pub fn button(label: impl Into<String>, t: &Look, enabled: bool) -> El {
    text(label.into()).font(look::SMALL).color(if enabled { t.text_secondary } else { t.faint }).px(6.0).py(3.0).radius(5.0).hover_fill(t.hover)
}

/// A 28 px square icon button in a toolbar or the sidebar, dim until a hover.
fn icon_button(i: &'static Icon, t: &Look) -> El {
    row().size(32.0, 32.0).center().radius(6.0).hover_fill(t.hover).child(icon(i, 18.0).color(t.text_secondary))
}

/// Back or Forward in a toolbar, left of the crumbs: a chevron that is dim and inert at the end of the tab's history. The tooltip names the key.
fn history_button(back: bool, enabled: bool, t: &Look, id: TabId) -> El {
    let (key, name, turn) = if back { ("back", "Back", std::f32::consts::PI) } else { ("forward", "Forward", 0.0) };
    let button = row().key(key).size(28.0, 28.0).center().radius(6.0)
        .child(icon(&look::CHEVRON, 16.0).color(if enabled { t.text_secondary } else { t.faint }).icon_rotation(turn));
    if !enabled { return button; }
    let help = format!("{name} ({})", if back { "⌘[" } else { "⌘]" });
    pressable(button.hover_fill(t.hover).help(help), if back { "nav.back" } else { "nav.forward" }, on(id, move |tab| if back { tab.go_back() } else { tab.go_forward() }))
}

/// A press handler that runs `f` on the tab `id`, which becomes the active tab.
fn on(id: TabId, f: impl Fn(&mut Tab) + 'static) -> impl Fn(&mut State) + 'static {
    move |s: &mut State| { s.act(id, &f); }
}

/// A zero-size child that `--tree` prints as what a press on its parent does (`scripts/parity-trees.ts`): `action:<name>`, or
/// `action:<name>@<key>` for the element with that key when it cannot take children (text). A press that no marker names
/// is not reported.
fn action_marker(name: &str, target: Option<&str>) -> El {
    el().key(target.map_or_else(|| format!("action:{name}"), |key| format!("action:{name}@{key}"))).absolute(0.0, 0.0).size(0.0, 0.0)
}

/// A zero-size child that `--tree` prints as one variant of its parent, for what the parent's key does not say.
fn variant_marker(name: &str, value: &str) -> El { el().key(format!("variant:{name}:{value}")).absolute(0.0, 0.0).size(0.0, 0.0) }

/// `element` runs `handler` when pressed, and the tree reports `action` for it.
fn pressable(element: El, action: &str, handler: impl Fn(&mut State) + 'static) -> El {
    element.child(action_marker(action, None)).on_press(handler)
}

/// `pressable` for a handler that reads the modifier keys.
fn pressable_tx(element: El, action: &str, handler: impl Fn(&mut State, &mut Tx) + 'static) -> El {
    element.child(action_marker(action, None)).on_press_tx(handler)
}

/// `element` whose click another handler takes (a drag that ends where it began), which the tree reports as `action`.
fn marked(element: El, action: &str) -> El { element.child(action_marker(action, None)) }

/// A node's part of the component `name`.
pub(crate) fn part(node: &Part, component: Component) -> Option<&Part> { node.children.iter().find(|child| is(child, component)) }

fn is(node: &Part, component: Component) -> bool { node.component == Some(component) }

/// `element` reporting the variants `names` of `node` to `--tree` (`variant:<name>:<value>` children), as the tree names them.
pub(crate) fn reporting(element: El, node: Option<&Part>, names: &[&str]) -> El {
    let Some(node) = node else { return element };
    names.iter().filter_map(|name| node.variants.get(*name).map(|value| (name, value))).fold(element, |element, (name, value)| element.child(variant_marker(name, value)))
}

/// A row's node as the parity runner reads it from the `component:<uid>:<tag>` key of a marker in the row (`scripts/parity-components.ts`):
/// `|` between the node and its glyph and label, which have no element of their own, `name dimension:value ...` after each.
fn tag(node: &Part) -> String {
    let named = |part: &Part| part.component.iter().flat_map(|component| std::iter::once(component.id().to_owned()).chain(part.variants.iter().map(|(dimension, value)| format!("{dimension}:{value}")))).collect::<Vec<_>>().join(" ");
    let parts = node.children.iter().filter(|part| is(part, Component::Glyph) || is(part, Component::Label));
    std::iter::once(node).chain(parts).map(named).filter(|tag| !tag.is_empty()).collect::<Vec<_>>().join("|")
}

/// The tree's node for a line; an empty one for a continuation Enter opened, until the build that places it.
fn node_of<'a>(tab: &'a Tab, line: &'a Line) -> Cow<'a, Part> {
    tab.node_of(line).map_or_else(|| Cow::Owned(Part::default()), Cow::Borrowed)
}

/// What a press on a part runs, from what the tree says it does.
enum Press { Do(Rc<dyn Fn(&mut Tab)>), Open, Band, Link(String), Add(Option<String>), Drag(Option<String>), Field(bool), Chip(ori_view::Chip), Editor }

/// What a part draws for: the tab and the line it belongs to (0 for the header), the row when it is not the page's own, and the slot that names its controls' keys.
struct At<'a> { id: TabId, uid: u64, row: Option<&'a Row>, slot: String }

/// The desktop's handler for a part: the one place the tree's actions meet `Tab`'s methods. A part whose action it has no handler for gets none, and prints no marker.
fn press(part: &Part, at: &At) -> Option<Press> {
    let uid = at.uid;
    let activate = || Press::Do(Rc::new(move |tab: &mut Tab| if let Some(i) = tab.index_of_uid(uid) { tab.activate(i) }));
    Some(match part.action.as_ref()? {
        Action::CompleteTodo { path } => { let path = path.clone(); Press::Do(Rc::new(move |tab: &mut Tab| if tab.spec.path == path { tab.toggle_page_todo() } else { tab.toggle(uid) })) }
        Action::OpenItem { path } => match part.component? {
            Component::Item => Press::Band,
            Component::OpenControl if at.row.is_some_and(|row| matches!(row.kind, Kind::Text { .. })) => Press::Link(path.clone()),
            Component::Preview => Press::Link(path.clone()),
            _ => Press::Open,
        },
        Action::EditText { .. } => if part.children.iter().any(|child| is(child, Component::Label)) { Press::Editor } else { Press::Band },
        Action::Rename { .. } => Press::Editor,
        Action::Expand { .. } => Press::Do(Rc::new(move |tab: &mut Tab| if let Some(i) = tab.index_of_uid(uid) { tab.toggle_expanded(i) })),
        Action::FoldSection { .. } | Action::CollapseGroup { .. } | Action::RevealFiltered { .. } | Action::ToggleComments { .. } | Action::AddInside { .. } => activate(),
        Action::ToggleMetadata { path, place: Place::Inline } => { let path = path.clone(); Press::Do(Rc::new(move |tab: &mut Tab| tab.toggle_item_metadata(&path))) }
        Action::ToggleMetadata { place: Place::Page, .. } => Press::Do(Rc::new(|tab: &mut Tab| tab.toggle_metadata())),
        Action::InsertBelow { .. } => Press::Add(None),
        Action::AddFieldBeside { key } => Press::Add(Some(key.clone())),
        Action::RowMenu { .. } => Press::Drag(None),
        Action::FieldMenu { key } => Press::Drag(Some(key.clone())),
        Action::StatusMenu { .. } => Press::Field(true),
        Action::EditField { .. } => Press::Field(false),
        Action::OpenChip { .. } => Press::Chip(part.chip.clone()?),
        Action::OpenLocation { path } => { let path = path.clone(); Press::Do(Rc::new(move |tab: &mut Tab| tab.open_physical(&path))) }
        Action::RetryCreate { id } => { let id = id.clone(); Press::Do(Rc::new(move |tab: &mut Tab| tab.retry_create(&id))) }
        Action::AddComment { .. } | Action::ShowMoreLines { .. } => return None,
    })
}

/// A row's drag handle: a press and move carries the row (`drag_start`, `row_drag_to`), and a click without a move opens its menu.
fn row_drag(element: El, id: TabId, uid: u64) -> El {
    element.on_drag(move |s: &mut State, drag: &mut rune::Drag, _: &mut Tx| match drag.phase {
        rune::Phase::Down => { s.act(id, |tab| tab.drag_start(uid)); }
        rune::Phase::Move => { let [x, y] = drag.window_point(); s.row_drag_to(id, drag.dx, x, y) }
        rune::Phase::Up => {
            let clicked = drag.dx.abs() + drag.dy.abs() < 3.0 && !drag.cancelled();
            s.row_drag_end(id, drag.cancelled() || clicked);
            if clicked { s.act(id, |tab| tab.handle_click(uid)); }
        }
    })
}

/// `element` with the handler `press` names.
fn give(element: El, press: Press, at: &At, t: &Look) -> El {
    let (id, uid) = (at.id, at.uid);
    match press {
        Press::Editor => element,
        Press::Do(run) => element.on_press(on(id, move |tab| run(tab))),
        Press::Open => activates(element, id, uid),
        Press::Link(path) => link(element, id, path),
        Press::Band => {
            let element = element.on_press_tx(move |s: &mut State, tx: &mut Tx| {
                let mods = tx.mods();
                if !(mods.shift || mods.cmd || mods.ctrl) { s.act(id, |tab| if let Some(i) = tab.index_of_uid(uid) { tab.activate_with(i, Open::from_mods(mods)) }); }
            });
            if at.row.is_some_and(|row| row.is_container()) { element.on_middle_press(move |s: &mut State, _| { s.act(id, |tab| if let Some(i) = tab.index_of_uid(uid) { tab.activate_with(i, Open::NewTab) }); }) } else { element }
        }
        Press::Add(field) => element.on_press_tx(move |s: &mut State, tx: &mut Tx| {
            let above = tx.mods().alt;
            s.act(id, |tab| match &field { Some(key) => { tab.run_field_command(key, if above { "item.insert-above" } else { "item.insert-below" }); } None => tab.gutter_add(uid, above, true) });
        }),
        Press::Drag(Some(key)) => {
            let slot = at.slot.clone();
            element.on_drag(move |s: &mut State, drag: &mut rune::Drag, _| {
                s.act(id, |tab| match drag.phase {
                    rune::Phase::Down => tab.field_drag_start(&key),
                    rune::Phase::Move => { let [_, y] = drag.window_point(); tab.field_drag_to(y) }
                    rune::Phase::Up => {
                        let clicked = drag.dx.abs() + drag.dy.abs() < 3.0 && !drag.cancelled();
                        tab.field_drag_end(drag.cancelled() || clicked);
                        if clicked { tab.open_field_menu(&key, format!("handle:{slot}")); }
                    }
                });
            })
        }
        Press::Drag(None) => row_drag(element, id, uid),
        Press::Field(menu) => {
            let Some(Row { key, kind: Kind::Field { name, item, .. }, .. }) = at.row else { return element };
            let (key, name, item, anchor) = (key.clone(), name.clone(), item.clone(), format!("fv:{id}:{key}"));
            element.on_press_tx(move |s: &mut State, tx: &mut Tx| {
                if menu {
                    let current = item["frontmatter"]["status"].as_str().unwrap_or("ready").to_owned();
                    status_menu(s, id, &key, item["path"].as_str().unwrap_or_default(), &current, &anchor, tx);
                } else if name == "assignee" && fields::assignee_uri(&item).is_some() {
                    s.act(id, |tab| tab.open_assignee(&item));
                } else {
                    s.act(id, |tab| tab.edit_field(&key, &name, &item));
                    s.follow_commands(tx);
                }
            })
        }
        Press::Chip(chip) => {
            let Some(action) = chip.action.clone() else { return element };
            let target = match action {
                ori_view::ChipAction::Url { url } | ori_view::ChipAction::Agent { url } => url,
                ori_view::ChipAction::Link { field } => at.row.and_then(Row::item).map_or("", |item| item[field.as_str()]["uri"].as_str().unwrap_or_default()).to_owned(),
            };
            element.hover_fill(t.pressed).on_press(move |s: &mut State| {
                if !target.is_empty() {
                    let _ = std::process::Command::new("open").arg(&target).spawn();
                }
            })
        }
    }
}

/// `element` run by `part`'s handler, with the marker that `--tree` reports its action by; unchanged when the desktop has no handler for it.
fn drawn(element: El, part: &Part, at: &At, t: &Look) -> El {
    let Some(press) = press(part, at) else { return element };
    give(element, press, at, t).child(action_marker(part.action.as_ref().map_or("", Action::verb), None))
}

/// Opens `path` from the tab `id` when pressed: here, Cmd-click in a new tab, Alt-click to the side, middle-click in a new tab.
fn link(element: El, id: TabId, path: String) -> El {
    let middle = path.clone();
    element
        .on_press_tx(move |s: &mut State, tx: &mut Tx| { let how = Open::from_mods(tx.mods()); s.act(id, |tab| tab.open_with(&path, how)); })
        .on_middle_press(move |s: &mut State, _| { s.act(id, |tab| tab.open_with(&middle, Open::NewTab)); })
}

/// A row's press, with the same modifiers as `link` for what the row opens.
/// Draws an editor's raw Markdown styled, and follows its links and task boxes on a press (`markdown.rs`). `path` names the
/// editor for the hit test.
fn markdown_input(input: El, spans: Vec<rune::Span>, styled: &markdown::Styled, id: TabId, field: String, path: String) -> El {
    markdown_presses(input.line_fills(styled.fills.iter().copied()).decorations(spans), id, field, path)
}

/// Rendered Markdown with tables (`markdown::pieces`): each run of text drawn as `shown` draws text, each table by
/// Rune's Markdown with its cells' inline marks and links, scrolling sideways when wider than the page. A link in a cell
/// opens as one in the file `base`. `presses`: the field and the key path of the column this is keyed in, when a press on
/// the text follows its links and task boxes as on the whole document.
pub fn rendered_markdown(pieces: &[markdown::Piece], shown: impl Fn(String) -> El, id: TabId, base: &str, presses: Option<(&str, &str)>, t: &Look) -> El {
    let style = rune_kit::MarkdownStyle::neutral(t.dark).text(t.text).link(t.accent).body_font(look::PROSE)
        .table(t.border, t.hover).table_column_rules(Some(t.border)).table_row_hover(Some(t.row_hover)).table_margin(6.0, 10.0);
    pieces.iter().enumerate().fold(col().w_full(), |column, (i, piece)| column.child(match piece {
        markdown::Piece::Text { start, text, styled } => {
            let element = styled.copies_rendered(shown(text.clone()).key(format!("t{i}")).line_fills(styled.fills.iter().copied()).decorations(styled.spans.clone()), text);
            match presses {
                Some((field, path)) => markdown_presses_at(col().w_full().child(element), id, field.to_owned(), format!("{path}/t{i}"), *start),
                None => element,
            }
        }
        markdown::Piece::Table(source) => {
            let base = base.to_owned();
            rune_kit::Markdown::new(source.clone()).scroll_wide(true).selectable(true)
                .on_link(move |s: &mut State, href| { s.act(id, |tab| tab.open_href(&base, href)); })
                .render(&style).key(format!("table{i}")).w_full().pt(6.0).pb(10.0)
        }
    }))
}

/// Passes a press on styled Markdown at `path` to the tab, which follows a link or checks a task box under it.
fn markdown_presses(element: El, id: TabId, field: String, path: String) -> El {
    markdown_presses_at(element, id, field, path, 0)
}

/// `markdown_presses` for text that starts at byte `start` of the field's text.
fn markdown_presses_at(element: El, id: TabId, field: String, path: String, start: usize) -> El {
    element
        .on_any_press(move |_: &mut State, button: PointerButton, p: PointerEvent, tx: &mut Tx| {
            let middle = button == PointerButton::Middle;
            if !(button == PointerButton::Primary || middle) || p.x < 0.0 || p.y < 0.0 || p.x > p.w || p.y > p.h { return; }
            let (mods, field) = (tx.mods(), field.clone());
            tx.text_offset_at(path.clone(), p.window_x, p.window_y, move |s: &mut State, at, _| {
                if let Some(at) = at { s.act(id, |tab| tab.press_markdown(&field, start + at, mods, middle)); }
            });
        })
}

fn activates(element: El, id: TabId, uid: u64) -> El {
    let press = move |s: &mut State, how: Open| { s.act(id, |tab| if let Some(i) = tab.index_of_uid(uid) { tab.activate_with(i, how) }); };
    element
        .on_press_tx(move |s: &mut State, tx: &mut Tx| if !tx.mods().shift { press(s, Open::from_mods(tx.mods())) })
        .on_middle_press(move |s: &mut State, _| press(s, Open::NewTab))
}

pub fn view(s: &State, cx: &mut Cx<State>) -> El {
    let t = look::look(cx.system_dark());
    s.html.borrow_mut().shown.clear();
    if s.home.is_none() || s.picker.open { sync_pages(s); return picker(s, &t); }
    record_rects(s, cx);
    let lights = cx.chrome_insets().leading;
    let mut window = row().w_full().h_full().fill(t.bg);
    if !s.sidebar_hidden { window = window.child(sidebar(s, &t)); }
    window = window.child(node(s, cx, &t, &s.root, &mut Vec::new(), lights).grow(1.0).shrink().min_w(0.0).h_full());
    let mut root = el().key("window").w_full().h_full().hover_motion_within(rune::Anim::INSTANT, rune::Anim::INSTANT).child(window)
        .on_window_focus(|s: &mut State, focused, _| if focused { s.regained_focus() });
    if let Some(toast) = &s.toast && let Some([_, _, w, h]) = cx.window_layout("window") { root = root.child(toast_view(&toast.text, w, h, &t)); }
    if s.update.as_ref().is_some_and(|update| update.offered()) && let Some([_, _, w, h]) = cx.window_layout("window") { root = root.child(update_toast(w, h, &t)); }
    if s.sheet.is_some() { root = root.child(crate::sheets::sheet(s, &t)); }
    if s.palette.is_some() && let Some([_, _, w, h]) = cx.window_layout("window") { root = root.child(crate::palette::view(s, &t, [w, h])); }
    sync_pages(s);
    if let Some(picker) = s.link_picker_shown() && let Some(caret) = cx.caret(&picker.key) { root = root.child(link_picker(picker, caret, &t)); }
    if let Some(menu) = s.slash_shown() && let Some(caret) = cx.caret(&menu.field) { root = root.child(slash_menu(menu, caret, &t)); }
    root
}

/// Tells the web views where this frame put the running HTML pages. The palette and a tab drag's drop zones draw over
/// the panes, which a web view would cover, so the pages hide while they show.
fn sync_pages(s: &State) {
    let mut plan = s.html.borrow_mut();
    if s.palette.is_some() || s.sheet.is_some() || s.tab_drag.as_ref().is_some_and(|drag| drag.target.is_some()) { plan.shown.clear(); }
    let shown: Vec<TabId> = plan.shown.iter().map(|shown| shown.tab).collect();
    plan.hidden = s.tabs.values().filter(|tab| tab.runs_web() && !shown.contains(&tab.id)).map(|tab| tab.id).collect();
    crate::html::sync(&plan, |id| s.tabs.get(&id).map(|tab| tab.conn.client.clone()), s.waker.lock().unwrap().clone());
}

/// Keeps where the panes, strips, tabs and splits were drawn last frame, for the tab and divider drags.
fn record_rects(s: &State, cx: &mut Cx<State>) {
    let mut rects = s.rects.borrow_mut();
    rects.panes = s.root.panes().iter().filter_map(|pane| cx.window_layout(&format!("pane:{}", pane.id)).map(|rect| (pane.id, rect))).collect();
    rects.strips = s.root.panes().iter().filter_map(|pane| cx.window_layout(&format!("strip:{}", pane.id)).map(|rect| (pane.id, rect))).collect();
    rects.tabs = s.root.tabs().into_iter().filter_map(|id| cx.window_layout(&format!("tab:{id}")).map(|rect| (id, rect))).collect();
    let mut splits = Vec::new();
    collect_splits(&s.root, &mut Vec::new(), &mut splits);
    rects.splits = splits.into_iter().filter_map(|key| cx.window_layout(&key).map(|rect| (key, rect))).collect();
}

fn collect_splits(node: &Node, path: &mut Vec<usize>, keys: &mut Vec<String>) {
    let Node::Split { children, .. } = node else { return };
    keys.push(split_key(path));
    for (i, child) in children.iter().enumerate() {
        path.push(i);
        collect_splits(child, path, keys);
        path.pop();
    }
}

fn picker(s: &State, t: &Look) -> El {
    let mut choices = workspace::known();
    for typed in s.memory.typed() { if !choices.contains(&typed) { choices.push(typed); } }
    let current = s.home.as_ref().map(|conn| conn.choice.clone());
    let mut list = col().gap(4.0).w_full();
    for (i, choice) in choices.into_iter().enumerate() {
        let selected = current.as_ref() == Some(&choice);
        let open = choice.clone();
        list = list.child(
            col().key(format!("choice:{i}")).w_full().px(12.0).py(8.0).radius(8.0).gap(2.0).hover_fill(t.hover)
                .fill(if selected { t.card } else { t.bg })
                .child(text(choice.name().to_owned()).font(type_::TITLE).color(t.text))
                .child(text(choice.place()).font(type_::LABEL).color(t.text_secondary))
                .on_press(move |s: &mut State| s.choose(open.clone(), None)),
        );
    }
    let field = text_input(&s.picker.edit, type_::BODY).key("picker-input").color(t.text).placeholder("A folder (~/my) or a URL", t.text_secondary).grow(1.0).shrink().px(8.0).py(6.0).radius(6.0).border(1.0, t.card_border)
        .on_edit(|s: &mut State| &mut s.picker.edit)
        .on_input_key(|s: &mut State, ev, _| {
            if ev.key != rune::Key::Enter { return false; }
            open_typed(s);
            true
        });
    let mut body = col().w(520.0).gap(14.0)
        .child(text("Open a workspace").font(look::PAGE_TITLE).color(t.text))
        .child(text("A folder on this Mac runs on Ori's Rust engine inside the app. A URL opens an Ori server, such as my-pc or my-server over the tailnet. The workspace opens in the active tab.").font(type_::BODY).color(t.text_secondary))
        .child(list)
        .child(row().w_full().gap(8.0).center_y().child(field).child(button("Open", t, true).key("picker-open").on_press(open_typed)));
    if let Some(error) = &s.picker.error { body = body.child(text(error.clone()).font(type_::LABEL).color(t.danger)); }
    if s.home.is_some() { body = body.child(button("Cancel", t, true).key("picker-cancel").on_press(|s: &mut State| s.picker.open = false)); }
    col().w_full().h_full().fill(t.bg).center().child(body)
}

fn open_typed(s: &mut State) {
    match Choice::parse(&s.picker.edit.text) {
        Some(choice) => s.choose(choice, None),
        None => s.picker.error = Some("Type a folder such as ~/my, or a URL such as https://my-pc.tailc0f1bc.ts.net:8443/api".into()),
    }
}

/// Opens `path` from the active tab, `how`.
fn open_from_active(s: &mut State, path: &str, how: Open) {
    if let Some(id) = s.active_id() { s.open_from(id, path, how); }
}

/// A 27 px sidebar row: an icon in a 30 px lead, then its label.
fn side_row(lead: El, label: El, t: &Look) -> El {
    row().w_full().h(27.0).pr(6.0).radius(6.0).center_y().hover_fill(t.hover).child(row().w(30.0).h_full().center().child(lead)).child(label.grow(1.0).shrink().min_w(0.0))
}

/// Web desktop's sidebar: its toggle (Ctrl-Cmd-S) at the right of the title bar row, whose left the traffic lights take, Search (Cmd-K), which opens the
/// palette, the favourites, and the workspace at the foot, which opens the picker.
fn sidebar(s: &State, t: &Look) -> El {
    let conn = s.home.as_ref().unwrap();
    let header = row().w_full().h(STRIP).pr(8.0).center_y().justify_end().window_drag()
        .child(pressable(icon_button(&look::SIDEBAR, t).key("sidebar-toggle"), "toggle", |s: &mut State| s.toggle_sidebar()));
    let hint = crate::keys::keys("command.open").iter().find(|key| key.contains('+')).map(|key| crate::keys::label(key)).unwrap_or_default();
    let search = side_row(icon(&look::SEARCH, 15.0).color(t.text_secondary), row().center_y().child(text("Search").font(look::BODY).color(t.text_secondary).grow(1.0).shrink().min_w(0.0)).child(text(hint).font(look::SMALL).color(t.faint)), t)
        ;
    let search = pressable(search.key("search"), "search", |s: &mut State| s.open_palette(crate::palette::Mode::Commands));
    let can_add = s.active_tab().is_some_and(|tab| tab.can_add());
    let new_item = side_row(icon(&look::PLUS, 15.0).color(if can_add { t.text_secondary } else { t.faint }), text("New item").font(look::BODY).color(if can_add { t.text_secondary } else { t.faint }), t).key("new-item");
    let new_item = if can_add { pressable(new_item, "create", |s: &mut State| if let Some(id) = s.active_id() { s.act(id, |tab| tab.new_item()); }) } else { new_item };
    let mut side = col().key("sidebar").w(look::SIDEBAR_W).h_full().fill(t.sidebar).border_sides([0.0, 1.0, 0.0, 0.0], t.border)
        .child(header)
        .child(col().w_full().px(10.0).pt(4.0).pb(6.0).gap(2.0).child(search).child(new_item));
    let mut list = col().w_full().px(8.0).grow(1.0).shrink().min_h(0.0);
    {
        list = list.child(text("Favourites").font(look::SECTION).color(t.text_secondary).px(12.0).pt(14.0).pb(6.0));
        let here = s.active_tab().filter(|tab| tab.trash.is_none()).map(|tab| tab.spec.path.clone());
        let today = s.active_tab().map(|tab| tab.spec.today.clone()).unwrap_or_default();
        let favourites = conn.favourites.borrow();
        if favourites.is_empty() { list = list.child(text("Right-click an item to add it").font(look::SMALL).color(t.faint).px(12.0)); }
        for (i, path) in favourites.iter().enumerate() {
            let item = conn.favourite_items.borrow().get(path).cloned();
            // A favourite that is a symlink opens and shows its target, as on the web.
            let opens = item.as_ref().and_then(|item| item["targetPath"].as_str().map(str::to_owned)).unwrap_or_else(|| path.clone());
            let shown_item = item.as_ref().map(|item| if item["target"].is_object() { item["target"].clone() } else { item.clone() });
            let current = here.as_deref() == Some(opens.as_str());
            let title = shown_item.as_ref().map(crate::page::item_text).filter(|title| !title.is_empty()).unwrap_or_else(|| path.rsplit('/').next().unwrap_or(path).to_owned());
            let lead = match &shown_item { Some(item) => item_shape(item, &today, t), None => icon(&look::FILE, 15.0).color(t.text_secondary) };
            let label = text(title.clone()).font(if current { look::STRONG } else { look::BODY }).color(t.text).max_lines(1).truncate();
            let remove = path.clone();
            let close = row().key(format!("unfav:{path}")).size(20.0, 20.0).center().radius(4.0).hover_fill(t.pressed).group_opacity(0.0, 1.0).child(icon(&look::CLOSE, 12.0).color(t.faint))
                .on_press(move |s: &mut State| favourites_act(s, |tab| tab.remove_favourite(&remove)));
            let (open, middle, menu_path) = (opens.clone(), opens, path.clone());
            let last = favourites.len() - 1;
            list = list.child(
                pressable_tx(side_row(lead, label, t).key(format!("fav:{path}")).hover_group_pointer().child(close).fill(if current { t.current } else { t.sidebar }), "item.open", move |s: &mut State, tx: &mut Tx| open_from_active(s, &open, Open::from_mods(tx.mods())))
                    .on_middle_press(move |s: &mut State, _| open_from_active(s, &middle, Open::NewTab))
                    .on_secondary_press(move |s: &mut State, press: PointerPress, tx: &mut Tx| favourite_menu(s, &menu_path, i, last, press, tx)),
            );
        }
    }
    side = side.child(list);
    let in_trash = s.active_tab().is_some_and(|tab| tab.trash.is_some());
    let trash = side_row(icon(&look::TRASH, 15.0).color(t.text_secondary), text("Trash").font(if in_trash { look::STRONG } else { look::BODY }).color(if in_trash { t.text } else { t.text_secondary }), t);
    let trash = pressable(trash.key("trash").fill(if in_trash { t.current } else { t.sidebar }), "item.open", |s: &mut State| if let Some(id) = s.active_id() { s.act(id, |tab| tab.open_trash()); });

    let settings = side_row(icon(&look::SETTINGS, 15.0).color(t.text_secondary), text("Settings").font(look::BODY).color(t.text_secondary), t);
    let settings = pressable(settings.key("settings"), "open", |s: &mut State| s.open_settings());
    side.child(col().w_full().px(10.0).pt(4.0).pb(8.0).gap(2.0).border_sides([1.0, 0.0, 0.0, 0.0], t.border).child(trash).child(settings))
}

/// Runs `f` on the active tab, which saves the favourites for its workspace (the sidebar's).
fn favourites_act(s: &mut State, f: impl FnOnce(&mut Tab)) {
    if let Some(id) = s.active_id() { s.act(id, f); }
}

/// A favourite's menu, as web's: Open, Move up and Move down, and Remove from favourites.
fn favourite_menu(_: &mut State, path: &str, at: usize, last: usize, press: PointerPress, tx: &mut Tx) {
    let mut menu = PopupMenu::new().item(PopupItem::new("open", "Open"));
    if at > 0 || at < last { menu = menu.separator(); }
    if at > 0 { menu = menu.item(PopupItem::new("up", "Move up")); }
    if at < last { menu = menu.item(PopupItem::new("down", "Move down")); }
    menu = menu.separator().item(PopupItem::new("remove", "Remove from favourites"));
    let path = path.to_owned();
    tx.popup_menu(menu, press, move |s: &mut State, picked, _| match picked {
        Some("open") => { let opens = s.home.as_ref().and_then(|conn| conn.favourite_items.borrow().get(&path).and_then(|item| item["targetPath"].as_str().map(str::to_owned))).unwrap_or_else(|| path.clone()); open_from_active(s, &opens, Open::Here) }
        Some("up") => favourites_act(s, |tab| tab.shift_favourite(&path, -1)),
        Some("down") => favourites_act(s, |tab| tab.shift_favourite(&path, 1)),
        Some("remove") => favourites_act(s, |tab| tab.remove_favourite(&path)),
        _ => {}
    });
}

/// The icon a list gives an item, as web's `ItemShape` and `itemIcon`: a todo's checkbox for its state, else its type's icon.
pub(crate) fn item_shape(item: &serde_json::Value, today: &str, t: &Look) -> El {
    if item["type"] == "todo" { return look::todo_box(&Todo::of(item, today), 15.0, t); }
    if let Some(emoji) = item["frontmatter"]["icon"].as_str().map(str::trim).filter(|emoji| !emoji.is_empty()) {
        return row().w(15.0).h(15.0).center().child(text(emoji.to_owned()).font(rune::TextStyle::new(13.5, 400.0)));
    }
    let shape = if item["type"] == "link" { &look::LINK }
        else if crate::page::is_directory(item) { &look::FOLDER }
        else { &look::FILE };
    icon(shape, 15.0).color(t.text_secondary)
}

/// A split draws its children along its axis at their shares, with a divider between each two that resizes them.
fn node(s: &State, cx: &mut Cx<State>, t: &Look, node: &Node, path: &mut Vec<usize>, lights: f32) -> El {
    let (axis, children, sizes) = match node {
        Node::Pane(pane) => return pane_view(s, cx, t, pane, lights),
        Node::Split { axis, children, sizes } => (*axis, children, sizes),
    };
    let mut split = if axis == Axis::Row { row() } else { col() }.key(split_key(path)).w_full().h_full().min_w(0.0).min_h(0.0);
    for (i, child) in children.iter().enumerate() {
        if i > 0 { split = split.child(divider(axis, path.clone(), i - 1, t)); }
        path.push(i);
        let drawn = self::node(s, cx, t, child, path, lights);
        path.pop();
        split = split.child(if axis == Axis::Row { drawn.w(0.0).grow(sizes[i]).min_w(0.0).h_full() } else { drawn.h(0.0).grow(sizes[i]).min_h(0.0).w_full() });
    }
    split
}

fn divider(axis: Axis, path: Vec<usize>, index: usize, t: &Look) -> El {
    let key = format!("divider:{}:{index}", split_key(&path));
    let (hit, line) = if axis == Axis::Row {
        (row().w(5.0).h_full().justify_center().cursor(Cursor::ResizeColumn), el().w(1.0).h_full())
    } else {
        (col().h(5.0).w_full().items_center().justify_center().cursor(Cursor::ResizeRow), el().h(1.0).w_full())
    };
    hit.key(key).child(line.fill(t.separator)).on_drag(move |s: &mut State, drag: &mut rune::Drag, _| match drag.phase {
        rune::Phase::Down => s.resize_start(path.clone(), index),
        rune::Phase::Move => s.resize_to(drag.dx, drag.dy),
        rune::Phase::Up => s.resize_end(),
    })
}

/// `lights` is the room the window's traffic lights take at its top left, which the first pane's strip keeps clear of.
fn pane_view(s: &State, cx: &mut Cx<State>, t: &Look, pane: &Pane, lights: f32) -> El {
    let content = match pane.active_tab().and_then(|id| s.tabs.get(&id)) {
        Some(tab) => page(s, tab, pane.id == s.active, cx, t),
        None => col().w_full().grow(1.0).center().gap(6.0)
            .child(text("No open tabs").font(look::STRONG).color(t.text_secondary))
            .child(text("⌘T opens a new tab, ⌘P goes to a page").font(look::SMALL).color(t.text_secondary)),
    };
    let mut view = col().key(format!("pane:{}", pane.id)).w_full().h_full().min_w(0.0).min_h(0.0).child(tab_strip(s, t, pane, lights)).child(content);
    let target = s.tab_drag.as_ref().and_then(|drag| drag.target);
    let rect = s.rects.borrow().panes.iter().find(|(id, _)| *id == pane.id).map(|(_, rect)| *rect);
    if let (Some(TabDrop::Edge { pane: over, edge }), Some([_, _, w, h])) = (target, rect) && over == pane.id {
        let body = h - STRIP;
        let (x, y, zw, zh) = match edge {
            Edge::Left => (0.0, STRIP, w / 2.0, body),
            Edge::Right => (w / 2.0, STRIP, w / 2.0, body),
            Edge::Top => (0.0, STRIP, w, body / 2.0),
            Edge::Bottom => (0.0, STRIP + body / 2.0, w, body / 2.0),
        };
        view = view.child(el().key("drop-zone").absolute(x, y).size(zw, zh).fill(t.accent.alpha(0.14)).border(1.5, t.accent).radius(6.0));
    }
    view
}

/// The title bar row, as Obsidian's: with the sidebar hidden the first pane's strip starts after the traffic lights and the
/// sidebar toggle. PA-51: the native Mac app draws its window's title bar itself: with the sidebar open, the traffic lights and the
/// sidebar toggle share the sidebar's top row and the first pane's tab strip begins at the main area's left edge; web desktop has the
/// toggle in the sidebar header and the breadcrumb row. Reason: only a native window has traffic lights to keep clear of. A strip along the window's top edge drags the window by its empty stretches.
fn tab_strip(s: &State, t: &Look, pane: &Pane, lights: f32) -> El {
    let pane_id = pane.id;
    let first = s.root.panes().first().is_some_and(|first| first.id == pane.id);
    let on_top = s.root.on_top(pane.id);
    let mut tabs = row().items_end().grow(1.0).shrink().min_w(0.0).h(STRIP - 4.0);
    let marker = match s.tab_drag.as_ref().and_then(|drag| drag.target) { Some(TabDrop::Strip { pane: over, index }) if over == pane.id => Some(index), _ => None };
    let bar = || el().key("tab-marker").w(2.0).h(22.0).radius(1.0).fill(t.accent).self_center();
    let open = |i: usize| i == pane.active;
    for (i, id) in pane.tabs.iter().copied().enumerate() {
        if marker == Some(i) { tabs = tabs.child(bar()); }
        let Some(tab) = s.tabs.get(&id) else { continue };
        tabs = tabs.child(tab_button(s, t, tab, open(i), pane.id == s.active));
        if !open(i) && !open(i + 1) { tabs = tabs.child(el().w(1.0).h(14.0).fill(t.border).self_center()); }
    }
    if marker == Some(pane.tabs.len()) { tabs = tabs.child(bar()); }
    let small = |i: &'static Icon, size: f32| row().size(18.0, 18.0).center().radius(4.0).hover_fill(t.hover).child(icon(i, size).color(t.text_secondary));
    tabs = tabs.child(row().pl(4.0).self_center().child(pressable(small(&look::PLUS, 14.0).key("new-tab"), "create", move |s: &mut State| { s.active = pane_id; s.new_tab(); })));
    let at_right = s.root.on_top(pane.id) && s.root.on_right(pane.id);
    let mut strip = row().key(format!("strip:{}", pane.id)).w_full().h(STRIP).pl(if first && s.sidebar_hidden { lights + 6.0 } else { 6.0 }).pr(4.0).gap(4.0).items_end().fill(t.sidebar)
        .child(el().absolute(0.0, STRIP - 1.0).h(1.0).w_full().fill(t.border));
    if on_top { strip = strip.window_drag(); }
    if first && s.sidebar_hidden { strip = strip.child(pressable(icon_button(&look::SIDEBAR, t).key("sidebar-toggle").self_center(), "toggle", |s: &mut State| s.toggle_sidebar())); }
    strip = strip.child(tabs);
    if at_right { strip = strip.child(sync_dot(s, t)); }
    strip
}

/// The sync dot's room at the end of the strip along the window's top right: always taken, so the dot showing or not moves
/// nothing. The dot is 6 px, amber while the app catches up and red when it cannot reach the workspace; its tooltip says which.
fn sync_dot(s: &State, t: &Look) -> El {
    let room = row().key("sync-dot").size(14.0, 14.0).self_center().center();
    let Some((dot, help)) = &s.sync_dot else { return room };
    let color = match dot { crate::sync::Dot::Catching => t.catching, crate::sync::Dot::Unreachable => t.danger.alpha(0.75) };
    room.help(help.clone()).child(el().key("sync-dot:shown").size(6.0, 6.0).radius(3.0).fill(color))
}

/// An Obsidian tab: the open one has the page's colour with a hairline on its top and sides, covering the strip's line so it joins the page; the others are bare on the strip. In a split, the other pane's open tab has dimmer text.
fn tab_button(s: &State, t: &Look, tab: &Tab, shown: bool, active_pane: bool) -> El {
    let id = tab.id;
    let dragging = s.tab_drag.as_ref().is_some_and(|drag| drag.tab == id && drag.target.is_some());
    let mut button = row().key(format!("tab:{id}")).h(STRIP - 4.0).pl(10.0).pr(if tab.pinned { 10.0 } else { 4.0 }).gap(4.0).corners([6.0, 6.0, 0.0, 0.0]).center_y().shrink().min_w(if tab.pinned { 40.0 } else { 70.0 }).max_w(if tab.pinned { 120.0 } else { 170.0 })
        .hover_group_pointer().fill(if shown { t.bg } else { t.sidebar }).hover_fill(if shown { t.bg } else { t.hover })
        .opacity(if dragging { 0.5 } else { 1.0 });
    if shown { button = button.border_sides([1.0, 1.0, 0.0, 1.0], t.border); }
    if tab.pinned { button = button.child(el().size(6.0, 6.0).radius(3.0).fill(t.accent)); }
    let busy = tab.slow;
    button = button.child(text(tab.title()).font(look::SMALL).color(if shown && active_pane { t.text } else { t.text_secondary }).max_lines(1).truncate().grow(1.0).shrink().min_w(0.0));
    if busy { button = button.child(text("•").font(look::SMALL).color(t.text_secondary)); }
    if !tab.pinned {
        let close = row().key(format!("close:{id}")).size(18.0, 18.0).center().radius(4.0).hover_fill(t.hover).child(icon(&look::CLOSE, 12.0).color(t.text_secondary));
        button = button.child(pressable(if shown { close } else { close.group_opacity(0.0, 1.0) }, "close", move |s: &mut State| s.close_tab(id)));
    }
    marked(button, "select")
        .on_drag(move |s: &mut State, drag: &mut rune::Drag, _| match drag.phase {
            rune::Phase::Down => s.tab_drag_start(id),
            rune::Phase::Move => { let [x, y] = drag.window_point(); s.tab_drag_to(x, y, drag.dx.abs() + drag.dy.abs()) }
            rune::Phase::Up => s.tab_drag_end(drag.cancelled()),
        })
        .on_middle_press(move |s: &mut State, _| s.close_tab(id))
        .on_secondary_press(move |s: &mut State, press: PointerPress, tx: &mut Tx| tab_menu(s, id, press, tx))
}

/// A tab's or a location segment's menu: Copy path.
fn path_menu(id: TabId, path: String, press: PointerPress, tx: &mut Tx) {
    tx.popup_menu(PopupMenu::new().item(PopupItem::new("copy-path", "Copy path")), press, move |s: &mut State, picked, _| {
        if picked.is_some() { s.act(id, |tab| tab.copy_path(&path)); }
    });
}

fn tab_menu(s: &mut State, id: TabId, press: PointerPress, tx: &mut Tx) {
    let pinned = s.tabs.get(&id).is_some_and(|tab| tab.pinned);
    let path = s.tabs.get(&id).filter(|tab| tab.trash.is_none()).map(|tab| tab.spec.path.clone());
    let mut menu = PopupMenu::new()
        .item(PopupItem::new("pin", if pinned { "Unpin" } else { "Pin" }))
        .item(PopupItem::new("split-right", "Split right"))
        .item(PopupItem::new("split-down", "Split down"))
        .separator()
        .item(PopupItem::new("close", "Close").enabled(!pinned))
        .item(PopupItem::new("close-others", "Close others"));
    if path.is_some() { menu = menu.separator().item(PopupItem::new("copy-path", "Copy path")); }
    tx.popup_menu(menu, press, move |s: &mut State, picked, _| match picked {
        Some("copy-path") => if let Some(path) = &path { s.act(id, |tab| tab.copy_path(path)); },
        Some("pin") => s.toggle_pin(id),
        Some("split-right") => { s.focus_tab(id); s.split(Edge::Right) }
        Some("split-down") => { s.focus_tab(id); s.split(Edge::Bottom) }
        Some("close") => s.close_tab(id),
        Some("close-others") => s.close_others(id),
        _ => {}
    });
}

/// The Location menu of a page reached through a symlink, as web's Location popover: the route the page was reached by, then where the item lives (NAV-03, NAV-06).
fn location_menu(tab: &Tab) -> PopupMenu {
    let route = tab.spec.levels();
    let last = route.len().saturating_sub(1);
    let root = tab.conn.root_label();
    let via = route.iter().enumerate().map(|(i, level)| {
        let label = if i == last { tab.conn.title_of(&tab.spec.path) } else { level.label.clone() };
        PopupItem::new(format!("via:{}", level.path), label).enabled(i != last).checked(i == last)
    });
    let parts: Vec<&str> = tab.spec.path.split('/').filter(|part| !part.is_empty()).collect();
    let home = (0..parts.len()).map(|i| { let path = parts[..=i].join("/"); PopupItem::new(format!("home:{path}"), tab.conn.title_of(&path)) });
    PopupMenu::new()
        .item(PopupItem::new("heading:via", "Via link").enabled(false))
        .item(PopupItem::new("via:", root.clone()))
        .items(via)
        .separator()
        .item(PopupItem::new("heading:home", "Where it lives").enabled(false))
        .item(PopupItem::new("home:", root))
        .items(home)
}

/// A tab's page; `active` when it is the active pane's, which shows the row cursor.
fn page(s: &State, tab: &Tab, active: bool, cx: &mut Cx<State>, t: &Look) -> El {
    let id = tab.id;
    let mut crumbs = row().key("crumbs").gap(0.0).center_y().grow(1.0).shrink().min_w(0.0);
    // Web's crumbs: the workspace's name, then the item's title after each level's path name (each cut at 220 px, the item's at 320); past four, the first, a menu of the middle, and the last two.
    let mut levels = vec![(String::new(), tab.conn.root_label())];
    if tab.trash.is_none() {
        let route = tab.spec.levels();
        let last = route.len().saturating_sub(1);
        levels.extend(route.into_iter().enumerate().map(|(i, level)| { let label = if i == last { tab.conn.title_of(&tab.spec.path) } else { level.label }; (level.path, label) }));
    }
    let crumb = |label: String, current: bool| text(label).font(look::SMALL).color(if current { t.text } else { t.text_secondary }).px(4.0).py(7.0).radius(6.0).max_lines(1).truncate().hover_fill(t.hover);
    let crumb = |label: String, current: bool| if current { crumb(label, current).max_w(320.0) } else { crumb(label, current).max_w(220.0).shrink().min_w(0.0) };
    // Web names the opened item by its title and each level above it by its path name, or by the symlink's name when the route crossed one.
    let slash = || text("/").font(look::SMALL).color(t.faint).px(1.0);
    let hidden = if levels.len() > 4 { 1..levels.len() - 2 } else { 0..0 };
    for (i, (path, label)) in levels.iter().enumerate() {
        if hidden.contains(&i) {
            if i != hidden.start { continue; }
            let (paths, titles): (Vec<String>, Vec<String>) = levels[hidden.clone()].iter().cloned().unzip();
            let anchor = format!("crumb-more:{id}");
            let menu_anchor = anchor.clone();
            crumbs = crumbs.child(slash()).child(crumb("…".into(), false).key(anchor).on_press_tx(move |s: &mut State, tx: &mut Tx| {
                let menu = PopupMenu::new().items(paths.iter().zip(&titles).map(|(path, title)| PopupItem::new(path.clone(), title.clone())));
                tx.popup_menu(menu, menu_anchor.as_str(), move |s: &mut State, picked, _| if let Some(path) = picked { s.act(id, |tab| tab.open(path)); });
                s.focus_tab(id);
            }));
            continue;
        }
        let last = i + 1 == levels.len() && tab.spec.zoom.is_empty();
        let shown = crumb(label.clone(), last).key(format!("crumb:{path}"));
        if i > 0 { crumbs = crumbs.child(slash()); }
        let menu_path = path.clone();
        let opens = if last && !tab.spec.route.is_empty() {
            let anchor = format!("crumb:{path}");
            shown.on_press_tx(move |s: &mut State, tx: &mut Tx| {
                let Some(menu) = s.tabs.get(&id).map(location_menu) else { return };
                tx.popup_menu(menu, anchor.as_str(), move |s: &mut State, picked, _| {
                    let Some(picked) = picked else { return };
                    if let Some(path) = picked.strip_prefix("via:") { s.act(id, |tab| tab.open(path)); } else if let Some(path) = picked.strip_prefix("home:") { s.act(id, |tab| tab.open_physical(path)); }
                });
                s.focus_tab(id);
            })
        } else { link(shown, id, path.clone()) };
        crumbs = crumbs.child(opens.on_secondary_press(move |_: &mut State, press: PointerPress, tx: &mut Tx| path_menu(id, menu_path.clone(), press, tx)));
    }
    if tab.trash.is_some() { crumbs = crumbs.child(slash()).child(crumb("Trash".into(), true).key("crumb-trash")); }
    // A zoomed section's headings follow the page's crumb, each showing its own section (web's zoom crumbs).
    for (i, scope) in tab.spec.zoom.iter().enumerate() {
        let last = i + 1 == tab.spec.zoom.len();
        let zoom = tab.spec.zoom[..=i].to_vec();
        let shown = crumb(scope.text.clone(), last).key(format!("crumb-zoom:{i}")).on_press(on(id, move |tab| tab.zoom_to(zoom.clone())));
        crumbs = crumbs.child(slash()).child(shown);
    }
    let busy = tab.slow;
    let mut toolbar = row().key("toolbar").w_full().h(look::TOOLBAR_H).pl(8.0).pr(8.0).gap(2.0).center_y()
        .child(history_button(true, !tab.back.is_empty() || tab.trash.is_some(), t, id))
        .child(history_button(false, !tab.forward.is_empty(), t, id))
        .child(crumbs);
    let runs = tab.runs_web();
    let previews = tab.previews_file();
    if tab.header.content.as_ref().is_some_and(|file| file.editable) {
        let label = if previews { "Edit" } else { "Preview" };
        let help = crate::keys::hint("file.toggle-preview").map_or(label.to_owned(), |key| format!("{label} ({key})"));
        // Web's secondary button in its top bar: a tinted pill, with a pencil while it offers Edit.
        let mut mode = row().key("file-mode").h(24.0).px(10.0).gap(5.0).center_y().radius(6.0).fill(t.hover).hover_fill(t.pressed).help(help);
        if previews { mode = mode.child(icon(&look::EDIT, 14.0).color(t.text)); }
        toolbar = toolbar.child(pressable(mode.child(text(label).font(look::SMALL).color(t.text)), "toggle", on(id, |tab| tab.toggle_preview())));
    }
    if let Some(reopen) = crate::decision::reopen_button(tab, t) { toolbar = toolbar.child(reopen); }
    toolbar = toolbar.child(page_menu_button(tab, t));
    let toolbar = toolbar.child(el().key("busy").absolute(0.0, look::TOOLBAR_H - 2.0).w_full().h(2.0).fill(if busy { t.accent.alpha(0.5) } else { Color::TRANSPARENT }));
    if runs { return html_page(s, tab, toolbar, cx); }
    if let Some(drag) = &tab.field_drag {
        let mut rects = tab.rects.borrow_mut();
        rects.rows = drag.units().iter().filter_map(|unit| cx.window_layout(&format!("hfield:{unit}")).map(|rect| (unit.clone(), rect))).collect();
    }
    let mut body = col().w_full().gap(4.0);
    if tab.trash.is_some() {
        body = body.child(crate::trash::page(tab, t).pl(GUTTER - 16.0));
    } else if !tab.shows_decision() {
        body = body.child(header(tab, t).pl(GUTTER));
    }
    if tab.trash.is_some() {
    } else if tab.shows_decision() {
        body = body.child(crate::decision::page(tab, t));
    } else if let Some(file) = &tab.header.content {
        let markdown = tab.spec.path.ends_with(".md");
        let kind = ori_view::file_kind(&tab.spec.path);
        let code = matches!(kind.viewer, ori_view::Viewer::Code | ori_view::Viewer::Json | ori_view::Viewer::Table).then(|| crate::markdown::code_spans(&file.edit.text, kind.language, t));
        let font = if code.is_some() { look::CODE } else { look::PROSE };
        let styled = markdown.then(|| {
            let content = cx.window_layout(&format!("body:{id}/content"));
            file.styled.viewport.set(cx.window_layout(&format!("body:{id}")).map(|mut rect| { if let Some(content) = content { rect[0] = content[0]; } rect }));
            file.styled.get(&file.edit.text, Scope::Document, true, previews, t)
        });
        let pieces = markdown.then(|| file.styled.pieces(&file.edit.text, t));
        body = body.child(col().w_full().child(if previews || !file.editable {
            // The preview: the editor's styling without the editor, with links to follow and text to select.
            let shown = text(file.edit.text.clone()).key("content").font(font).color(t.text).w_full().wrap().selectable(true);
            if let Some(Some(pieces)) = pieces.as_deref() {
                let shown = |words: String| text(words).font(font).color(t.text).w_full().wrap().selectable(true);
                rendered_markdown(pieces, shown, id, &tab.spec.path, Some(("content", &format!("body:{id}/content"))), t).key("content")
            } else { match (&styled, &code) {
                // Selectable text keeps its own presses, so the column around it takes them.
                (Some(styled), _) => markdown_presses(col().w_full().child(styled.copies_rendered(shown.line_fills(styled.fills.iter().copied()).decorations(styled.spans.clone()), &file.edit.text)), id, "content".into(), format!("body:{id}/content")),
                (None, Some(spans)) => shown.decorations(spans.clone()),
                (None, None) => shown,
            } }
        } else {
            let input = text_input(&file.edit, font).key("content").color(t.text).w_full().min_h(200.0);
            let input = match (&styled, code) {
                (Some(styled), _) => markdown_input(input, styled.spans.clone(), styled, id, "content".into(), format!("body:{id}/content")),
                (None, Some(spans)) => input.decorations(spans),
                (None, None) => input,
            };
            input
                .on_edit(move |s: &mut State| s.field_edit(id, "content"))
                .on_input_key(move |s: &mut State, ev, _| match ev.key {
                    _ if s.link_picker_key(ev) => true,
                    rune::Key::Command('s') => { s.act(id, |tab| tab.save_file()); true }
                    rune::Key::Enter if !(ev.mods.shift || ev.mods.cmd || ev.mods.alt || ev.mods.ctrl) => { s.act(id, |tab| tab.markdown_enter()); true }
                    rune::Key::Escape if !(ev.mods.shift || ev.mods.cmd || ev.mods.alt || ev.mods.ctrl) => { s.act(id, |tab| tab.toggle_preview()); true }
                    _ => false,
                })
                .on_focus_change(move |s: &mut State, now, _| if !now && let Some(tab) = s.tabs.get_mut(&id) { tab.save_file() })
        }).pl(GUTTER).pt(8.0));
    } else if tab.spec.layout == "cards" || tab.spec.layout == "icons" {
        body = body.child(col().w_full().pl(GUTTER).pt(8.0).child(grid(tab, t)));
    } else if tab.spec.layout == "kanban" {
        let window_focus = s.palette.is_some();
        body = body.child(kanban(tab, active && !window_focus, cx, t));
    } else {
        let window_focus = s.palette.is_some();
        body = body.child(rows(tab, active && !window_focus, cx, t));
    }
    if !tab.lines.is_empty() || tab.header.content.is_some() { s.rects.borrow_mut().drawn.push(id); }
    let scroll = tab.scroll.clone();
    // Web's centred column: the text up to 720 wide after the gutter, with a right margin that shrinks first in a narrow pane.
    let width = cx.window_layout(&format!("page:{id}")).map_or(1000.0, |rect| rect[2]);
    let right = 16.0 + (width - look::COLUMN - GUTTER - 16.0).clamp(0.0, GUTTER - 12.0);
    // A Kanban board takes the whole window, as web's `.page:has(.layout-kanban)` does; other pages keep the centred column.
    let body = if tab.spec.layout == "kanban" { body } else { body.max_w(look::COLUMN + GUTTER + right).pr(right) };
    let column = col().w_full().items_center().pt(10.0).pb(40.0).child(body);
    let at = cx.window_layout(&format!("page:{id}")).unwrap_or([0.0, 0.0, 1000.0, 640.0]);
    let page = col().key(format!("page:{id}")).w_full().grow(1.0).shrink().min_h(0.0);
    let page = if tab.trash.is_some() { page.child(variant_marker("kind", "trash")).child(variant_marker("state", "ideal")) } else { reporting(page, tab.screen.as_ref(), &["kind", "state"]) };
    let mut page = page
        .on_any_press(move |s: &mut State, _, at: rune::PointerEvent, _| if at.x >= 0.0 && at.y >= 0.0 && at.x <= at.w && at.y <= at.h { s.focus_tab(id) })
        .child(toolbar)
        .child(column.key(format!("body:{id}")).scroll(ScrollSpec::default()).on_scroll_offset(move |at| scroll.set(at.offset[1])).grow(1.0).shrink().min_h(0.0));
    if let Some(band) = tab.band {
        let (left, top) = (band.from[0].min(band.to[0]), band.from[1].min(band.to[1]));
        page = page.child(el().key("rubber-band").absolute(left - at[0], top - at[1]).size((band.from[0] - band.to[0]).abs(), (band.from[1] - band.to[1]).abs())
            .radius(2.0).fill(t.selection).border(1.0, t.accent.alpha(0.7)));
    }
    if let Some(pill) = crate::trash::pill(tab, t) {
        page = page.child(row().absolute(0.0, at[3] - 64.0).w(at[2]).justify_center().child(pill));
    } else if !tab.selected.is_empty() && tab.band.is_none() && tab.trash.is_none() {
        page = page.child(row().absolute(0.0, at[3] - 64.0).w(at[2]).justify_center().child(selection_pill(tab, t)));
    }
    if tab.file_over {
        let label = if tab.trash.is_none() && crate::page::is_directory(&tab.header.item) { format!("Drop to add to {}", tab.title()) } else { "Open a folder to add files to it".to_owned() };
        page = page.child(row().key("file-drop").absolute(0.0, look::TOOLBAR_H).w(at[2]).h(at[3] - look::TOOLBAR_H).center().fill(t.accent.alpha(0.06)).border(2.0, t.accent.alpha(0.6))
            .child(text(label).font(look::STRONG).color(t.accent).px(14.0).py(8.0).radius(8.0).fill(t.bg)));
    }
    page.on_drop_files(move |s: &mut State, files, _| { s.act(id, |tab| { tab.file_over = false; tab.drop_files(files.to_vec()) }); })
        .on_drop_hover(move |s: &mut State, over, _| if let Some(tab) = s.tabs.get_mut(&id) { tab.file_over = over })
}

/// A failure, as web's `ErrorToast`: white text on red at the foot of the window; a click dismisses it.
fn toast_view(message: &str, w: f32, h: f32, t: &Look) -> El {
    col().key("toast-layer").absolute((w - 520.0) / 2.0, h - 84.0).w(520.0).h(68.0).items_center().justify_end()
        .child(text(message.to_owned()).key("status").font(look::TOAST).color(Color::WHITE).max_w(520.0).wrap().px(14.0).py(10.0).radius(10.0)
            .fill(t.danger).shadow(10.0, 40.0, Color::BLACK.alpha(if t.dark { 0.5 } else { 0.16 }))
            .on_press(|s: &mut State| s.toast = None))
}

/// "Ori updated – restart": a newer build is installed and the app has been busy too long to relaunch itself (`update.rs`).
fn update_toast(w: f32, h: f32, t: &Look) -> El {
    col().key("update-toast-layer").absolute((w - 520.0) / 2.0, h - 152.0).w(520.0).h(56.0).items_center().justify_end()
        .child(row().key("update-toast").items_center().gap(12.0).pl(14.0).pr(8.0).py(6.0).radius(10.0).fill(t.card).border(1.0, t.card_border)
            .shadow(10.0, 40.0, Color::BLACK.alpha(if t.dark { 0.5 } else { 0.16 }))
            .child(text("Ori updated – restart".to_owned()).font(look::TOAST).color(t.text))
            .child(text("Restart".to_owned()).key("update-restart").font(look::TOAST).color(Color::WHITE).px(10.0).py(4.0).radius(6.0).fill(t.accent)
                .on_press_tx(|s: &mut State, tx: &mut rune::Tx| s.restart_now(tx))))
}

/// The item link picker under the caret: each match's label and dim path; a press chooses it, keeping the editor's focus.
fn link_picker(picker: &crate::app::LinkPicker, caret: [f32; 4], t: &Look) -> El {
    let mut list = col().key("link-picker").absolute(caret[0], caret[1] + caret[3] + 4.0).w(320.0).padding(4.0).gap(1.0).radius(8.0)
        .fill(t.card).border(1.0, t.card_border).shadow(4.0, 12.0, t.shadow_soft);
    for (i, hit) in picker.search.hits.iter().take(8).enumerate() {
        list = list.child(
            col().key(format!("link-option:{i}")).w_full().px(8.0).py(4.0).radius(5.0).fill(if i == picker.search.selected { t.hover } else { t.card }).hover_fill(t.hover)
                .preserve_focus_on_press(true)
                .child(text(hit.text.clone()).font(type_::BODY).color(t.text).max_lines(1))
                .child(text(format!("/{}", hit.path)).font(type_::LABEL).color(t.text_secondary).max_lines(1))
                .on_press(move |s: &mut State| s.choose_link(i)),
        );
    }
    if picker.search.hits.is_empty() {
        let empty = if picker.search.edit.text.is_empty() { "Type to search items" } else { "No matching items" };
        list = list.child(text(empty).font(type_::LABEL).color(t.text_secondary).px(8.0).py(4.0));
    }
    list
}

/// The type menu under the caret, as web's `SlashMenu`: each option's label and dim hint; a press chooses it, keeping the editor's focus.
fn slash_menu(menu: &crate::app::SlashMenu, caret: [f32; 4], t: &Look) -> El {
    let mut list = col().key("slash-menu").absolute(caret[0], caret[1] + caret[3] + 4.0).w(304.0).padding(4.0).gap(0.0).radius(8.0)
        .fill(t.card).border(1.0, t.card_border).shadow(4.0, 12.0, t.shadow_soft);
    for (i, option) in menu.options.iter().enumerate() {
        list = list.child(
            row().key(format!("slash-option:{i}")).w_full().h(30.0).px(9.0).gap(9.0).center_y().radius(5.0).fill(if i == menu.selected { t.hover } else { t.card }).hover_fill(t.hover)
                .preserve_focus_on_press(true)
                .child(text(option["label"].as_str().unwrap_or_default().to_owned()).font(look::BODY).color(t.text).max_lines(1))
                .child(text(option["hint"].as_str().unwrap_or_default().to_owned()).font(look::SMALL).color(t.text_secondary).max_lines(1).truncate().shrink().min_w(0.0))
                .on_press(move |s: &mut State| s.choose_slash(i)),
        );
    }
    list
}

/// An HTML file running as a page, or a media file the web view shows: the toolbar, then the page edge to edge in
/// place of the title (FIL-05). Rune leaves the
/// space empty and the page's web view goes over it (`html.rs`), so the view records where it is for `html::sync`.
fn html_page(s: &State, tab: &Tab, toolbar: El, cx: &mut Cx<State>) -> El {
    let id = tab.id;
    let key = format!("html:{id}");
    if let Some(rect) = cx.window_layout(&key) && rect[2] > 0.0 && rect[3] > 0.0 {
        let version = tab.header.content.as_ref().and_then(|file| file.hash.clone()).unwrap_or_default();
        s.html.borrow_mut().shown.push(crate::html::Shown { tab: id, url: crate::html::url(&tab.conn.choice.place(), &tab.spec.path), version, rect });
    }
    col().key(format!("page:{id}")).w_full().grow(1.0).shrink().min_h(0.0)
        .on_any_press(move |s: &mut State, _, at: rune::PointerEvent, _| if at.x >= 0.0 && at.y >= 0.0 && at.x <= at.w && at.y <= at.h { s.focus_tab(id) })
        .child(toolbar)
        .child(el().key(key).w_full().grow(1.0).shrink().min_h(0.0).fill(rune::Color::WHITE))
}

/// The "…" button: a menu of the page's layout and grouping, each with a check mark on the one in use.
/// The page's … button (web's `header-menu`): the opened item's commands, Undo and Redo, View as, Group by, and the View and
/// Workspace submenus, composed from `ori-view`'s answers (`Tab::open_page_menu`).
fn page_menu_button(tab: &Tab, t: &Look) -> El {
    let id = tab.id;
    pressable(icon_button(&look::MORE, t).key(format!("page-menu:{id}")), "menu", move |s: &mut State| { s.focus_tab(id); s.act(id, |tab| tab.open_page_menu()); })
}

/// The opened item's header, as web's `PageHeader`, drawn from the page's node: its glyph (a todo's checkbox completes it), its title, edited in
/// place (Enter or leaving it renames the item, Escape drops the edit), the field rows, and the seam under them that opens and closes the
/// metadata drawer.
fn header(tab: &Tab, t: &Look) -> El {
    let item = &tab.header.item;
    let id = tab.id;
    let none = Part::default();
    let page = tab.screen.as_ref().unwrap_or(&none);
    let mut head = col().key("header").w_full().gap(0.0);
    // A section page's identity line is its heading, with its marker dim in the glyph column (web's `SectionHeading`).
    if let Some(scope) = tab.spec.zoom.last() {
        let font = look::HEADING[(scope.level.max(1) - 1).min(2)];
        let marker = rune::TextStyle::new(font.size * 0.8, 600.0).mono().tracking(-0.12 * font.size * 0.8);
        return head.child(row().key(format!("title:{id}:section")).w_full().min_h(ROW_H).center_y().pb(6.0)
            .child(row().w(GLYPH_W).center().child(text("#".repeat(scope.level)).font(marker).color(t.faint))).child(el().w(GLYPH_GAP))
            .child(text(scope.text.clone()).font(font).color(t.text).grow(1.0).shrink().wrap()));
    }
    let mut title_row = row().w_full().gap(8.0).center_y();
    if let Some(glyph) = part(page, Component::Glyph) {
        let at = At { id, uid: 0, row: None, slot: String::new() };
        let check = row().key("header-check").size(30.0, 30.0).center().radius(5.0).hover_fill(t.hover).child(look::todo_box(&Todo::of(item, &tab.spec.today), 22.0, t));
        title_row = title_row.child(drawn(reporting(check, Some(glyph), &["type", "state"]), glyph, &at, t));
    } else if page.variants.get("kind").is_some_and(|kind| kind == "file") {
        title_row = title_row.child(icon(if item["link"].is_object() { &look::LINK } else { &look::FILE }, 22.0).color(t.text_secondary));
    }
    let title: El = if part(page, Component::IdentityLine).is_none() {
        text(tab.title.text.clone()).key("title").font(look::PAGE_TITLE).color(t.text).grow(1.0).shrink().wrap()
    } else {
        let input = text_input(&tab.title, look::PAGE_TITLE).key(format!("title:{id}")).color(t.text).grow(1.0).shrink();
        let input = if tab.title.focused { input } else { input.on_secondary_press(move |s: &mut State, press: PointerPress, _| { s.act(id, |tab| tab.open_header_menu(crate::commands::At::Press(press))); }) };
        input
            .on_edit(move |s: &mut State| s.field_edit(id, "title"))
            .on_input_key(move |s: &mut State, ev, tx| match ev.key {
                rune::Key::Enter => { tx.blur(); true }
                rune::Key::Escape => { s.act(id, |tab| { let shown = tab.title_shown.1.clone(); tab.title.replace_text(shown); }); tx.blur(); true }
                _ => false,
            })
            .on_focus_change(move |s: &mut State, now, _| if !now && let Some(tab) = s.tabs.get_mut(&id) { tab.commit_title() })
    };
    head = head.child(title_row.child(title).pb(6.0));
    let fields = page.children.iter().take_while(|node| !is(node, Component::Contents)).filter(|node| is(node, Component::Field) || (node.component.is_none() && node.key.is_some()));
    for node in fields {
        let Some(field) = tab.header.fields.iter().find(|field| node.key.as_ref() == Some(&field.key)) else { continue };
        if let Some(bar) = field_drop_bar(tab, &field.key, 0, t).filter(|_| field_marker_above(tab, &field.key)) { head = head.child(bar.ml(0.0)); }
        match &field.kind {
            Kind::Field { .. } => {
                let at = At { id, uid: 0, row: Some(field), slot: field.key.clone() };
                let (add, handle) = controls(node, &at, t);
                head = head.child(field_line(&field.key, add.ml(-40.0), handle, field_row(tab, field, node, t)));
                if let Some(bar) = field_drop_bar(tab, &field.key, 0, t).filter(|_| !field_marker_above(tab, &field.key)) { head = head.child(bar.ml(0.0)); }
            }
            Kind::FieldValue { label, value, open } => {
                let at = At { id, uid: 0, row: Some(field), slot: field.key.clone() };
                let (add, handle) = controls(node, &at, t);
                let line = row().key(format!("hvalue:{}", field.key)).w_full().min_h(25.0).center_y()
                    .child(text(label.clone()).font(look::SMALL).color(t.text_secondary).w(look::FIELD_LABEL_W))
                    .child(value_text(value, open, t).grow(1.0).shrink().wrap());
                head = head.child(field_line(&field.key, add.ml(-40.0), handle, line));
            }
            Kind::Detail { label, value } => head = head.child(
                row().key(format!("hfield:{}", field.key)).w_full().min_h(25.0).center_y()
                    .child(text(label.clone()).font(look::SMALL).color(t.text_secondary).w(look::FIELD_LABEL_W))
                    .child(text(value.clone()).font(look::BODY).color(t.text).grow(1.0).shrink().wrap()),
            ),
            _ => {}
        }
    }
    let editing_unlisted = tab.editor.as_ref().filter(|editor| editor.key.starts_with(&format!("field:{}:", tab.spec.path)) && !tab.header.fields.iter().any(|field| field.key == editor.key));
    if let Some(editor) = editing_unlisted {
        let label = tab.header.unset.iter().find(|name| **name == editor.name).map_or(editor.name.clone(), |name| fields::add_label(name, &label_of(name)));
        head = head.child(field_line(&editor.key, el().w(20.0).ml(-40.0), el().w(20.0), editor_row(tab, &label, t)));
    }
    if let Some(drawer) = part(page, Component::MetadataDrawer) { head = head.child(seam(drawer, &At { id, uid: 0, row: None, slot: String::new() }, t)); }
    head
}

/// A header field row with its gutter. A field being added shows its editor here before the page lists the field, so both
/// share one keyed wrapper and the input keeps its place (and its focus) when the field arrives.
fn field_line(key: &str, add: El, handle: El, row: El) -> El {
    rune::row().key(format!("fline:{key}")).w_full().hover_group_pointer().child(add).child(handle).child(row.grow(1.0).shrink())
}

/// Web's `DrawerSeam`: an edge under the title or the fields that a hover shows as a line with a chevron in a gap; a press
/// opens or closes the metadata drawer, which the node says is open or closed.
fn seam(node: &Part, at: &At, t: &Look) -> El {
    let open = node.variants.get("state").is_some_and(|state| state == "open");
    let place = if node.variants.get("place").is_some_and(|place| place == "page") { "header".to_owned() } else { format!("inline:{}", at.uid) };
    let line = || el().h(1.0).grow(1.0).fill(t.faint).group_opacity(0.0, 1.0);
    // Web's seam is laid over the header's foot, from 8 above it to 4 below, taking no room of its own.
    let seam = row().key(format!("seam:{}:{place}", at.id)).w_full().h(12.0).mt(-8.0).mb(-4.0).center_y().hover_group_pointer().radius(6.0)
        .child(line())
        .child(row().w(32.0).h(12.0).center().group_opacity(0.0, 1.0)
            .child(icon(&look::CHEVRON, 14.0).color(t.text_secondary).icon_rotation(if open { -std::f32::consts::FRAC_PI_2 } else { std::f32::consts::FRAC_PI_2 })))
        .child(line());
    drawn(reporting(seam, Some(node), &["state"]), node, at, t)
}

/// The label `ori-view` gives a field, for a field the block does not list yet.
pub(crate) fn label_of(name: &str) -> String {
    match name { "next" => "Next action", "url" => "URL", "review" => "Review ask", other => return other[..1].to_uppercase() + &other[1..] }.to_owned()
}

fn status_menu(s: &mut State, id: TabId, key: &str, path: &str, current: &str, anchor: &str, tx: &mut Tx) {
    let menu = PopupMenu::new().items(fields::STATUSES.iter().map(|status| PopupItem::new(*status, fields::status_label(status)).checked(*status == current)));
    let (key, path) = (key.to_owned(), path.to_owned());
    tx.popup_menu(menu, anchor, move |s: &mut State, picked, _| if let Some(status) = picked { s.act(id, |tab| tab.set_status(&key, &path, status)); });
    s.focus_tab(id);
}

/// A field row of the header or of an expanded todo: its label and value, which a press edits (the status picks from a
/// menu), and × to clear it; or its editor while open. A row the tree marks `collapse` is one line with a chevron that opens it (DIS-12).
fn field_row(tab: &Tab, field: &Row, node: &Part, t: &Look) -> El {
    let Kind::Field { name, label, value, item, .. } = &field.kind else { return el() };
    if tab.editor.as_ref().is_some_and(|editor| editor.key == field.key) { return editor_row(tab, label, t); }
    let id = tab.id;
    let saving = tab.saving.get(&field.key);
    let shown = saving.map_or(value.clone(), |saving| saving.shown.clone());
    let todo = item["type"] == "todo";
    let editable = node.action.is_some();
    let at = At { id, uid: 0, row: Some(field), slot: field.key.clone() };
    let anchor = format!("fv:{id}:{}", field.key);
    let placeholder = shown.trim().is_empty();
    let collapse = node.variants.get("collapse").map(String::as_str);
    let one_line = collapse == Some("value") && !field.expanded;
    let shown = if one_line { shown.split_whitespace().collect::<Vec<_>>().join(" ") } else { shown };
    let mut value_el = text(if placeholder && editable { format!("Add {}", label.to_lowercase()) } else { shown.clone() }).key(anchor.clone()).font(look::BODY)
        .color(if saving.is_some() || placeholder { t.text_secondary } else if name == "location" { t.accent } else { t.text }).grow(1.0).shrink().px(8.0).py(2.0).radius(6.0);
    value_el = if one_line { value_el.max_lines(1).truncate() } else { value_el.wrap() };
    // A URL and the links read as links, which open in the browser (web's `field-link`); the field menu still edits them.
    let linked = !placeholder && saving.is_none() && ((name == "url" && fields::short_url(&shown).is_some()) || name == "links");
    if linked && name == "url" {
        value_el = link_text(fields::short_url(&shown).unwrap_or_default(), shown.clone(), t).key(anchor.clone()).grow(1.0).shrink().px(8.0).py(2.0).wrap();
    } else if linked && field.expanded {
        value_el = el().key(anchor.clone()).grow(1.0).shrink();
    } else if linked {
        value_el = ori_view::field_links(item).iter().enumerate().fold(row().key(anchor.clone()).grow(1.0).shrink().min_w(0.0).px(8.0).py(2.0), |parts, (n, link)| {
            let parts = if n > 0 { parts.child(text(", ").font(look::BODY).color(t.text)) } else { parts };
            parts.child(value_text(&link.label, &link.open, t))
        }).clip_rounded(0.0);
    } else if name == "assignee" && !placeholder {
        let note = item["assignee"]["details"]["stateLabel"].as_str().filter(|activity| !activity.is_empty());
        value_el = row().key(anchor.clone()).grow(1.0).shrink().px(8.0).py(2.0).gap(6.0).center_y().child(text(shown.clone()).font(look::BODY).color(t.accent).max_lines(1).truncate().shrink())
            .child(note.map_or_else(el, |note| text(note.to_owned()).font(look::CHIP).color(t.faint).max_lines(1)));
    }
    if editable && !linked { value_el = value_el.hover_fill(t.hover); if let Some(press) = press(node, &at) { value_el = give(value_el, press, &at, t); } }
    let mut line = row().key(format!("hfield:{}", field.key)).w_full().min_h(25.0).center_y().hover_group_pointer();
    line = line.child(text(label.clone()).font(look::SMALL).color(t.text_secondary).w(look::FIELD_LABEL_W - 8.0)).child(value_el);
    // PA-63: the Mac app shows the chevron of a one-line value whenever the row has a value, where web shows it only when the text is cut. Reason: the app has no measure of cut text when it builds the row.
    if collapse.is_some() && !placeholder && saving.is_none() {
        let key = field.key.clone();
        line = line.child(pressable(row().key(format!("toggle:{id}:{}", field.key)).size(25.0, 25.0).center().radius(5.0).hover_fill(t.hover)
            .child(icon(&look::CHEVRON, 13.0).color(t.faint).icon_rotation(if field.expanded { std::f32::consts::FRAC_PI_2 } else { 0.0 })), "toggle", on(id, move |tab| tab.toggle_field(&key))));
    }
    if let Some(action) = node.action.as_ref().filter(|_| press(node, &at).is_some()) { line = line.child(action_marker(action.verb(), None)); }
    line = reporting(line, Some(node), &["format", "collapse", "state"]);
    if todo && name == "blocked" {
        let blocker = fields::blocker_label(item);
        let item = item.clone();
        line = line.child(text(blocker.clone().unwrap_or_else(|| "+ Blocker".into())).key(format!("blocker:{id}:{}", field.key)).font(look::BODY)
            .color(if blocker.is_some() { t.text } else { t.text_secondary }).px(8.0).py(2.0).radius(6.0).hover_fill(t.hover)
            .on_press_tx(move |s: &mut State, tx: &mut Tx| { s.act(id, |tab| tab.choose_blocker(&item)); s.follow_commands(tx); }));
        line = line.child(action_marker("blocker", Some(&format!("blocker:{id}:{}", field.key))));
    }
    if editable && fields::clearable(name) && !value.trim().is_empty() {
        let (key, name, path) = (field.key.clone(), name.clone(), item["path"].as_str().unwrap_or_default().to_owned());
        line = line.child(pressable(row().key(format!("clear:{id}:{}", field.key)).size(25.0, 25.0).center().radius(5.0).hover_fill(t.hover).group_opacity(0.0, 1.0)
            .child(icon(&look::CLOSE, 12.0).color(t.text_secondary)), "clear", on(id, move |tab| tab.clear_field(&key, &path, &name))));
    }
    line
}

/// A field value's text, a link that opens `open` when it has an address.
fn value_text(value: &str, open: &str, t: &Look) -> El {
    if open.is_empty() { text(value.to_owned()).font(look::BODY).color(t.text) } else { link_text(value.to_owned(), open.to_owned(), t) }
}

/// Accent text that opens `url` in the browser when pressed.
fn link_text(label: String, url: String, t: &Look) -> El {
    text(label).font(look::BODY).color(t.accent).on_press(move |_: &mut State| { let _ = std::process::Command::new("open").arg(&url).spawn(); })
}

/// The open field editor; Enter saves, Escape drops the edit.
fn editor_row(tab: &Tab, label: &str, t: &Look) -> El {
    let editor = tab.editor.as_ref().unwrap();
    let id = tab.id;
    let mut inputs = col().w_full().gap(4.0).grow(1.0).shrink();
    for (i, edit) in editor.edits.iter().enumerate() {
        let mut input = text_input(edit, look::BODY).key(fields::input_key(id, i)).color(t.text).placeholder(fields::placeholder(&editor.name), t.text_secondary)
            .w_full().px(6.0).py(3.0).radius(5.0).fill(t.bg).border(1.0, t.accent)
            .on_edit(move |s: &mut State| s.field_edit(id, &fields::input_key(id, i)))
            .on_input_key(move |s: &mut State, ev, tx| s.act(id, |tab| tab.editor_keys(i, ev, tx)).unwrap_or(false))
            .on_focus_change(move |s: &mut State, now, _| if !now && let Some(tab) = s.tabs.get_mut(&id) { tab.editor_blurred(i) });
        if !fields::multiline(&editor.name) { input = input.single_line(); }
        inputs = inputs.child(input);
    }
    let mut line = row().key(format!("editor:{id}")).w_full().gap(10.0);
    if !label.is_empty() { line = line.child(text(label.to_owned()).font(look::SMALL).color(t.text_secondary).w(look::FIELD_LABEL_W - 8.0).pt(4.0)); }
    line.child(inputs)
}

/// A chip: 11 px dim text on the hover tint, with an optional icon, as web's `.chip`.
fn chip(lead: Option<&'static Icon>, label: String, color: Color, t: &Look) -> El {
    let mut chip = row().gap(3.0).center_y().h(19.0).px(6.0).radius(5.0).fill(t.hover);
    if let Some(lead) = lead { chip = chip.child(icon(lead, 12.0).color(color)); }
    if label.is_empty() { return chip; }
    chip.child(text(label).font(look::CHIP).color(color).max_lines(1).truncate().shrink().min_w(0.0))
}

/// One of a row's chips as `ori-view` describes it, in web's look for its kind; its press is the tree's.
fn row_chip(part: &Part, index: usize, at: &At, t: &Look) -> Option<El> {
    use ori_view::ChipKind;
    let c = part.chip.as_ref()?;
    let color = match c.kind {
        ChipKind::Overdue | ChipKind::Error => t.danger,
        ChipKind::Decisions | ChipKind::Questions => crate::decision::attention(t),
        ChipKind::Answered => t.todo,
        ChipKind::Reply | ChipKind::Url | ChipKind::Away | ChipKind::Agent | ChipKind::Author => t.accent,
        ChipKind::Review if c.action.is_some() => t.accent,
        ChipKind::Status => match c.tone.as_deref() {
            Some("bad") => t.danger,
            Some("warn") => crate::decision::attention(t),
            Some("good") => t.todo,
            _ => t.text_secondary,
        },
        _ => t.text_secondary,
    };
    let lead = match c.kind {
        ChipKind::Reply => Some(&look::REPLY),
        ChipKind::Blocked | ChipKind::Waiting => Some(&look::BLOCKED),
        ChipKind::Url | ChipKind::Away => Some(&look::LINK),
        ChipKind::Agent | ChipKind::Author => Some(&look::BOT),
        ChipKind::Result => Some(&look::QUERY),
        _ => None,
    };
    let mut shown = chip(lead, c.text.clone(), color, t);
    if c.kind == ChipKind::Reply && c.text.is_empty() { shown = row().center().h(19.0).w(19.0).child(el_dot(color)); }
    if c.kind == ChipKind::Review { shown = row().gap(3.0).center_y().h(19.0).px(6.0).radius(5.0).fill(t.hover).child(el_dot(t.accent)).child(text(c.text.clone()).font(look::CHIP).color(color)); }
    if matches!(c.kind, ChipKind::Decisions | ChipKind::Questions | ChipKind::Answered) { shown = shown.fill(color.alpha(0.14)); }
    shown = reporting(shown, Some(part), &["presence", "format"]);
    if c.repeat { shown = shown.child(icon(&look::REPEAT, 12.0).color(color)); }
    if c.kind == ChipKind::Review && c.action.is_some() { shown = shown.child(icon(&look::LINK, 12.0).color(color)); }
    if matches!(c.kind, ChipKind::Blocked | ChipKind::Waiting) { shown = shown.max_w(240.0); }
    Some(drawn(shown.key(format!("chip:{}:{index}:{}", at.uid, part.variants.get("kind").map_or("", String::as_str))), part, at, t))
}

fn el_dot(color: Color) -> El { el().size(7.0, 7.0).radius(3.5).fill(color) }

/// A row's glyph, 20 wide in the glyph column: a todo's checkbox (which completes it), else the icon of the type the tree names.
fn glyph(node: &Part, at: &At, line: &Line, alias: Option<(&str, Color)>, t: &Look) -> El {
    let uid = at.uid;
    let cell = || {
        let cell = rune::row().w(GLYPH_W).h(ROW_H).center();
        match alias {
            Some((kind, halo)) => cell.child(look::alias_mark(kind, t.text_secondary, halo).absolute(-3.0, ROW_H - 12.0)),
            None => cell,
        }
    };
    let kind = node.variants.get("type").map_or("", String::as_str);
    let drafted = line.row.is_draft().then(|| crate::page::Todo { display: "ready".into(), label: String::new(), agent: None, mark: None, title: String::new(), deferred: false });
    if let Some(todo) = line.row.todo().or(drafted.as_ref()).filter(|_| kind == "todo") {
        let id = at.id;
        return drawn(cell().key(format!("check:{uid}")).child(look::todo_box(todo, 16.0, t)), node, at, t)
            .on_secondary_press(move |s: &mut State, _: PointerPress, tx: &mut Tx| { s.act(id, |tab| tab.open_status_menu(uid)); s.follow_commands(tx); });
    }
    if kind == "decision" { return drawn(cell().key(format!("glyph:{uid}")).child(crate::decision::glyph(node.variants.get("state").map_or("open", String::as_str), 16.0, t)), node, at, t); }
    let shape = match kind { "query" => &look::QUERY, "folder" => &look::FOLDER, _ => &look::FILE };
    drawn(cell().key(format!("glyph:{uid}")).child(icon(shape, 16.0).color(t.text_secondary)), node, at, t)
}

/// A tile's glyph, from the tree's node for its row; an empty cell for a row that has none.
fn tile_glyph(tab: &Tab, line: &Line, t: &Look) -> El {
    let node = node_of(tab, line);
    let at = At { id: tab.id, uid: line.uid, row: Some(&line.row), slot: String::new() };
    part(&node, Component::Glyph).map_or_else(|| rune::row().w(GLYPH_W).h(ROW_H).center(), |glyph| self::glyph(glyph, &at, line, node.variants.get("alias").map(|kind| (kind.as_str(), t.bg)), t))
}

/// The page's rows; `cursor` when the row cursor shows (the tab is active and no window field has focus).
/// What the rows of `tab` draw by: its focused line and that line's neighbours for the arrow keys, whether the row cursor shows, and the drop marker.
fn shown_by(tab: &Tab, cursor: bool, cx: &mut Cx<State>) -> Shown {
    let focused = tab.focused();
    let nav = focused.map(|i| Nav {
        caret_x: cx.caret(&tab.lines[i].field()).map(|caret| caret[0]),
        prev: tab.editable(i, -1).and_then(|j| cx.window_layout(&tab.lines[j].field()).map(|rect| (tab.lines[j].field(), rect))),
        next: tab.editable(i, 1).and_then(|j| cx.window_layout(&tab.lines[j].field()).map(|rect| (tab.lines[j].field(), rect))),
    });
    Shown { focused, nav, cursor, marker: tab.drop_marker() }
}

fn rows(tab: &Tab, cursor: bool, cx: &mut Cx<State>, t: &Look) -> El {
    let contents = tab.screen.as_ref().and_then(|page| part(page, Component::Contents));
    if tab.lines.is_empty() { return reporting(el().key("rows"), contents, &["kind", "state"]); }
    if tab.drag.is_some() || tab.incoming.is_some() || tab.band.is_some() {
        let mut rects = tab.rects.borrow_mut();
        rects.rows = tab.lines.iter().filter_map(|line| cx.window_layout(&format!("row:{}", line.uid)).map(|rect| (line.row.key.clone(), rect))).collect();
    }
    let shown = shown_by(tab, cursor, cx);
    if tab.lines.len() < VIRTUAL_FROM {
        // The Comments section follows the entries and is not part of the contents (web's `.comments-section`).
        let (comments, entries): (Vec<usize>, Vec<usize>) = (0..tab.lines.len()).partition(|&i| tab.after(&tab.lines[i]));
        let mut list = reporting(col().key("rows").w_full().pt(4.0), contents, &["kind", "state"]);
        for i in entries {
            if let Some((at, depth)) = shown.marker && at == i { list = list.child(drop_bar(depth, t)); }
            let line = &tab.lines[i];
            if field_marker_above(tab, &line.row.key) && let Some(bar) = field_drop_bar(tab, &line.row.key, line.row.depth, t) { list = list.child(bar); }
            list = list.child(line_view(tab, i, &shown, t));
            if !field_marker_above(tab, &line.row.key) && let Some(bar) = field_drop_bar(tab, &line.row.key, line.row.depth, t) { list = list.child(bar); }
        }
        if let Some((at, depth)) = shown.marker && at == tab.lines.len() { list = list.child(drop_bar(depth, t)); }
        return comments.into_iter().fold(col().w_full().child(list), |page, i| page.child(line_view(tab, i, &shown, t)));
    }
    // A long page builds and lays out only the rows near the viewport; a row's key is `row:<uid>`, as on a short page.
    let (id, t) = (tab.id, t.clone());
    let count = tab.lines.len();
    col().key("rows").w_full().pt(4.0).growth(GrowthSpec::default()).virtual_rows(count, ROW_H,
        move |s: &State, i| s.tabs.get(&id).and_then(|tab| tab.lines.get(i)).map_or(Cow::Borrowed("row:"), |line| Cow::Owned(format!("row:{}", line.uid))),
        move |s: &State, i| {
            let Some(tab) = s.tabs.get(&id).filter(|tab| i < tab.lines.len()) else { return el() };
            let mut built = col().w_full();
            if let Some((at, depth)) = shown.marker && at == i { built = built.child(drop_bar(depth, &t)); }
            built = built.child(line_view(tab, i, &shown, &t));
            if let Some((at, depth)) = shown.marker && at == count && i + 1 == count { built = built.child(drop_bar(depth, &t)); }
            built
        })
}

/// From how many rows a page draws only the rows near the viewport. Below it every row is built, which is faster for a
/// page that fits on a screen or two.
const VIRTUAL_FROM: usize = 200;

/// What every row of a page draws by: the focused line and its arrow-key neighbours, whether the row cursor shows, and the
/// drop marker.
struct Shown { focused: Option<usize>, nav: Option<Nav>, cursor: bool, marker: Option<(usize, usize)> }

fn drop_bar(depth: usize, t: &Look) -> El { el().key("drop-marker").w_full().h(2.0).radius(1.0).fill(t.accent).ml(INDENT * depth as f32 + GUTTER) }

/// A row as web desktop draws it: indented by its depth, the gutter (the drag handle, then the disclosure) showing on hover,
/// then the band the hover and the row cursor tint, which holds the disclosure, the glyph, the label and the chips. The tree's node
/// for the row says which parts it has and what each does.
fn line_view(tab: &Tab, i: usize, shown: &Shown, t: &Look) -> El {
    let line = &tab.lines[i];
    let node = node_of(tab, line);
    let (id, uid) = (tab.id, line.uid);
    let at = At { id, uid, row: Some(&line.row), slot: uid.to_string() };
    let component = || el().key(format!("component:{uid}:{}", tag(&node))).absolute(0.0, 0.0).size(0.0, 0.0);
    if is(&node, Component::MetadataDrawer) {
        return rune::row().key(format!("row:{uid}")).w_full().h(0.0)
            .child(el().w(INDENT * line.row.depth as f32 + GUTTER + 24.0 + GLYPH_W + GLYPH_GAP))
            .child(seam(&node, &at, t).grow(1.0))
            .child(component());
    }
    let entry = matches!(line.row.kind, Kind::Text { .. } | Kind::Item { .. } | Kind::Draft { .. });
    let mut band = match &line.row.kind {
        Kind::Text { .. } | Kind::Item { .. } | Kind::Draft { .. } => entry_row(tab, i, line, &node, shown, tab.hovered == Some(uid), t),
        Kind::Field { .. } => row_wrap(field_row(tab, &line.row, &node, t).grow(1.0).shrink(), GLYPH_W + GLYPH_GAP),
        _ => other_row(id, line, &node, t),
    };
    if shown.focused.is_none() && shown.cursor && tab.cursor == Some(i) { band = band.fill(t.cursor_band); }
    if tab.drag.as_ref().is_some_and(|drag| drag.uid == line.uid) || tab.field_drag.as_ref().is_some_and(|drag| drag.key == line.row.key) { band = band.fill(t.hover); }
    if tab.is_selected(line.uid) { band = band.fill(t.selection); }
    let (add, handle) = controls(&node, &at, t);
    let margin = INDENT * line.row.depth as f32 + GUTTER - 64.0;
    let heading = node.variants.get("type").is_some_and(|kind| kind == "heading");
    let mut row = rune::row().key(format!("row:{uid}")).w_full().hover_group_pointer().pt(if heading { 7.0 } else { 0.0 })
        .on_hover_change(move |s: &mut State, over, _| if let Some(tab) = s.tabs.get_mut(&id) { if over { tab.hovered = Some(uid) } else if tab.hovered == Some(uid) { tab.hovered = None } })
        .child(band_margin(id, el().w(margin).h(ROW_H))).child(add).child(handle).child(band.w(0.0).grow(1.0).shrink().min_w(0.0))
        .child(component());
    // The press observer runs before the part pressed acts; the margin and the handle select by themselves.
    if entry {
        row = row.on_any_press(move |s: &mut State, button: PointerButton, p: PointerEvent, tx: &mut Tx| {
            if button != PointerButton::Primary || p.x < margin + 40.0 || p.y < 0.0 || p.x > p.w || p.y > p.h { return; }
            let mods = tx.mods();
            if let Some(tab) = s.tabs.get_mut(&id) { tab.row_press(uid, mods.shift, mods.cmd || mods.ctrl); }
        });
    }
    // An open row's contents hang from a guide under its glyph, one per level, as on the web.
    for level in 0..line.row.depth { row = row.child(el().absolute(INDENT * level as f32 + GUTTER + GLYPH_W / 2.0, 0.0).w(1.0).h(ROW_H).fill(t.border)); }
    // Files dropped on a folder's row go into that folder (web's `FileDrop`).
    if let Kind::Item { item, symlink: false, comment: false, .. } = &line.row.kind && item["type"] != "error" && crate::page::is_directory(item) && !line.row.path.is_empty() {
        let folder = line.row.path.clone();
        row = row.on_drop_files(move |s: &mut State, files, _| { s.act(id, |tab| { tab.file_over = false; tab.add_files(folder.clone(), files.to_vec()) }); });
    }
    row
}

/// The gutter of a row or header field (web's `FieldGutter`) as the node has it: the Add control where it has one and the drag handle, whose click
/// opens the row's menu and whose drag moves it. A control the node lacks leaves its 20 px empty. The Add control of an entry sits in the margin a
/// rubber band starts from, so a drag from it is still a band.
fn controls(node: &Part, at: &At, t: &Look) -> (El, El) {
    let gutter = part(node, Component::Gutter);
    let control = |name: Component, built: &dyn Fn() -> El| gutter.and_then(|gutter| part(gutter, name)).map_or_else(|| el().w(20.0), |control| drawn(built(), control, at, t));
    let add = || {
        let add = rune::row().key(format!("add:{}", at.slot)).w(20.0).h(ROW_H).center().radius(4.0).group_opacity(0.0, 1.0).hover_fill(t.pressed).child(icon(&look::PLUS, 15.0).color(t.faint));
        if is(node, Component::Field) { add } else { band_margin(at.id, add) }
    };
    let handle = || rune::row().key(format!("handle:{}", at.slot)).w(20.0).h(ROW_H).center().radius(4.0).group_opacity(0.0, 1.0).hover_fill(t.pressed).child(icon(&look::GRIP, 14.0).color(t.faint));
    (control(Component::AddControl, &add), control(Component::DragHandle, &handle))
}

/// Whether a field drag's drop indicator draws above the field `key` (rather than below it).
fn field_marker_above(tab: &Tab, key: &str) -> bool { tab.field_drag.as_ref().and_then(|drag| drag.marker()).is_some_and(|(unit, below)| unit == key && !below) }

/// The drop indicator of a field drag beside the field `key`: above it, or below it when it is the last, `depth` rows in.
fn field_drop_bar(tab: &Tab, key: &str, depth: usize, t: &Look) -> Option<El> {
    tab.field_drag.as_ref().and_then(|drag| drag.marker()).filter(|(unit, _)| *unit == key).map(|_| drop_bar(depth, t))
}

/// Space beside the rows where a press and drag draws a rubber band.
fn band_margin(id: TabId, element: El) -> El {
    element.on_drag(move |s: &mut State, drag: &mut rune::Drag, _| {
        s.act(id, |tab| match drag.phase {
            rune::Phase::Down => tab.clear_selection(),
            rune::Phase::Move => { let [x, y] = drag.window_point(); tab.band_to(crate::selection::Band { from: [x - drag.dx, y - drag.dy], to: [x, y] }) }
            rune::Phase::Up => tab.band_end(),
        });
    })
}

/// The floating pill a selection shows at the page's foot (web's `SelectionToolbar` on desktop): the count, the commands
/// for the selected rows, More for their menu, and ✕ to clear.
fn selection_pill(tab: &Tab, t: &Look) -> El {
    let id = tab.id;
    let count = tab.selected.len();
    let todos = tab.lines.iter().filter(|line| tab.is_selected(line.uid)).all(|line| line.row.todo().is_some());
    let mut actions: Vec<(&str, &'static Icon, &'static str)> = if todos { vec![("Complete", &look::CHECK, "item.complete"), ("Schedule…", &look::CALENDAR, "todo.schedule.set")] } else { vec![("Copy", &look::COPY, "item.copy")] };
    actions.extend([("Move to…", &look::MOVE, "item.move-to"), ("Remove", &look::TRASH, "item.remove")]);
    let divider = || el().w(1.0).h(18.0).mx(2.0).fill(t.border);
    let button = |label: &str, glyph: &'static Icon, danger: bool| {
        let color = if danger { t.danger } else { t.text };
        let shown = row().h(30.0).px(8.0).gap(6.0).center_y().radius(6.0).hover_fill(t.hover).child(icon(glyph, 14.0).color(color));
        if label.is_empty() { shown } else { shown.child(text(label.to_owned()).font(look::SMALL).color(color)) }
    };
    let mut pill = row().key("selection-pill").h(40.0).px(4.0).gap(2.0).center_y().radius(8.0).fill(t.bg).border(1.0, t.border)
        .shadow(8.0, 24.0, Color::BLACK.alpha(if t.dark { 0.4 } else { 0.12 }))
        .child(text(format!("{count} selected")).font(look::SMALL).color(t.text_secondary).px(8.0)).child(divider());
    for (label, glyph, command) in actions {
        pill = pill.child(pressable(button(label, glyph, command == "item.remove").key(format!("pill:{command}")), command, on(id, move |tab| tab.run_key(command))));
    }
    let first = tab.selected.first().copied();
    pill = pill.child(pressable(button("", &look::MORE, false).key("pill:more"), "menu", on(id, move |tab| if let Some(uid) = first { tab.open_menu(uid, crate::commands::At::Anchor("pill:more".into())) })));
    pill.child(divider()).child(pressable(button("", &look::CLOSE, false).key("pill:clear"), "clear", on(id, |tab| tab.clear_selection())))
}

/// The disclosure in the gutter: a chevron that turns down while the row is open, showing on hover.
fn disclosure(open: bool, t: &Look) -> El {
    rune::row().w(24.0).h(ROW_H).center().group_opacity(0.0, 1.0)
        .child(icon(&look::CHEVRON, 15.0).color(t.text_secondary).icon_rotation(if open { std::f32::consts::FRAC_PI_2 } else { 0.0 }))
}

/// An entry's band. A heading has its level's `#` marker in the glyph column (accent while folded, with ⋯ after its text) and
/// the disclosure folds its section, as web's `TextItemRowView` on desktop.
fn entry_row(tab: &Tab, i: usize, line: &Line, node: &Part, shown: &Shown, hovered: bool, t: &Look) -> El {
    let (id, uid, field) = (tab.id, line.uid, line.field());
    let at = At { id, uid, row: Some(&line.row), slot: uid.to_string() };
    let label = part(node, Component::Label);
    if is(node, Component::Item) && label.is_none() {
        return match &line.row.kind {
            Kind::Item { content: Some(crate::page::Content { markdown, body }), .. } => content_band(line, node, &at, *markdown, body.as_deref().unwrap_or_default(), t),
            _ => content_band(line, node, &at, false, "", t),
        };
    }
    let folded = tab.spec.collapsed_headings.contains(&line.row.key);
    let done = line.row.todo().is_some_and(|todo| todo.done());
    let dim = done || (line.pending > 0 && tab.slow) || line.row.todo().is_some_and(|todo| todo.deferred);
    let heading = label.and_then(|label| label.level);
    let font = match (heading, &line.row.kind) {
        (Some(level), _) => look::HEADING[(level.max(1) - 1).min(2)],
        (None, Kind::Item { item, todo: None, .. }) if crate::page::is_directory(item) => look::FOLDER_TITLE,
        _ => look::BODY,
    };
    let open = tab.is_open(i);
    let editing = open || matches!(node.action, Some(Action::EditText { .. })) || label.is_some_and(|label| matches!(label.action, Some(Action::Rename { .. })));
    let titled = matches!(line.row.kind, Kind::Item { .. });
    let body = if let Kind::Item { item: comment, comment: true, .. } = &line.row.kind {
        activates(comment_body(&line.row.text, comment, t).key(field.clone()).grow(1.0).shrink().min_w(0.0), id, uid)
    } else if editing {
        let (edit_key, key_key, blur_key) = (field.clone(), field.clone(), field.clone());
        let nav = if Some(i) == shown.focused { shown.nav.clone().unwrap_or_default() } else { Nav::default() };
        let styled = line.styled.get(&line.edit.text, markdown::scope_of(&line.row), false, false, t);
        // An item's title is as wide as its words, so a click beside it opens (INT-15); a text row edits wherever it is pressed.
        let input = text_input(&line.edit, font).key(field.clone()).shrink().color(if dim { t.text_secondary } else { t.text });
        let input = if titled { input.min_w(24.0) } else { input.grow(1.0) };
        let input = match &line.row.kind { Kind::Draft { kind, .. } => input.placeholder(crate::creation::placeholder(kind), t.faint), _ => input };
        // Until the field has focus, a right-click on it opens the row's menu; focused, it keeps the field's own (cut, copy, paste).
        let input = if line.edit.focused { input } else { input.on_secondary_press(move |s: &mut State, press: PointerPress, _| { s.act(id, |tab| tab.open_menu(uid, crate::commands::At::Press(press))); }) };
        markdown_input(input, styled.spans.clone(), &styled, id, field.clone(), field.clone())
            .on_edit(move |s: &mut State| s.field_edit(id, &edit_key))
            .on_input_key(move |s: &mut State, ev, tx| s.slash_key(ev) || s.link_picker_key(ev) || s.act(id, |tab| field_keys(tab, &key_key, ev, tx, &nav)).unwrap_or(false))
            .on_focus_change(move |s: &mut State, now, tx| if let Some(tab) = s.tabs.get_mut(&id) {
                if !now { tab.commit_field(&blur_key) } else if tab.take_press_selects() { tx.blur() } else { tab.clear_selection() }
            })
    } else {
        // A draft's text is its field's: the tree was built before the typing, so its label says what compose last built.
        let shown = if line.row.is_draft() { line.edit.text.clone() } else { label.and_then(|label| label.text.clone()).unwrap_or_else(|| line.row.text.clone()) };
        let text = text(shown).key(field.clone()).font(font).color(t.text).shrink().max_lines(1);
        let text = if titled { text.truncate().min_w(0.0) } else { text.grow(1.0) };
        match label.and_then(|label| press(label, &at)) { Some(press) => give(text, press, &at, t), None => text }
    };
    let disclosure = if let Some(fold) = part(node, Component::Fold) {
        drawn(disclosure(!folded, t).key(format!("fold:{uid}")), fold, &at, t)
    } else if let Some(disclose) = part(node, Component::Disclosure) {
        drawn(disclosure(line.row.expanded, t).key(format!("disclose:{uid}")), disclose, &at, t)
    } else {
        el().w(24.0)
    };
    let alias = node.variants.get("alias").map(|kind| {
        let halo = if tab.is_selected(uid) { t.selection_solid } else if hovered { t.row_hover } else if shown.focused.is_none() && shown.cursor && tab.cursor == Some(i) { t.cursor_band } else { t.bg };
        (kind.as_str(), halo)
    });
    let comment = matches!(line.row.kind, Kind::Item { comment: true, .. });
    let mut item = row().w_full().min_h(ROW_H).pr(4.0).radius(6.0).hover_fill(t.row_hover).child(disclosure);
    if !comment { item = item.center_y(); }
    if let Some((kind, halo)) = alias.filter(|_| part(node, Component::Glyph).is_none()) {
        item = item.child(look::alias_mark(kind, t.text_secondary, halo).absolute(9.0, 8.0));
    }
    if let Some(glyph) = part(node, Component::Glyph) {
        item = item.child(self::glyph(glyph, &at, line, alias, t)).child(el().w(GLYPH_GAP));
    } else if comment {
        item = item.child(rune::row().w(GLYPH_W).h(ROW_H).center().child(icon(&look::COMMENT, 16.0).color(t.text_secondary))).child(el().w(GLYPH_GAP));
    }
    if let Some(level) = heading {
        let marker = rune::TextStyle::new(font.size * 0.8, 600.0).mono().tracking(-0.12 * font.size * 0.8);
        let shown = row().key(format!("marker:{uid}")).w(GLYPH_W).center().radius(4.0).child(text("#".repeat(level)).font(marker).color(if folded { t.accent } else { t.faint }));
        // The marker zooms into the heading's section, as web's `heading-marker` button; a draft has no section yet.
        item = item.child(if line.row.is_draft() { shown } else {
            shown.hover_fill(t.hover).child(action_marker("zoom", None)).on_press(on(id, move |tab| if let Some(i) = tab.index_of_uid(uid) { tab.zoom_into(i) }))
        }).child(el().w(GLYPH_GAP));
    }
    item = item.child(body);
    if let Some(action) = label.and_then(|label| label.action.as_ref().filter(|_| press(label, &at).is_some())) { item = item.child(action_marker(action.verb(), Some(&field))); }
    if folded { item = item.child(text("⋯").font(rune::TextStyle::new(15.0, 400.0)).color(t.faint).ml(6.0)); }
    // A draft whose create failed says why, and a press sends it again.
    if let Some(failure) = node.children.iter().find(|part| matches!(part.action, Some(Action::RetryCreate { .. }))) {
        let shown = row().key(format!("failure:{uid}")).h(ROW_H).px(8.0).center_y().radius(4.0).hover_fill(t.hover)
            .child(text(format!("{} · Retry", failure.label.clone().unwrap_or_default())).font(look::SMALL).color(t.danger));
        item = item.child(drawn(shown, failure, &at, t));
    }
    if comment { item = item.child(text("›").font(look::BODY).color(t.accent).px(8.0).h(ROW_H)); }
    let chips = |reveal: bool| node.children.iter().filter(|part| is(part, Component::Chip)).enumerate().filter(move |(_, part)| part.reveal.is_some() == reveal);
    let open = part(node, Component::OpenControl);
    if titled && !comment {
        // PRE-04: the standing chips and the Open control sit in a column at the row's end and the title wraps or truncates before them;
        // the Open control keeps its place when hidden, so the column holds still. The quiet chips shown while the row is hovered float
        // over the end of the title, left of that column, and take no width, so hovering never changes the title's lines or the row's height.
        let mut end = row().gap(4.0).ml(8.0).center_y();
        for (n, chip) in chips(false) { end = end.child(row_chip(chip, n, &at, t).unwrap_or_else(el)); }
        if let Some(open) = open { end = end.child(drawn(open_control(t).key(format!("open:{uid}")), open, &at, t).group_opacity(0.0, 1.0)); }
        item = item.child(el().grow(1.0));
        if hovered {
            let tint = if tab.is_selected(uid) { t.selection_solid } else { t.row_hover };
            let mut quiet = row().key(format!("quiet:{uid}")).gap(4.0).h(ROW_H).center_y().fill(tint).pin(None, Some(0.0), Some(0.0), None);
            let mut any = false;
            for (n, chip) in chips(true) { quiet = quiet.child(row_chip(chip, n, &at, t).unwrap_or_else(el)); any = true; }
            if any {
                let fade = el().w(20.0).h(ROW_H).linear_gradient(std::f32::consts::FRAC_PI_2, [(0.0, tint.alpha(0.0)), (1.0, tint)]).absolute(-20.0, 0.0);
                item = item.child(el().w(0.0).h(ROW_H).child(quiet.child(fade)));
            }
        }
        item = item.child(end);
    }
    if let Some(open) = open.filter(|_| !titled) {
        // Web's pill is absolute at the row's right edge, so it takes no width from the text.
        item = item.child(el().w(0.0).h(ROW_H).child(drawn(open_control(t).key(format!("open:{uid}")).absolute(-78.0, (ROW_H - 22.0) / 2.0), open, &at, t)));
    }
    item = drawn(item, node, &at, t);
    item = item.on_secondary_press(move |s: &mut State, press: PointerPress, _| { s.act(id, |tab| tab.open_menu(uid, crate::commands::At::Press(press))); });
    item
}

/// A file Document shows as its content (web's `ContentRowView`): its Markdown rendered, or its text, with the Open control on hover.
/// A press opens the file, where the text edits.
fn content_band(line: &Line, node: &Part, at: &At, markdown: bool, body: &str, t: &Look) -> El {
    let (id, uid) = (at.id, line.uid);
    let shown = if body.trim().is_empty() {
        text("Empty file").font(look::BODY).color(t.faint)
    } else if let (true, Some(pieces)) = (markdown, line.styled.pieces(body, t).as_ref()) {
        rendered_markdown(pieces, |words| text(words).font(look::PROSE).color(t.text).wrap().selectable(true), id, &line.row.path, None, t)
    } else if markdown {
        let styled = line.styled.get(body, Scope::Document, true, true, t);
        styled.copies_rendered(text(body.to_owned()).font(look::PROSE).color(t.text).wrap().selectable(true).line_fills(styled.fills.iter().copied()).decorations(styled.spans.clone()), body)
    } else {
        text(body.to_owned()).font(look::BODY).color(t.text).wrap().selectable(true)
    };
    let mut open = row().gap(4.0).ml(8.0).center_y().group_opacity(0.0, 1.0);
    if let Some(control) = part(node, Component::OpenControl) { open = open.child(drawn(open_control(t).key(format!("open:{uid}")), control, at, t)); }
    let band = row().w_full().min_h(ROW_H).pr(4.0).radius(6.0).hover_fill(t.row_hover).child(el().w(24.0)).child(shown.key(format!("shown:{uid}")).grow(1.0).shrink().min_w(0.0).py(4.0)).child(open);
    drawn(band, node, at, t).on_secondary_press(move |s: &mut State, press: PointerPress, _| { s.act(id, |tab| tab.open_menu(uid, crate::commands::At::Press(press))); })
}

/// A comment's text (web's `CommentRowView`): its title, its tag and about chips, and a dim line with its author and time.
fn comment_body(title: &str, comment: &serde_json::Value, t: &Look) -> El {
    let frontmatter = |name: &str| comment[name].as_str().filter(|value| !value.is_empty()).map(str::to_owned);
    let author = frontmatter("author").map(|author| if author.contains("://") { comment["authorTitle"].as_str().filter(|title| !title.is_empty()).map_or(author.clone(), str::to_owned) } else { author });
    let byline = [author, frontmatter("createdAt").map(|at| crate::comments::time_label(&at))].into_iter().flatten().collect::<Vec<_>>().join(" · ");
    let mut body = col().gap(2.0).py(4.0).child(text(title.to_owned()).font(look::BODY).color(t.text).max_lines(1).truncate());
    let chips: Vec<String> = [frontmatter("tag"), frontmatter("about").map(|about| format!("↳ {about}"))].into_iter().flatten().collect();
    if !chips.is_empty() { body = body.child(chips.into_iter().fold(row().gap(4.0), |line, label| line.child(chip(None, label, t.text_secondary, t)))); }
    if byline.is_empty() { body } else { body.child(text(byline).font(look::SMALL).color(t.text_secondary).max_lines(1)) }
}

/// The Open control at a row's right end: the open icon and "Open", dim, showing on hover.
fn open_control(t: &Look) -> El {
    row().h(22.0).pl(6.0).pr(8.0).ml(8.0).gap(4.0).center_y().radius(5.0).hover_fill(t.hover).group_opacity(0.0, 1.0)
        .child(icon(&look::OPEN, 14.0).color(t.text_secondary)).child(text("Open").font(look::SMALL).color(t.text_secondary))
}

fn other_row(id: TabId, entry: &Line, node: &Part, t: &Look) -> El {
    let secondary = |label: String| text(label).font(look::SMALL).color(t.text_secondary);
    let label = GLYPH_W + GLYPH_GAP;
    let uid = entry.uid;
    let at = At { id, uid, row: Some(&entry.row), slot: String::new() };
    let (count, collapsed) = (node.count.unwrap_or(0), node.collapsed);
    let section = |title: String| row().gap(6.0).center_y()
        .child(icon(&look::CHEVRON, 14.0).color(t.text_secondary).icon_rotation(if collapsed { 0.0 } else { std::f32::consts::FRAC_PI_2 }))
        .child(text(title).font(look::SECTION_TITLE).color(t.text)).child(secondary(count.to_string()));
    match &entry.row.kind {
        Kind::Group => drawn(row_wrap(section(node.label.clone().unwrap_or_default()), 0.0).mt(8.0), node, &at, t),
        Kind::Filtered { .. } => drawn(row_wrap(secondary(format!("{} {count} filtered", if node.revealed { "Hide" } else { "Show" })), label).min_h(25.0), node, &at, t),
        Kind::CommentsHeading => drawn(row_wrap(
            row().w_full().min_h(32.0).gap(GLYPH_GAP).center_y()
                .child(row().w(GLYPH_W).center().child(icon(&look::COMMENT, 15.0).color(t.faint)))
                .child(text("Comments").font(look::SECTION_TITLE).color(t.text_secondary))
                .child(if collapsed { secondary(count.to_string()).color(t.faint) } else { el() })
                .child(el().grow(1.0))
                .child(icon(&look::CHEVRON, 13.0).color(t.faint).icon_rotation(if collapsed { 0.0 } else { std::f32::consts::FRAC_PI_2 })), 0.0).mt(10.0), node, &at, t),
        Kind::CommentAdd => {
            let path = entry.row.directory.clone();
            row_wrap(row().gap(GLYPH_GAP).center_y().child(row().w(GLYPH_W).center().child(icon(&look::PLUS, 14.0).color(t.faint))).child(text("Add a comment").font(look::BODY).color(t.text_secondary)), 0.0).min_h(32.0).key(format!("comment-add:{uid}")).child(action_marker("add-comment", None))
                .on_press(move |s: &mut State| s.open_comment(id, path.clone(), None))
        }
        Kind::CommentsOlder => row_wrap(secondary(format!("{count} older")), label),
        Kind::FieldValue { label: name, value, open } => row_wrap(
            row().child(secondary(name.clone()).w(look::FIELD_LABEL_W)).child(value_text(value, open, t).grow(1.0).shrink().wrap()), label),
        Kind::Field { label: name, value, .. } | Kind::Detail { label: name, value } => row_wrap(
            row().child(secondary(name.clone()).w(look::FIELD_LABEL_W)).child(text(value.clone()).font(look::BODY).color(t.text).grow(1.0).shrink().wrap()), label),
        Kind::Ghost => drawn(row_wrap(
            row().gap(GLYPH_GAP).center_y().child(row().w(GLYPH_W).center().child(icon(&look::PLUS, 14.0).color(t.faint))).child(secondary(node.label.clone().unwrap_or_default()).color(t.faint)), 0.0).min_h(25.0), node, &at, t),
        Kind::DecisionPreview { item } => drawn(row_wrap(crate::decision::preview(item, t), label), node, &at, t),
        Kind::Preview => row_wrap(text(node.line.clone().unwrap_or_default()).font(type_::MONO_CAPTION).color(t.text_secondary), label).min_h(25.0),
        Kind::ShowMore { count } => row_wrap(secondary(format!("{count} more lines")), label).min_h(25.0),
        Kind::Loading => row_wrap(el(), label),
        Kind::Error { message } => row_wrap(text(message.clone()).font(look::SMALL).color(t.danger), label),
        _ => row_wrap(el(), label),
    }
}

/// A band of a row that is not an entry: the disclosure's column, then `child` from `inset` past the glyph column's start.
fn row_wrap(child: El, inset: f32) -> El {
    rune::row().w_full().min_h(ROW_H).pr(4.0).center_y().radius(6.0).child(el().w(24.0 + inset)).child(child)
}

/// Cards and Icons: `ori-view` gives a flat list of the page's entries; they draw as tiles.
fn grid(tab: &Tab, t: &Look) -> El {
    let cards = tab.spec.layout == "cards";
    let mut tiles = row().key("grid").w_full().gap(10.0).flex_wrap();
    let mut sections = col().w_full().gap(10.0);
    for line in &tab.lines {
        let uid = line.uid;
        match &line.row.kind {
            Kind::Text { .. } | Kind::Item { .. } | Kind::Draft { .. } => {
                let mut tile = col().key(format!("tile:{uid}")).w(if cards { 190.0 } else { 104.0 }).h(if cards { 96.0 } else { 84.0 }).padding(10.0).gap(6.0).radius(8.0)
                    .fill(t.bg).border(1.0, t.border).hover_fill(t.row_hover)
                    .child(if cards { el().child(tile_glyph(tab, line, t)) } else { el().size(38.0, 38.0).radius(8.0).fill(t.bg).center().child(tile_glyph(tab, line, t)) })
                    .child(text(line.row.text.clone()).font(if cards { look::STRONG } else { look::SMALL }).color(t.text).max_lines(if cards { 3 } else { 2 }));
                if cards && let Some(todo) = line.row.todo().filter(|todo| !todo.label.is_empty()) { tile = tile.child(text(todo.label.clone()).font(look::SMALL).color(t.text_secondary)); }
                tiles = tiles.child(activates(tile.child(action_marker("item.open", None)), tab.id, uid));
            }
            _ => {
                sections = sections.child(std::mem::replace(&mut tiles, row().w_full().gap(10.0).flex_wrap()));
                sections = sections.child(other_row(tab.id, line, &node_of(tab, line), t));
            }
        }
    }
    sections.child(tiles).key("grid-sections")
}

const COLUMN_W: f32 = 280.0;

/// The Kanban board: the page's columns side by side, each a heading over its cards, scrolling sideways when they
/// do not fit. A column's heading drags its column, and a card's grip drags the card into the column under the pointer.
fn kanban(tab: &Tab, cursor: bool, cx: &mut Cx<State>, t: &Look) -> El {
    let contents = tab.screen.as_ref().and_then(|page| part(page, Component::Contents));
    if tab.lines.is_empty() { return reporting(el().key("rows"), contents, &["kind", "state"]); }
    let columns = board::columns(tab);
    if tab.drag.is_some() || tab.incoming.is_some() || tab.band.is_some() {
        let mut rects = tab.rects.borrow_mut();
        rects.rows = tab.lines.iter().filter_map(|line| cx.window_layout(&format!("row:{}", line.uid)).map(|rect| (line.row.key.clone(), rect))).collect();
        rects.columns = (0..columns.len()).map(|c| cx.window_layout(&format!("column:{c}"))).collect();
    }
    let shown = shown_by(tab, cursor, cx);
    let bar = tab.drag.as_ref().and_then(|drag| drag.bar);
    let mut lanes = row().key("board").w_full().gap(10.0).pt(4.0).pb(12.0).pl(48.0).pr(16.0).scroll_x();
    for (c, column) in columns.iter().enumerate() {
        if bar == Some(Bar::Column { column: c, before: true }) { lanes = lanes.child(board_bar(t)); }
        let mut stack = col().key(format!("column:{c}")).w(COLUMN_W).min_h(36.0).gap(4.0).px(6.0).pt(4.0).pb(8.0).radius(12.0).fill(t.text.alpha(0.04));
        if let Some(head) = column.head {
            let count = column.cards.iter().filter(|&&i| matches!(tab.lines[i].row.kind, Kind::Item { .. } | Kind::Text { .. })).count();
            let mut top = row().key(format!("row:{}", tab.lines[head].uid)).w_full().center_y().hover_group_pointer().child(line_view(tab, head, &shown, t).grow(1.0).shrink().min_w(0.0)).child(text(count.to_string()).font(look::SMALL).color(t.faint).px(8.0));
            if matches!(tab.lines[head].row.kind, Kind::Group) { top = top.child(card_grip(tab.id, tab.lines[head].uid, t)); }
            stack = stack.child(top);
        }
        for &i in &column.cards {
            if bar == Some(Bar::Card { column: c, before: Some(i) }) { stack = stack.child(card_bar(t)); }
            let item = match tab.lines[i].row.kind {
                Kind::Text { .. } | Kind::Item { .. } | Kind::Draft { .. } => card(tab, i, t),
                _ => line_view(tab, i, &shown, t),
            };
            stack = stack.child(item);
        }
        if bar == Some(Bar::Card { column: c, before: None }) { stack = stack.child(card_bar(t)); }
        lanes = lanes.child(stack);
        if bar == Some(Bar::Column { column: c, before: false }) { lanes = lanes.child(board_bar(t)); }
    }
    let comments: Vec<usize> = (0..tab.lines.len()).filter(|&i| tab.after(&tab.lines[i])).collect();
    let page = comments.into_iter().fold(col().w_full().child(lanes), |page, i| page.child(line_view(tab, i, &shown, t)));
    reporting(page, contents, &["kind", "state"])
}

/// A card of the board: its glyph and title, a todo's label, and a grip beside it that drags it. It is a Cards tile widened
/// to its column.
fn card(tab: &Tab, i: usize, t: &Look) -> El {
    let line = &tab.lines[i];
    let (id, uid) = (tab.id, line.uid);
    let dragged = tab.drag.as_ref().is_some_and(|drag| drag.uid == uid);
    let mut tile = col().w_full().gap(4.0).px(10.0).py(8.0).radius(8.0).fill(if dragged { t.hover } else { t.bg }).border(1.0, t.border).hover_fill(t.row_hover)
        .child(row().w_full().gap(GLYPH_GAP).center_y().child(tile_glyph(tab, line, t)).child(text(line.row.text.clone()).font(look::STRONG).color(t.text).max_lines(3).grow(1.0).shrink().min_w(0.0)));
    if let Some(preview) = &line.row.preview { tile = tile.child(text(preview.clone()).font(look::SMALL).color(t.text_secondary).max_lines(2).w_full().pl(26.0)); }
    if let Some(todo) = line.row.todo().filter(|todo| !todo.label.is_empty()) { tile = tile.child(text(todo.label.clone()).font(look::SMALL).color(t.text_secondary)); }
    let open = activates(tile.child(action_marker("item.open", None)), id, uid).grow(1.0).shrink().min_w(0.0);
    row().key(format!("row:{uid}")).w_full().hover_group_pointer().gap(2.0).center_y().child(open).child(card_grip(id, uid, t))
}

/// The grip beside a card, which shows on the card's hover and drags the card (`row_drag`).
fn card_grip(id: TabId, uid: u64, t: &Look) -> El {
    row_drag(row().key(format!("handle:{uid}")).w(20.0).h(ROW_H).center().radius(4.0).group_opacity(0.0, 1.0).hover_fill(t.pressed).child(icon(&look::GRIP, 14.0).color(t.faint)), id, uid)
}

/// Where a drop lands among a column's cards.
fn card_bar(t: &Look) -> El { el().key("drop-marker").w_full().h(2.0).radius(1.0).fill(t.accent) }

/// Where a column drop lands beside a column.
fn board_bar(t: &Look) -> El { el().key("drop-marker").w(2.0).min_h(160.0).radius(1.0).fill(t.accent) }
