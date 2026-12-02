//! Message agent (web's `AgentMessageSheet`): a sheet with where the message goes and what it says. It goes to the item's
//! assigned or linked session, else a new session on the first OpenCode server (`agentMessageTarget`, a stub of web client
//! logic until `ori-view` owns it); the target opens the palette to send elsewhere (`palette::Choice::SendTo`). Cmd-Enter
//! or Send posts `/opencode/message-agent`, which assigns an unassigned todo to the session that receives it (AGT-12).

use crate::app::{Hit as Found, State};
use crate::look::{self, Look};
use crate::palette::{Choice, Chooser, Mode};
use crate::panes::TabId;
use rune::{El, TextEdit, Tx, col, el, icon, row, text, text_input};
use serde_json::{Value, json};

pub struct MessageForm {
    pub tab: TabId,
    path: String,
    pub title: String,
    /// What `/opencode/message-agent` takes as `target`, and how the sheet names it.
    target: Option<(Value, String)>,
    servers: Vec<String>,
    assigned: Option<Found>,
    unassigned_todo: bool,
    pub edit: TextEdit,
}

impl MessageForm {
    pub fn new(tab: TabId, item: &Value, servers: Vec<String>) -> MessageForm {
        let own = &item["assignee"];
        let session = own["target"]["kind"] == "opencode-session";
        let title = own["title"].as_str().or(own["uri"].as_str()).unwrap_or("Assigned session").to_owned();
        let assigned = match own["target"]["kind"].as_str() {
            Some("opencode-session") => own["session"]["serverId"].as_str().or(servers.first().map(String::as_str))
                .map(|server| json!({ "kind": "session", "serverId": server, "sessionId": own["target"]["sessionId"] })),
            _ => None,
        };
        let target = match &assigned { Some(target) => Some((target.clone(), title.clone())), None => servers.first().map(|server| (json!({ "kind": "new", "serverId": server }), "New session".to_owned())) };
        let assigned = assigned.filter(|target| target["kind"] == "session").map(|target| Found { path: own["uri"].as_str().unwrap_or_default().to_owned(), text: title, place: String::new(), directory: false, item: json!({ "assigned": true, "serverId": target["serverId"], "sessionId": target["sessionId"] }) });
        let mut edit = TextEdit::new("");
        edit.focused = true;
        MessageForm {
            tab, path: item["path"].as_str().unwrap_or_default().to_owned(), title: crate::page::item_text(item), target, servers, assigned,
            unassigned_todo: item["type"] == "todo" && !session && own.is_null(), edit,
        }
    }

    fn new_session(&self) -> bool { self.target.as_ref().is_some_and(|(target, _)| target["kind"] == "new") }

    fn can_send(&self) -> bool { self.target.is_some() && (self.new_session() || !self.edit.text.trim().is_empty()) }
}

impl State {
    fn message_form(&mut self) -> Option<&mut MessageForm> {
        match &mut self.sheet { Some(crate::sheets::Sheet::Message(form)) => Some(form), _ => None }
    }

    pub fn open_message(&mut self, id: TabId, item: &Value) {
        let Some(tab) = self.tabs.get_mut(&id) else { return };
        tab.blur();
        let servers = tab.conn.config.borrow()["opencodeServers"].as_array().into_iter().flatten().filter_map(|server| server.as_str().map(str::to_owned)).collect();
        self.palette = None;
        self.sheet = Some(crate::sheets::Sheet::Message(Box::new(MessageForm::new(id, item, servers))));
    }

    /// The target pill: the palette lists the assigned session, a new session on each server, then sessions.
    fn choose_target(&mut self) {
        let Some(form) = self.message_form() else { return };
        let news = form.servers.iter().map(|server| Found { path: format!("new:{server}"), text: "New session".into(), place: server.clone(), directory: false, item: json!({ "kind": "new", "serverId": server }) });
        let first = form.assigned.clone().into_iter().chain(news).collect();
        self.open_palette(Mode::Choose(Chooser { caption: "Send to".into(), placeholder: "Search sessions".into(), action: Choice::SendTo { first } }));
    }

    /// The palette chose where Message agent sends.
    pub fn send_to(&mut self, found: &Found) {
        let target = if found.item["kind"] == "new" { (found.item.clone(), "New session".to_owned()) } else {
            (json!({ "kind": "session", "serverId": found.item["serverId"], "sessionId": found.item["sessionId"] }), found.text.clone())
        };
        if let Some(form) = self.message_form() { form.target = Some(target); form.edit.focused = true; }
    }

    pub fn send_message(&mut self) {
        let Some(form) = self.message_form() else { return };
        if !form.can_send() { return; }
        let (id, path, text, target) = (form.tab, form.path.clone(), form.edit.text.trim().to_owned(), form.target.clone().map(|(target, _)| target).unwrap_or_default());
        self.sheet = None;
        self.act(id, |tab| tab.write("write", move |worker| { let path = worker.resolve(&path); worker.client.call("/opencode/message-agent", json!({ "path": path, "text": text, "target": target })) }));
    }
}

pub fn body(form: &MessageForm, t: &Look) -> El {
    let mut body = col().w_full().gap(10.0);
    body = body.child(match &form.target {
        Some((target, label)) => {
            let pill = row().key("message-target").gap(6.0).center_y().px(10.0).h(28.0).radius(14.0).fill(t.hover).hover_fill(t.pressed)
                .child(el().size(8.0, 8.0).radius(4.0).fill(if target["kind"] == "new" { t.accent } else { t.faint }))
                .child(text(label.clone()).font(look::STRONG).color(t.text).max_lines(1).truncate().shrink())
                .child(icon(&look::CHEVRON, 12.0).color(t.text_secondary));
            row().w_full().child(pill.on_press(|s: &mut State| s.choose_target()))
        }
        None => row().child(text("No agent servers are configured.").font(look::BODY).color(t.danger)),
    });
    let placeholder = if form.new_session() { "Message a new session (optional)…" } else { "Message this session…" };
    body = body.child(text_input(&form.edit, look::BODY).key("message-input").color(t.text).placeholder(placeholder, t.text_secondary)
        .w_full().min_h(64.0).px(8.0).py(6.0).radius(6.0).border(1.0, if form.edit.focused { t.accent } else { t.card_border })
        .on_edit(|s: &mut State| s.sheet_edit(0))
        .on_input_key(|s: &mut State, ev, tx: &mut Tx| match ev.key {
            rune::Key::Escape => { s.sheet = None; tx.blur(); true }
            rune::Key::Enter if ev.mods.cmd => { s.send_message(); tx.blur(); true }
            _ => false,
        }));
    let note = if form.unassigned_todo && form.target.is_some() { "Sending assigns this todo to the session." } else { "" };
    let send = text("Send").key("message-send").font(look::STRONG).px(12.0).py(4.0).radius(6.0).color(rune::Color::WHITE).fill(t.accent).opacity(if form.can_send() { 1.0 } else { 0.5 })
        .on_press(|s: &mut State| s.send_message());
    body.child(row().w_full().gap(8.0).center_y().child(text(note).font(look::SMALL).color(t.text_secondary).grow(1.0).shrink().wrap()).child(send)).child(el().h(2.0))
}
