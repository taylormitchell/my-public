//! Drawing: the workspace picker, or the sidebar (workspace, search, favourites) beside the panes. Each pane has a tab strip
//! over its active tab's page (toolbar with Back, Forward and the breadcrumbs, the header with the item's fields, and the rows
//! `ori-view` built). The palette draws over everything.

use crate::app::{State, TabDrop, split_key};
use crate::drag::INDENT;
use crate::fields;
use crate::look::{self, GLYPH_GAP, GLYPH_W, GUTTER, Look, ROW_H};
use crate::markdown;
use crate::outline::{Nav, field_keys};
use crate::page::{Kind, Todo};
use crate::panes::{Axis, Edge, Node, Pane, TabId};
use crate::tab::{Line, Open, Tab};
use crate::workspace::{self, Choice};
use ori_view::markdown::Scope;
use rune::tok::type_;
use rune::{Color, Cursor, Cx, El, GrowthSpec, Icon, PointerButton, PointerEvent, PointerPress, PopupItem, PopupMenu, ScrollSpec, Tx, col, el, icon, row, text, text_input};
use std::borrow::Cow;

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

/// Passes a press on styled Markdown at `path` to the tab, which follows a link or checks a task box under it.
fn markdown_presses(element: El, id: TabId, field: String, path: String) -> El {
    element
        .on_any_press(move |_: &mut State, button: PointerButton, p: PointerEvent, tx: &mut Tx| {
            let middle = button == PointerButton::Middle;
            if !(button == PointerButton::Primary || middle) || p.x < 0.0 || p.y < 0.0 || p.x > p.w || p.y > p.h { return; }
            let (mods, field) = (tx.mods(), field.clone());
            tx.text_offset_at(path.clone(), p.window_x, p.window_y, move |s: &mut State, at, _| {
                if let Some(at) = at { s.act(id, |tab| tab.press_markdown(&field, at, mods, middle)); }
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
    plan.hidden = s.tabs.values().filter(|tab| tab.runs_html() && !shown.contains(&tab.id)).map(|tab| tab.id).collect();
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
    let shape = if item["entryKind"] == "symlink" || item["type"] == "link" || item["type"] == "symlink" { &look::LINK }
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
/// sidebar toggle. A strip along the window's top edge drags the window by its empty stretches.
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

fn tab_menu(s: &mut State, id: TabId, press: PointerPress, tx: &mut Tx) {
    let pinned = s.tabs.get(&id).is_some_and(|tab| tab.pinned);
    let menu = PopupMenu::new()
        .item(PopupItem::new("pin", if pinned { "Unpin" } else { "Pin" }))
        .item(PopupItem::new("split-right", "Split right"))
        .item(PopupItem::new("split-down", "Split down"))
        .separator()
        .item(PopupItem::new("close", "Close").enabled(!pinned))
        .item(PopupItem::new("close-others", "Close others"));
    tx.popup_menu(menu, press, move |s: &mut State, picked, _| match picked {
        Some("pin") => s.toggle_pin(id),
        Some("split-right") => { s.focus_tab(id); s.split(Edge::Right) }
        Some("split-down") => { s.focus_tab(id); s.split(Edge::Bottom) }
        Some("close") => s.close_tab(id),
        Some("close-others") => s.close_others(id),
        _ => {}
    });
}

/// A tab's page; `active` when it is the active pane's, which shows the row cursor.
fn page(s: &State, tab: &Tab, active: bool, cx: &mut Cx<State>, t: &Look) -> El {
    let id = tab.id;
    let mut crumbs = row().key("crumbs").gap(0.0).center_y().grow(1.0).shrink().min_w(0.0);
    // Web's crumbs: the workspace's name, then the item's title after each level's path name (each cut at 220 px, the item's at 320); past four, the first, a menu of the middle, and the last two.
    let segments: Vec<&str> = tab.spec.path.split('/').filter(|segment| !segment.is_empty()).collect();
    let mut levels = vec![String::new()];
    if tab.trash.is_none() { levels.extend((1..=segments.len()).map(|n| segments[..n].join("/"))); }
    let crumb = |label: String, current: bool| text(label).font(look::SMALL).color(if current { t.text } else { t.text_secondary }).px(4.0).py(7.0).radius(6.0).max_lines(1).truncate().hover_fill(t.hover);
    let crumb = |label: String, current: bool| if current { crumb(label, current).max_w(320.0) } else { crumb(label, current).max_w(220.0).shrink().min_w(0.0) };
    // Web names the opened item by its title and each level above it by its path name.
    let crumb_label = |path: &str| if path == tab.spec.path { tab.conn.title_of(path) } else if path.is_empty() { tab.conn.root_label() } else { path.rsplit('/').next().unwrap_or(path).to_owned() };
    let slash = || text("/").font(look::SMALL).color(t.faint).px(1.0);
    let hidden = if levels.len() > 4 { 1..levels.len() - 2 } else { 0..0 };
    for (i, path) in levels.iter().enumerate() {
        if hidden.contains(&i) {
            if i != hidden.start { continue; }
            let paths: Vec<String> = levels[hidden.clone()].to_vec();
            let titles: Vec<String> = paths.iter().map(|path| crumb_label(path)).collect();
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
        let shown = crumb(crumb_label(path), last).key(format!("crumb:{path}"));
        if i > 0 { crumbs = crumbs.child(slash()); }
        crumbs = crumbs.child(link(shown, id, path.clone()));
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
    let runs = tab.runs_html();
    let previews = tab.previews_file();
    if tab.header.content.as_ref().is_some_and(|file| file.editable) {
        let label = if previews { "Edit" } else { "Preview" };
        let help = crate::keys::hint("file.toggle-preview").map_or(label.to_owned(), |key| format!("{label} ({key})"));
        // Web's secondary button in its top bar: a tinted pill, with a pencil while it offers Edit.
        let mut mode = row().key("file-mode").h(24.0).px(10.0).gap(5.0).center_y().radius(6.0).fill(t.hover).hover_fill(t.pressed).help(help);
        if previews { mode = mode.child(icon(&look::EDIT, 14.0).color(t.text)); }
        toolbar = toolbar.child(pressable(mode.child(text(label).font(look::SMALL).color(t.text)), "toggle", on(id, |tab| tab.toggle_preview())));
    }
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
    } else {
        body = body.child(header(tab, t).pl(GUTTER));
    }
    if tab.trash.is_some() {
    } else if let Some(file) = &tab.header.content {
        let markdown = tab.spec.path.ends_with(".md");
        let styled = markdown.then(|| {
            let content = cx.window_layout(&format!("body:{id}/content"));
            file.styled.viewport.set(cx.window_layout(&format!("body:{id}")).map(|mut rect| { if let Some(content) = content { rect[0] = content[0]; } rect }));
            file.styled.get(&file.edit.text, Scope::Document, true, previews, t)
        });
        body = body.child(col().w_full().child(if previews || !file.editable {
            // The preview: the editor's styling without the editor, with links to follow and text to select.
            let shown = text(file.edit.text.clone()).key("content").font(look::PROSE).color(t.text).w_full().wrap().selectable(true);
            match &styled {
                // Selectable text keeps its own presses, so the column around it takes them.
                Some(styled) => markdown_presses(col().w_full().child(shown.line_fills(styled.fills.iter().copied()).decorations(styled.spans.clone())), id, "content".into(), format!("body:{id}/content")),
                None => shown,
            }
        } else {
            let input = text_input(&file.edit, look::PROSE).key("content").color(t.text).w_full().min_h(200.0);
            let input = match &styled {
                Some(styled) => markdown_input(input, styled.spans.clone(), styled, id, "content".into(), format!("body:{id}/content")),
                None => input,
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
    } else {
        let window_focus = s.palette.is_some();
        body = body.child(rows(tab, active && !window_focus, cx, t));
    }
    if !tab.lines.is_empty() || tab.header.content.is_some() { s.rects.borrow_mut().drawn.push(id); }
    let scroll = tab.scroll.clone();
    // Web's centred column: the text up to 720 wide after the gutter, with a right margin that shrinks first in a narrow pane.
    let width = cx.window_layout(&format!("page:{id}")).map_or(1000.0, |rect| rect[2]);
    let right = 16.0 + (width - look::COLUMN - GUTTER - 16.0).clamp(0.0, GUTTER - 12.0);
    let column = col().w_full().items_center().pt(10.0).pb(40.0).child(body.max_w(look::COLUMN + GUTTER + right).pr(right));
    let at = cx.window_layout(&format!("page:{id}")).unwrap_or([0.0, 0.0, 1000.0, 640.0]);
    let kind = if tab.trash.is_some() { "trash" } else if tab.header.item["type"] == "todo" { "todo" } else if crate::page::is_directory(&tab.header.item) { "folder" } else { "file" };
    let state = if tab.header.item["type"] == "error" { "error" } else { "ideal" };
    let mut page = col().key(format!("page:{id}")).w_full().grow(1.0).shrink().min_h(0.0).child(variant_marker("kind", kind)).child(variant_marker("state", state))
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

/// An HTML file running as a page: the toolbar, then the page edge to edge in place of the title (FIL-05). Rune leaves the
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

/// The opened item's header, as web's `PageHeader`: its glyph (a todo's checkbox completes it), its title, edited in place
/// (Enter or leaving it renames the item, Escape drops the edit), the metadata drawer, and the seam under it that opens and
/// closes the drawer.
fn header(tab: &Tab, t: &Look) -> El {
    let item = &tab.header.item;
    let id = tab.id;
    let mut head = col().key("header").w_full().gap(0.0);
    // A section page's identity line is its heading, with its marker dim in the glyph column (web's `SectionHeading`).
    if let Some(scope) = tab.spec.zoom.last() {
        let font = look::HEADING[(scope.level.max(1) - 1).min(2)];
        let marker = rune::TextStyle::new(font.size * 0.8, 600.0).mono().tracking(-0.12 * font.size * 0.8);
        return head.child(row().key("section-title").w_full().min_h(ROW_H).center_y().pb(6.0)
            .child(row().w(GLYPH_W).center().child(text("#".repeat(scope.level)).font(marker).color(t.faint))).child(el().w(GLYPH_GAP))
            .child(text(scope.text.clone()).font(font).color(t.text).grow(1.0).shrink().wrap()));
    }
    let todo = item["type"] == "todo";
    let mut title_row = row().w_full().gap(8.0).center_y();
    if todo {
        let state = Todo::of(item, &tab.spec.today);
        let shown = state.agent.as_deref().map_or_else(|| state.display.clone(), |agent| format!("agent-{agent}"));
        title_row = title_row.child(pressable(row().key("header-check").size(30.0, 30.0).center().radius(5.0).hover_fill(t.hover)
            .child(look::todo_box(&state, 22.0, t)).child(variant_marker("type", "todo")).child(variant_marker("state", &shown)), "todo.toggle", on(id, |tab| tab.toggle_page_todo())));
    } else if !tab.spec.path.is_empty() && !crate::page::is_directory(item) {
        title_row = title_row.child(icon(if item["link"].is_object() { &look::LINK } else { &look::FILE }, 22.0).color(t.text_secondary));
    }
    let title: El = if tab.spec.path.is_empty() {
        text(tab.title.text.clone()).key("title").font(look::PAGE_TITLE).color(t.text).grow(1.0).shrink().wrap()
    } else {
        text_input(&tab.title, look::PAGE_TITLE).key(format!("title:{id}")).color(t.text).single_line().grow(1.0).shrink()
            .on_edit(move |s: &mut State| s.field_edit(id, "title"))
            .on_input_key(move |s: &mut State, ev, tx| match ev.key {
                rune::Key::Enter => { tx.blur(); true }
                rune::Key::Escape => { s.act(id, |tab| { let shown = tab.title_shown.1.clone(); tab.title.replace_text(shown); }); tx.blur(); true }
                _ => false,
            })
            .on_focus_change(move |s: &mut State, now, _| if !now && let Some(tab) = s.tabs.get_mut(&id) { tab.commit_title() })
    };
    head = head.child(title_row.child(title).pb(6.0));
    let drawer = tab.has_drawer();
    let open = drawer && tab.metadata_open();
    if drawer && !open { return head.child(seam(tab, "header", false, on(tab.id, |tab| tab.toggle_metadata()), t)); }
    if !drawer && !todo { return head; }
    for field in &tab.header.fields {
        if let Some(bar) = field_drop_bar(tab, &field.key, 0, t).filter(|_| field_marker_above(tab, &field.key)) { head = head.child(bar.ml(0.0)); }
        match &field.kind {
            Kind::Field { addable, .. } => {
                let (add, handle) = field_controls(id, &field.key, *addable, field.key.clone(), t);
                head = head.child(field_line(&field.key, add.ml(-40.0), handle, field_row(tab, field, t)));
                if let Some(bar) = field_drop_bar(tab, &field.key, 0, t).filter(|_| !field_marker_above(tab, &field.key)) { head = head.child(bar.ml(0.0)); }
            }
            Kind::FieldValue { label, value } | Kind::Detail { label, value } => head = head.child(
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
    if drawer { head = head.child(seam(tab, "header", true, on(id, |tab| tab.toggle_metadata()), t)); }
    head
}

/// A header field row with its gutter. A field being added shows its editor here before the page lists the field, so both
/// share one keyed wrapper and the input keeps its place (and its focus) when the field arrives.
fn field_line(key: &str, add: El, handle: El, row: El) -> El {
    rune::row().key(format!("fline:{key}")).w_full().hover_group_pointer().child(add).child(handle).child(row.grow(1.0).shrink())
}

/// Web's `DrawerSeam`: an edge under the title or the fields that a hover shows as a line with a chevron in a gap; a press
/// opens or closes the metadata drawer.
fn seam(tab: &Tab, place: &str, open: bool, press: impl Fn(&mut State) + 'static, t: &Look) -> El {
    let id = tab.id;
    let line = || el().h(1.0).grow(1.0).fill(t.faint).group_opacity(0.0, 1.0);
    // Web's seam is laid over the header's foot, from 8 above it to 4 below, taking no room of its own.
    pressable(row().key(format!("seam:{id}:{place}")).w_full().h(12.0).mt(-8.0).mb(-4.0).center_y().hover_group_pointer().radius(6.0)
        .child(line())
        .child(row().w(32.0).h(12.0).center().group_opacity(0.0, 1.0)
            .child(icon(&look::CHEVRON, 14.0).color(t.text_secondary).icon_rotation(if open { -std::f32::consts::FRAC_PI_2 } else { std::f32::consts::FRAC_PI_2 })))
        .child(line()).child(variant_marker("state", if open { "open" } else { "closed" })), "toggle", press)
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
/// menu), and × to clear it; or its editor while open. The description is one truncated line with a chevron, as web's text field.
fn field_row(tab: &Tab, field: &crate::page::Row, t: &Look) -> El {
    let Kind::Field { name, label, value, item, .. } = &field.kind else { return el() };
    if tab.editor.as_ref().is_some_and(|editor| editor.key == field.key) { return editor_row(tab, label, t); }
    let id = tab.id;
    let saving = tab.saving.get(&field.key);
    let shown = saving.map_or(value.clone(), |saving| saving.shown.clone());
    let todo = item["type"] == "todo";
    let editable = todo && fields::editable(name);
    let anchor = format!("fv:{id}:{}", field.key);
    let placeholder = shown.trim().is_empty();
    let shown = if name == "description" { shown.split_whitespace().collect::<Vec<_>>().join(" ") } else { shown };
    let format = (name == "schedule" && !placeholder).then(|| if shown.chars().any(|c| c.is_ascii_digit()) { "absolute" } else { "relative" });
    let mut value_el = text(if placeholder && editable { format!("Add {}", label.to_lowercase()) } else { shown.clone() }).key(anchor.clone()).font(look::BODY)
        .color(if saving.is_some() || placeholder { t.text_secondary } else { t.text }).grow(1.0).shrink().px(8.0).py(2.0).radius(6.0);
    value_el = if name == "description" { value_el.max_lines(1).truncate() } else { value_el.wrap() };
    // A URL and the links read as links, which open in the browser (web's `field-link`); the field menu still edits them.
    let linked = !placeholder && saving.is_none() && ((name == "url" && fields::short_url(&shown).is_some()) || name == "links");
    if linked && name == "url" {
        value_el = link_text(fields::short_url(&shown).unwrap_or_default(), shown.clone(), t).key(anchor.clone()).grow(1.0).shrink().px(8.0).py(2.0).wrap();
    } else if linked {
        value_el = shown.lines().enumerate().fold(row().key(anchor.clone()).grow(1.0).shrink().px(8.0).py(2.0).flex_wrap(), |parts, (n, link)| {
            let parts = if n > 0 { parts.child(text(", ").font(look::BODY).color(t.text)) } else { parts };
            parts.child(match fields::short_url(link) { Some(short) => link_text(short, link.to_owned(), t), None => text(link.to_owned()).font(look::BODY).color(t.text) })
        });
    } else if name == "assignee" && !placeholder {
        let note = item["assignee"]["session"]["activity"].as_str().filter(|activity| !activity.is_empty());
        value_el = row().key(anchor.clone()).grow(1.0).shrink().px(8.0).py(2.0).gap(6.0).center_y().child(text(shown.clone()).font(look::BODY).color(t.accent).max_lines(1).truncate().shrink())
            .child(note.map_or_else(el, |note| text(note.to_owned()).font(look::CHIP).color(t.faint).max_lines(1)));
    }
    if editable && !linked {
        let (key, name, item, path) = (field.key.clone(), name.clone(), item.clone(), item["path"].as_str().unwrap_or_default().to_owned());
        value_el = value_el.hover_fill(t.hover).on_press_tx(move |s: &mut State, tx: &mut Tx| {
            if name == "status" {
                let current = item["frontmatter"]["status"].as_str().unwrap_or("ready").to_owned();
                status_menu(s, id, &key, &path, &current, &anchor, tx);
            } else {
                s.act(id, |tab| tab.edit_field(&key, &name, &item));
                s.follow_commands(tx);
            }
        });
    }
    let mut line = row().key(format!("hfield:{}", field.key)).w_full().min_h(25.0).center_y().hover_group_pointer();
    line = line.child(text(label.clone()).font(look::SMALL).color(t.text_secondary).w(look::FIELD_LABEL_W - 8.0)).child(value_el);
    if name == "description" && !placeholder { line = line.child(icon(&look::CHEVRON, 13.0).color(t.faint).mr(4.0)); }
    if editable { line = line.child(action_marker(if name == "status" { "menu" } else { "edit" }, None)); }
    if let Some(format) = format { line = line.child(variant_marker("format", format)); }
    if todo && name == "blocked" {
        let blocker = fields::blocker_label(item);
        let item = item.clone();
        line = line.child(text(blocker.clone().unwrap_or_else(|| "+ Blocker".into())).key(format!("blocker:{id}:{}", field.key)).font(look::BODY)
            .color(if blocker.is_some() { t.text } else { t.text_secondary }).px(8.0).py(2.0).radius(6.0).hover_fill(t.hover)
            .on_press_tx(move |s: &mut State, tx: &mut Tx| { s.act(id, |tab| tab.choose_blocker(&item)); s.follow_commands(tx); }));
    }
    if editable && fields::clearable(name) && !value.trim().is_empty() {
        let (key, name, path) = (field.key.clone(), name.clone(), item["path"].as_str().unwrap_or_default().to_owned());
        line = line.child(pressable(row().key(format!("clear:{id}:{}", field.key)).size(25.0, 25.0).center().radius(5.0).hover_fill(t.hover).group_opacity(0.0, 1.0)
            .child(icon(&look::CLOSE, 12.0).color(t.text_secondary)), "clear", on(id, move |tab| tab.clear_field(&key, &path, &name))));
    }
    line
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

/// One of a row's chips as `ori-view` describes it, in web's look for its kind; a click does what `ori-view` says, as on the web.
fn chip_kind(c: &ori_view::Chip) -> String {
    serde_json::to_value(c.kind).ok().and_then(|kind| kind.as_str().map(str::to_owned)).unwrap_or_default()
}

/// The components a row draws and their variants, for the parity runner (`scripts/parity-components.ts`), which reads them
/// from the `component:<uid>:<tag>` key of a marker in the row: `|` between components, `dimension:value` after each name,
/// as web's `data-component` and `data-variant`.
fn marker_tag(tab: &Tab, row: &crate::page::Row) -> String {
    match &row.kind {
        Kind::Properties { path } => format!("{} state:{}", component_tag(row), if tab.collapsed_metadata.contains(path) { "closed" } else { "open" }),
        _ => component_tag(row),
    }
}

/// A path as a variant value: tokens split on whitespace, and `|` and `%` are escaped for the same reason (`variantPath` in `src/web/lib/components.ts`).
fn variant_path(path: &str) -> String {
    path.chars().map(|c| if c == '%' || c == '|' || c.is_whitespace() { format!("%{:02X}", c as u32) } else { c.to_string() }).collect()
}

fn component_tag(row: &crate::page::Row) -> String {
    let placement = if row.directory.is_empty() { "result" } else { "placed" };
    match &row.kind {
        Kind::Text { heading, as_file } => {
            let kind = if *as_file { "file" } else if heading.is_some() { "heading" } else { "text" };
            format!("item type:{kind} placement:{placement} path:{}|label type:{kind}{}", variant_path(&row.path), if *as_file { "|glyph type:file" } else { "" })
        }
        Kind::Item { comment: true, .. } => String::new(),
        Kind::Item { item, todo, symlink, content, .. } => {
            let kind = if *symlink { "symlink" } else if !item["link"].is_null() { "link" } else if todo.is_some() { "todo" } else if item["type"] == "query" { "query" } else if crate::page::is_directory(item) { "folder" } else { "file" };
            let glyph = match todo {
                Some(todo) => format!("glyph type:todo state:{}", todo.agent.as_deref().map_or_else(|| todo.display.clone(), |agent| format!("agent-{agent}"))),
                None => format!("glyph type:{}", if *symlink { "symlink" } else if kind == "query" || kind == "folder" { kind } else { "file" }),
            };
            if content.as_ref().is_some_and(|content| content.body.is_some()) { return format!("item type:{kind} placement:{placement} path:{}", variant_path(&row.path)); }
            format!("item type:{kind} placement:{placement} path:{}|{glyph}|label type:{kind}", variant_path(&row.path))
        }
        Kind::Group { .. } => "group-heading".to_owned(),
        Kind::Filtered { .. } => "filtered-row".to_owned(),
        Kind::CommentsHeading { .. } | Kind::CommentsOlder { .. } => "comments".to_owned(),
        Kind::Field { name, .. } => format!("field name:{name}"),
        Kind::Preview { .. } => "preview".to_owned(),
        Kind::Loading => "contents state:loading".to_owned(),
        Kind::Error { .. } => "contents state:error".to_owned(),
        Kind::Properties { .. } => "metadata-drawer place:inline".to_owned(),
        Kind::Ghost { .. } => format!("ghost-row path:{}", variant_path(&row.directory)),
        _ => String::new(),
    }
}

fn row_chip(c: &ori_view::Chip, item: &serde_json::Value, t: &Look) -> El {
    use ori_view::{ChipAction, ChipKind};
    let linked = c.action.is_some();
    let color = match c.kind {
        ChipKind::Overdue | ChipKind::Error => t.danger,
        ChipKind::Reply | ChipKind::Url | ChipKind::Away | ChipKind::Agent => t.accent,
        ChipKind::Review if linked => t.accent,
        _ => t.text_secondary,
    };
    let lead = match c.kind {
        ChipKind::Reply => Some(&look::REPLY),
        ChipKind::Blocked => Some(&look::BLOCKED),
        ChipKind::Waiting => Some(&look::LATER),
        ChipKind::Url | ChipKind::Away => Some(&look::LINK),
        ChipKind::Agent => Some(&look::BOT),
        ChipKind::Symlink => Some(&look::CHAIN),
        ChipKind::Result => Some(&look::QUERY),
        _ => None,
    };
    let mut el = chip(lead, c.text.clone(), color, t);
    if c.kind == ChipKind::Review { el = row().gap(3.0).center_y().h(19.0).px(6.0).radius(5.0).fill(t.hover).child(el_dot(t.accent)).child(text(c.text.clone()).font(look::CHIP).color(color)); }
    if matches!(c.kind, ChipKind::Schedule | ChipKind::Overdue) { el = el.child(variant_marker("format", if c.text.chars().any(|ch| ch.is_ascii_digit()) { "absolute" } else { "relative" })); }
    if c.repeat { el = el.child(icon(&look::REPEAT, 12.0).color(color)); }
    if c.kind == ChipKind::Review && linked { el = el.child(icon(&look::LINK, 12.0).color(color)); }
    if matches!(c.kind, ChipKind::Blocked | ChipKind::Waiting) { el = el.max_w(240.0); }
    if c.kind == ChipKind::Symlink { el = el.max_w(190.0); }
    let Some(action) = c.action.clone() else { return el };
    let target = match action {
        ChipAction::Url { url } | ChipAction::Agent { url } => url,
        ChipAction::Session { field } => item[field.as_str()]["uri"].as_str().unwrap_or_default().to_owned(),
        ChipAction::Reveal { path } => path,
    };
    let reveal = c.kind == ChipKind::Symlink;
    pressable(el.hover_fill(t.pressed), "open", move |s: &mut State| {
        if reveal {
            // Finder shows the target in its folder when the workspace is on this machine.
            if let Some(Choice::Local { root, .. }) = s.home.as_ref().map(|conn| &conn.choice) { let _ = std::process::Command::new("open").arg("-R").arg(root.join(&target)).spawn(); }
        } else if !target.is_empty() {
            let _ = std::process::Command::new("open").arg(&target).spawn();
        }
    })
}

fn el_dot(color: Color) -> El { el().size(7.0, 7.0).radius(3.5).fill(color) }

/// A row's glyph, 20 wide in the glyph column: a todo's checkbox (which completes it), else the item's type icon. A text
/// item has none.
fn glyph(tab: TabId, line: &Line, t: &Look) -> El {
    let row = &line.row;
    let uid = line.uid;
    let cell = || rune::row().w(GLYPH_W).h(ROW_H).center();
    let shape = |i: &'static Icon| cell().child(icon(i, 16.0).color(t.text_secondary));
    let opens = |glyph: El| activates(glyph.key(format!("glyph:{uid}")).child(action_marker("item.open", None)), tab, uid);
    match &row.kind {
        Kind::Item { todo: Some(todo), comment: false, .. } => pressable(cell().key(format!("check:{uid}")).child(look::todo_box(todo, 16.0, t)), "todo.toggle", on(tab, move |tab| tab.toggle(uid))),
        Kind::Item { comment: true, .. } => shape(&look::COMMENT),
        Kind::Text { as_file: true, .. } => opens(shape(&look::FILE)),
        Kind::Item { item, symlink, .. } => opens(shape(if *symlink { &look::CHAIN } else if item["type"] == "query" { &look::QUERY } else if crate::page::is_directory(item) { &look::FOLDER } else { &look::FILE })),
        _ => cell(),
    }
}

/// The page's rows; `cursor` when the row cursor shows (the tab is active and no window field has focus).
fn rows(tab: &Tab, cursor: bool, cx: &mut Cx<State>, t: &Look) -> El {
    let focused = tab.focused();
    let nav = focused.map(|i| Nav {
        caret_x: cx.caret(&tab.lines[i].field()).map(|caret| caret[0]),
        prev: tab.editable(i, -1).and_then(|j| cx.window_layout(&tab.lines[j].field()).map(|rect| (tab.lines[j].field(), rect))),
        next: tab.editable(i, 1).and_then(|j| cx.window_layout(&tab.lines[j].field()).map(|rect| (tab.lines[j].field(), rect))),
    });
    if tab.lines.is_empty() {
        return el().key("rows").child(variant_marker("kind", "entries"));
    }
    let document = tab.spec.layout == "document";
    if tab.drag.is_some() || tab.band.is_some() {
        let mut rects = tab.rects.borrow_mut();
        rects.rows = tab.lines.iter().filter_map(|line| cx.window_layout(&format!("row:{}", line.uid)).map(|rect| (line.row.key.clone(), rect))).collect();
    }
    let marker = tab.drop_marker();
    let shown = Shown { focused, nav, cursor, document, marker };
    if tab.lines.len() < VIRTUAL_FROM {
        // The Comments section follows the entries and is not part of the contents (web's `.comments-section`).
        let (comments, entries): (Vec<usize>, Vec<usize>) = (0..tab.lines.len()).partition(|&i| matches!(tab.lines[i].row.kind, Kind::CommentsHeading { .. } | Kind::CommentAdd | Kind::CommentsOlder { .. } | Kind::Item { comment: true, .. }));
        let mut list = col().key("rows").w_full().pt(4.0).child(variant_marker("kind", "entries"));
        if entries.is_empty() { list = list.child(variant_marker("state", "empty")); }
        for i in entries {
            if let Some((at, depth)) = marker && at == i { list = list.child(drop_bar(depth, t)); }
            let line = &tab.lines[i];
            if field_marker_above(tab, &line.row.key) && let Some(bar) = field_drop_bar(tab, &line.row.key, line.row.depth, t) { list = list.child(bar); }
            list = list.child(line_view(tab, i, &shown, t));
            if !field_marker_above(tab, &line.row.key) && let Some(bar) = field_drop_bar(tab, &line.row.key, line.row.depth, t) { list = list.child(bar); }
        }
        if let Some((at, depth)) = marker && at == tab.lines.len() { list = list.child(drop_bar(depth, t)); }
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

/// What every row of a page draws by: the focused line and its arrow-key neighbours, whether the row cursor shows, the
/// layout, and the drop marker.
struct Shown { focused: Option<usize>, nav: Option<Nav>, cursor: bool, document: bool, marker: Option<(usize, usize)> }

fn drop_bar(depth: usize, t: &Look) -> El { el().key("drop-marker").w_full().h(2.0).radius(1.0).fill(t.accent).ml(INDENT * depth as f32 + GUTTER) }

/// A row as web desktop draws it: indented by its depth, the gutter (the drag handle, then the disclosure) showing on hover,
/// then the band the hover and the row cursor tint, which holds the disclosure, the glyph, the label and the chips.
fn line_view(tab: &Tab, i: usize, shown: &Shown, t: &Look) -> El {
    let line = &tab.lines[i];
    if let Kind::Properties { path } = &line.row.kind {
        let (id, path) = (tab.id, path.clone());
        let open = !tab.collapsed_metadata.contains(&path);
        return rune::row().key(format!("row:{}", line.uid)).w_full().h(0.0)
            .child(el().w(INDENT * line.row.depth as f32 + GUTTER + 24.0 + GLYPH_W + GLYPH_GAP))
            .child(seam(tab, &format!("inline:{}", line.uid), open, on(id, move |tab| tab.toggle_item_metadata(&path)), t).grow(1.0))
            .child(el().key(format!("component:{}:{}", line.uid, marker_tag(tab, &line.row))).absolute(0.0, 0.0).size(0.0, 0.0));
    }
    let (entry, heading) = match line.row.kind { Kind::Text { heading, as_file: false } => (true, heading.is_some()), Kind::Text { .. } | Kind::Item { .. } => (true, false), _ => (false, false) };
    let mut band = match &line.row.kind {
        Kind::Text { .. } | Kind::Item { .. } => entry_row(tab.id, i, line, shown.focused, shown.nav.as_ref(), shown.document && tab.spec.grouping.as_deref().is_none_or(|by| by == "none"), tab.spec.collapsed_headings.contains(&line.row.key), tab.slow, tab.hovered == Some(line.uid), t),
        Kind::Field { .. } => row_wrap(field_row(tab, &line.row, t).grow(1.0).shrink(), GLYPH_W + GLYPH_GAP),
        other => other_row(tab.id, line, other, t),
    };
    if shown.focused.is_none() && shown.cursor && tab.cursor == Some(i) { band = band.fill(t.cursor_band); }
    if tab.drag.as_ref().is_some_and(|drag| drag.uid == line.uid) || tab.field_drag.as_ref().is_some_and(|drag| drag.key == line.row.key) { band = band.fill(t.hover); }
    if tab.is_selected(line.uid) { band = band.fill(t.selection); }
    let (id, uid) = (tab.id, line.uid);
    let (add, handle) = if let Kind::Field { addable, .. } = &line.row.kind {
        field_controls(id, &line.row.key, *addable, uid.to_string(), t)
    } else {
        (if entry && line.draft.is_none() && !line.row.path.is_empty() && !matches!(line.row.kind, Kind::Item { comment: true, .. }) { add_control(id, uid, t) } else { el().w(20.0) }, if entry { handle(id, uid, t) } else { el().w(20.0) })
    };
    let margin = INDENT * line.row.depth as f32 + GUTTER - 64.0;
    let mut row = rune::row().key(format!("row:{uid}")).w_full().hover_group_pointer().pt(if heading { 7.0 } else { 0.0 })
        .on_hover_change(move |s: &mut State, over, _| if let Some(tab) = s.tabs.get_mut(&id) { if over { tab.hovered = Some(uid) } else if tab.hovered == Some(uid) { tab.hovered = None } })
        .child(band_margin(id, el().w(margin).h(ROW_H))).child(add).child(handle).child(band.w(0.0).grow(1.0).shrink().min_w(0.0))
        .child(el().key(format!("component:{uid}:{}", marker_tag(tab, &line.row))).absolute(0.0, 0.0).size(0.0, 0.0));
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

/// The Add control in a row's gutter, which shows while the row is hovered: a draft below the row, or above it with Alt (NEW-01).
fn add_control(id: TabId, uid: u64, t: &Look) -> El {
    // It sits in the margin a rubber band starts from, so a drag from it is still a band.
    pressable_tx(band_margin(id, rune::row().key(format!("add:{uid}")).w(20.0).h(ROW_H).center().radius(4.0).group_opacity(0.0, 1.0).hover_fill(t.pressed).child(icon(&look::PLUS, 15.0).color(t.faint))), "create",
        move |s: &mut State, tx: &mut Tx| { let above = tx.mods().alt; s.act(id, |tab| tab.gutter_add(uid, above, true)); })
}

/// The drag handle in a row's gutter, which shows while the row is hovered: dragging moves the row (and the selection it is
/// in), a click selects the row and opens its menu.
fn handle(id: TabId, uid: u64, t: &Look) -> El {
    marked(rune::row().key(format!("handle:{uid}")).w(20.0).h(ROW_H).center().radius(4.0).group_opacity(0.0, 1.0).hover_fill(t.pressed).child(icon(&look::GRIP, 14.0).color(t.faint)), "menu")
        .on_drag(move |s: &mut State, drag: &mut rune::Drag, _| {
            s.act(id, |tab| match drag.phase {
                rune::Phase::Down => tab.drag_start(uid),
                rune::Phase::Move => { let [_, y] = drag.window_point(); tab.drag_to(drag.dx, y) }
                rune::Phase::Up => {
                    let clicked = drag.dx.abs() + drag.dy.abs() < 3.0 && !drag.cancelled();
                    tab.drag_end(drag.cancelled() || clicked);
                    if clicked { tab.handle_click(uid); }
                }
            });
        })
}

/// The gutter of a field row (web's `FieldGutter`): Add where `addable`, and the handle, whose click opens the field's menu
/// and whose drag moves the field among the fields of its block. `slot` names the controls' keys.
fn field_controls(id: TabId, key: &str, addable: bool, slot: String, t: &Look) -> (El, El) {
    let add = if addable {
        let key = key.to_owned();
        pressable_tx(rune::row().key(format!("add:{slot}")).w(20.0).h(ROW_H).center().radius(4.0).group_opacity(0.0, 1.0).hover_fill(t.pressed).child(icon(&look::PLUS, 15.0).color(t.faint)), "create",
            move |s: &mut State, tx: &mut Tx| { let above = tx.mods().alt; s.act(id, |tab| tab.run_field_command(&key, if above { "item.insert-above" } else { "item.insert-below" })); })
    } else {
        el().w(20.0)
    };
    let key = key.to_owned();
    let handle = marked(rune::row().key(format!("handle:{slot}")).w(20.0).h(ROW_H).center().radius(4.0).group_opacity(0.0, 1.0).hover_fill(t.pressed).child(icon(&look::GRIP, 14.0).color(t.faint)), "menu")
        .on_drag(move |s: &mut State, drag: &mut rune::Drag, _| {
            s.act(id, |tab| match drag.phase {
                rune::Phase::Down => tab.field_drag_start(&key),
                rune::Phase::Move => { let [_, y] = drag.window_point(); tab.field_drag_to(y) }
                rune::Phase::Up => {
                    let clicked = drag.dx.abs() + drag.dy.abs() < 3.0 && !drag.cancelled();
                    tab.field_drag_end(drag.cancelled() || clicked);
                    if clicked { tab.open_field_menu(&key, format!("handle:{slot}")); }
                }
            });
        });
    (add, handle)
}

/// Whether a field drag's drop indicator draws above the field `key` (rather than below it).
fn field_marker_above(tab: &Tab, key: &str) -> bool { tab.field_drag.as_ref().and_then(|drag| drag.marker()).is_some_and(|(unit, below)| unit == key && !below) }

/// The drop indicator of a field drag beside the field `key`: above it, or below it when it is the last, `depth` rows in.
fn field_drop_bar(tab: &Tab, key: &str, depth: usize, t: &Look) -> Option<El> {
    tab.field_drag.as_ref().and_then(|drag| drag.marker()).filter(|(unit, _)| *unit == key).map(|_| drop_bar(depth, t))
}

/// Space beside the rows where a press and drag draws a rubber band (INT-05).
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
    actions.extend([("Move to…", &look::MOVE, "item.move-to"), ("Delete", &look::TRASH, "item.remove")]);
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
fn entry_row(id: TabId, i: usize, line: &Line, focused: Option<usize>, nav: Option<&Nav>, document: bool, folded: bool, slow: bool, hovered: bool, t: &Look) -> El {
    let field = line.field();
    let uid = line.uid;
    if let Kind::Item { content: Some(crate::page::Content { markdown, body: Some(body) }), comment: false, .. } = &line.row.kind { return content_band(id, line, *markdown, body, t); }
    let done = line.row.todo().is_some_and(|todo| todo.done());
    let dim = done || (line.pending > 0 && slow) || line.row.todo().is_some_and(|todo| todo.deferred);
    let (font, glyphless) = match line.row.kind {
        Kind::Text { heading: Some(level), as_file: false } => (look::HEADING[(level.max(1) - 1).min(2)], true),
        Kind::Text { as_file: false, .. } => (look::BODY, true),
        Kind::Item { ref item, todo: None, .. } if crate::page::is_directory(item) => (look::FOLDER_TITLE, false),
        _ => (look::BODY, false),
    };
    let body = if let Kind::Item { item: comment, comment: true, .. } = &line.row.kind {
        activates(comment_body(&line.row.text, comment, t).key(field.clone()).grow(1.0).shrink().min_w(0.0), id, uid)
    } else if line.row.editable() {
        let (edit_key, key_key, blur_key) = (field.clone(), field.clone(), field.clone());
        let nav = if Some(i) == focused { nav.cloned().unwrap_or_default() } else { Nav::default() };
        let styled = line.styled.get(&line.edit.text, markdown::scope_of(&line.row), false, false, t);
        let input = text_input(&line.edit, font).key(field.clone()).grow(1.0).shrink().color(if dim { t.text_secondary } else { t.text });
        let input = match &line.draft { Some(draft) => input.placeholder(crate::creation::placeholder(&draft.kind), t.faint), None => input };
        markdown_input(input, styled.spans.clone(), &styled, id, field.clone(), field.clone())
            .on_edit(move |s: &mut State| s.field_edit(id, &edit_key))
            .on_input_key(move |s: &mut State, ev, tx| s.slash_key(ev) || s.link_picker_key(ev) || s.act(id, |tab| field_keys(tab, &key_key, ev, tx, &nav)).unwrap_or(false))
            .on_focus_change(move |s: &mut State, now, tx| if let Some(tab) = s.tabs.get_mut(&id) {
                if !now { tab.commit_field(&blur_key) } else if tab.take_press_selects() { tx.blur() } else { tab.clear_selection() }
            })
    } else {
        activates(text(line.row.text.clone()).key(field.clone()).font(font).color(t.text).grow(1.0).shrink().max_lines(1), id, uid)
    };
    let heading = match line.row.kind { Kind::Text { heading: Some(level), as_file: false } => Some(level), _ => None };
    let disclosure = if document && heading.is_some() {
        pressable(disclosure(!folded, t).key(format!("fold:{uid}")), "toggle", on(id, move |tab| if let Some(i) = tab.index_of_uid(uid) { tab.activate(i) }))
    } else if document && line.row.expandable {
        pressable(disclosure(line.row.expanded, t).key(format!("disclose:{uid}")), "toggle", on(id, move |tab| if let Some(i) = tab.index_of_uid(uid) { tab.toggle_expanded(i) }))
    } else {
        el().w(24.0)
    };
    let comment = matches!(line.row.kind, Kind::Item { comment: true, .. });
    let mut item = row().w_full().min_h(ROW_H).pr(4.0).radius(6.0).hover_fill(t.row_hover).child(disclosure);
    if !comment { item = item.center_y(); }
    if !glyphless { item = item.child(glyph(id, line, t)).child(el().w(GLYPH_GAP)); }
    if let Some(level) = heading {
        let marker = rune::TextStyle::new(font.size * 0.8, 600.0).mono().tracking(-0.12 * font.size * 0.8);
        // The marker zooms into the heading's section, as web's `heading-marker` button.
        item = item.child(row().key(format!("marker:{uid}")).w(GLYPH_W).center().radius(4.0).hover_fill(t.hover)
            .child(text("#".repeat(level)).font(marker).color(if folded { t.accent } else { t.faint }))
            .on_press(on(id, move |tab| if let Some(i) = tab.index_of_uid(uid) { tab.zoom_into(i) }))).child(el().w(GLYPH_GAP));
    }
    item = item.child(body);
    // A text row edits wherever it is pressed, as web's row does; an item's title renames or opens.
    item = item.child(if matches!(line.row.kind, Kind::Text { as_file: false, .. }) { action_marker("edit", None) } else { action_marker(if line.row.editable() { "rename" } else { "item.open" }, Some(&field)) });
    if folded { item = item.child(text("⋯").font(rune::TextStyle::new(15.0, 400.0)).color(t.faint).ml(6.0)); }
    if let Kind::Item { chips, comment, item: value, .. } = &line.row.kind {
        if *comment { item = item.child(text("›").font(look::BODY).color(t.accent).px(8.0).h(ROW_H)); }
        // Standing chips sit after the title's field, which fills the row (a text input has no content width yet), so they end the row where web puts them after the words.
        for (n, chip) in chips.iter().enumerate().filter(|(_, chip)| chip.standing) { item = item.child(row_chip(chip, value, t).key(format!("chip:{uid}:{n}:{}", chip_kind(chip))).ml(6.0)); }
        if !*comment {
            // The quiet chips and the Open control show together while the row is hovered (PRE-04).
            let mut hover = row().gap(4.0).ml(8.0).center_y().group_opacity(0.0, 1.0);
            for (n, chip) in chips.iter().enumerate().filter(|(_, chip)| hovered && !chip.standing) { hover = hover.child(row_chip(chip, value, t).key(format!("chip:{uid}:{n}:{}", chip_kind(chip)))); }
            item = item.child(hover.child(activates(open_control(t).key(format!("open:{uid}")).child(action_marker("item.open", None)), id, uid)));
        }
    }
    if let Kind::Text { as_file: false, .. } = line.row.kind {
        // Web's pill is absolute at the row's right edge, so it takes no width from the text.
        let pill = link(open_control(t).key(format!("open:{uid}")).child(action_marker("item.open", None)).absolute(-78.0, (ROW_H - 22.0) / 2.0), id, line.row.path.clone());
        item = item.child(el().w(0.0).h(ROW_H).child(pill));
    }
    if let Kind::Item { comment: false, .. } = line.row.kind {
        // The rest of the row opens it, as web's row does; a modifier is a selection gesture.
        item = item.child(action_marker("item.open", None)).on_press_tx(move |s: &mut State, tx: &mut Tx| {
            let mods = tx.mods();
            if !(mods.shift || mods.cmd || mods.ctrl) { s.act(id, |tab| if let Some(i) = tab.index_of_uid(uid) { tab.activate_with(i, Open::from_mods(mods)) }); }
        });
    }
    item = item.on_secondary_press(move |s: &mut State, press: PointerPress, _| { s.act(id, |tab| tab.open_menu(uid, crate::commands::At::Press(press))); });
    if line.row.is_container() { item = item.on_middle_press(move |s: &mut State, _| { s.act(id, |tab| if let Some(i) = tab.index_of_uid(uid) { tab.activate_with(i, Open::NewTab) }); }); }
    item
}

/// A file Document shows as its content (web's `ContentRowView`): its Markdown rendered, or its text, with the Open control on hover.
/// A press opens the file, where the text edits.
fn content_band(id: TabId, line: &Line, markdown: bool, body: &str, t: &Look) -> El {
    let uid = line.uid;
    let shown = if body.trim().is_empty() {
        text("Empty file").font(look::BODY).color(t.faint)
    } else if markdown {
        let styled = line.styled.get(body, Scope::Document, true, true, t);
        text(body.to_owned()).font(look::PROSE).color(t.text).wrap().line_fills(styled.fills.iter().copied()).decorations(styled.spans.clone())
    } else {
        text(body.to_owned()).font(look::BODY).color(t.text).wrap()
    };
    let open = row().gap(4.0).ml(8.0).center_y().group_opacity(0.0, 1.0).child(activates(open_control(t).key(format!("open:{uid}")).child(action_marker("item.open", None)), id, uid));
    row().w_full().min_h(ROW_H).pr(4.0).radius(6.0).hover_fill(t.row_hover).child(el().w(24.0))
        .child(shown.grow(1.0).shrink().min_w(0.0).py(4.0)).child(open).child(action_marker("edit", None))
        .on_press_tx(move |s: &mut State, tx: &mut Tx| {
            let mods = tx.mods();
            if !(mods.shift || mods.cmd || mods.ctrl) { s.act(id, |tab| if let Some(i) = tab.index_of_uid(uid) { tab.activate_with(i, Open::from_mods(mods)) }); }
        })
        .on_secondary_press(move |s: &mut State, press: PointerPress, _| { s.act(id, |tab| tab.open_menu(uid, crate::commands::At::Press(press))); })
}

/// A comment's text (web's `CommentRowView`): its title, its tag and about chips, and a dim line with its author and time.
fn comment_body(title: &str, comment: &serde_json::Value, t: &Look) -> El {
    let frontmatter = |name: &str| comment[name].as_str().filter(|value| !value.is_empty()).map(str::to_owned);
    let author = frontmatter("author").map(|author| if author.starts_with("opencode://") { comment["authorTitle"].as_str().filter(|title| !title.is_empty()).map_or(author.clone(), str::to_owned) } else { author });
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

fn other_row(id: TabId, entry: &Line, kind: &Kind, t: &Look) -> El {
    let secondary = |label: String| text(label).font(look::SMALL).color(t.text_secondary);
    let label = GLYPH_W + GLYPH_GAP;
    let uid = entry.uid;
    let press = on(id, move |tab| if let Some(i) = tab.index_of_uid(uid) { tab.activate(i) });
    let section = |title: String, count: usize, collapsed: bool| row().gap(6.0).center_y()
        .child(icon(&look::CHEVRON, 14.0).color(t.text_secondary).icon_rotation(if collapsed { 0.0 } else { std::f32::consts::FRAC_PI_2 }))
        .child(text(title).font(look::SECTION_TITLE).color(t.text)).child(secondary(count.to_string()));
    match kind {
        Kind::Group { label: title, count, collapsed } => pressable(row_wrap(section(title.clone(), *count, *collapsed), 0.0).mt(8.0), "toggle", press),
        Kind::Filtered { count, revealed, .. } => pressable(row_wrap(secondary(format!("{} {count} filtered", if *revealed { "Hide" } else { "Show" })), label).min_h(25.0), "toggle", press),
        Kind::CommentsHeading { count, collapsed } => pressable(row_wrap(
            row().w_full().min_h(32.0).gap(GLYPH_GAP).center_y()
                .child(row().w(GLYPH_W).center().child(icon(&look::COMMENT, 15.0).color(t.faint)))
                .child(text("Comments").font(look::SECTION_TITLE).color(t.text_secondary))
                .child(if *collapsed { secondary(count.to_string()).color(t.faint) } else { el() })
                .child(el().grow(1.0))
                .child(icon(&look::CHEVRON, 13.0).color(t.faint).icon_rotation(if *collapsed { 0.0 } else { std::f32::consts::FRAC_PI_2 })), 0.0).mt(10.0), "toggle", press),
        Kind::CommentAdd => {
            let path = entry.row.directory.clone();
            row_wrap(row().gap(GLYPH_GAP).center_y().child(row().w(GLYPH_W).center().child(icon(&look::PLUS, 14.0).color(t.faint))).child(text("Add a comment").font(look::BODY).color(t.text_secondary)), 0.0).min_h(32.0).key(format!("comment-add:{uid}"))
                .on_press(move |s: &mut State| s.open_comment(id, path.clone(), None))
        }
        Kind::CommentsOlder { count } => row_wrap(secondary(format!("{count} older")), label),
        Kind::Field { label: name, value, .. } | Kind::FieldValue { label: name, value } | Kind::Detail { label: name, value } => row_wrap(
            row().child(secondary(name.clone()).w(look::FIELD_LABEL_W)).child(text(value.clone()).font(look::BODY).color(t.text).grow(1.0).shrink().wrap()), label),
        Kind::Ghost { label: ghost } => pressable(row_wrap(
            row().gap(GLYPH_GAP).center_y().child(row().w(GLYPH_W).center().child(icon(&look::PLUS, 14.0).color(t.faint))).child(secondary(ghost.clone()).color(t.faint)), 0.0).min_h(25.0), "create", press),
        Kind::Preview { line: text_line, .. } => row_wrap(text(text_line.clone()).font(type_::MONO_CAPTION).color(t.text_secondary), label).min_h(25.0),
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
            Kind::Text { .. } | Kind::Item { .. } => {
                let mut tile = col().key(format!("tile:{uid}")).w(if cards { 190.0 } else { 104.0 }).h(if cards { 96.0 } else { 84.0 }).padding(10.0).gap(6.0).radius(8.0)
                    .fill(t.bg).border(1.0, t.border).hover_fill(t.row_hover)
                    .child(if cards { el().child(glyph(tab.id, line, t)) } else { el().size(38.0, 38.0).radius(8.0).fill(t.bg).center().child(glyph(tab.id, line, t)) })
                    .child(text(line.row.text.clone()).font(if cards { look::STRONG } else { look::SMALL }).color(t.text).max_lines(if cards { 3 } else { 2 }));
                if cards && let Some(todo) = line.row.todo().filter(|todo| !todo.label.is_empty()) { tile = tile.child(text(todo.label.clone()).font(look::SMALL).color(t.text_secondary)); }
                tiles = tiles.child(activates(tile.child(action_marker("item.open", None)), tab.id, uid));
            }
            other => {
                sections = sections.child(std::mem::replace(&mut tiles, row().w_full().gap(10.0).flex_wrap()));
                sections = sections.child(other_row(tab.id, line, other, t));
            }
        }
    }
    sections.child(tiles).key("grid-sections")
}
