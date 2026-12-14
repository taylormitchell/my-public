//! Message assignee (web's `AgentMessageSheet`): a sheet with who the message goes to and what it says. It goes through the
//! provider of the item's assignee, else of its own link (`/link/send`); Cmd-Enter or Send posts it (AGT-12).

use crate::app::State;
use crate::look::{self, Look};
use crate::panes::TabId;
use rune::{El, TextEdit, Tx, col, el, row, text, text_input};
use serde_json::{Value, json};

pub struct MessageForm {
    pub tab: TabId,
    pub title: String,
    /// The thing the message goes to: its address, its title and its state's label.
    target: Option<(String, String, String)>,
    pub edit: TextEdit,
}

impl MessageForm {
    pub fn new(tab: TabId, item: &Value) -> MessageForm {
        let details = if item["assignee"]["details"].is_object() { &item["assignee"]["details"] } else { &item["link"]["details"] };
        let target = details["uri"].as_str().map(|uri| {
            let label = if details["unavailable"].is_string() { "Unavailable" } else { details["stateLabel"].as_str().or(details["state"].as_str()).unwrap_or_default() };
            (uri.to_owned(), details["title"].as_str().or(item["assignee"]["title"].as_str()).unwrap_or(uri).to_owned(), label.to_owned())
        });
        let mut edit = TextEdit::new("");
        edit.focused = true;
        MessageForm { tab, title: crate::page::item_text(item), target, edit }
    }

    fn can_send(&self) -> bool { self.target.is_some() && !self.edit.text.trim().is_empty() }
}

impl State {
    fn message_form(&mut self) -> Option<&mut MessageForm> {
        match &mut self.sheet { Some(crate::sheets::Sheet::Message(form)) => Some(form), _ => None }
    }

    pub fn open_message(&mut self, id: TabId, item: &Value) {
        let Some(tab) = self.tabs.get_mut(&id) else { return };
        tab.blur();
        self.palette = None;
        self.sheet = Some(crate::sheets::Sheet::Message(Box::new(MessageForm::new(id, item))));
    }

    pub fn send_message(&mut self) {
        let Some(form) = self.message_form() else { return };
        if !form.can_send() { return; }
        let (id, text, uri) = (form.tab, form.edit.text.trim().to_owned(), form.target.clone().map(|(uri, ..)| uri).unwrap_or_default());
        self.sheet = None;
        self.act(id, |tab| tab.write("write", move |worker| worker.client.call("/link/send", json!({ "uri": uri, "text": text }))));
    }
}

pub fn body(form: &MessageForm, t: &Look) -> El {
    let mut body = col().w_full().gap(10.0);
    body = body.child(match &form.target {
        Some((_, label, state)) => row().w_full().gap(6.0).center_y().px(10.0).h(28.0).radius(14.0).fill(t.hover)
            .child(el().size(8.0, 8.0).radius(4.0).fill(t.accent))
            .child(text(label.clone()).font(look::STRONG).color(t.text).max_lines(1).truncate().shrink())
            .child(text(state.clone()).font(look::SMALL).color(t.text_secondary).max_lines(1)),
        None => row().child(text("Nothing here can be messaged.").font(look::BODY).color(t.danger)),
    });
    body = body.child(text_input(&form.edit, look::BODY).key("message-input").color(t.text).placeholder("Message…", t.text_secondary)
        .w_full().min_h(64.0).px(8.0).py(6.0).radius(6.0).border(1.0, if form.edit.focused { t.accent } else { t.card_border })
        .on_edit(|s: &mut State| s.sheet_edit(0))
        .on_input_key(|s: &mut State, ev, tx: &mut Tx| match ev.key {
            rune::Key::Escape => { s.sheet = None; tx.blur(); true }
            rune::Key::Enter if ev.mods.cmd => { s.send_message(); tx.blur(); true }
            _ => false,
        }));
    let send = text("Send").key("message-send").font(look::STRONG).px(12.0).py(4.0).radius(6.0).color(rune::Color::WHITE).fill(t.accent).opacity(if form.can_send() { 1.0 } else { 0.5 })
        .on_press(|s: &mut State| s.send_message());
    body.child(row().w_full().gap(8.0).center_y().child(el().grow(1.0)).child(send)).child(el().h(2.0))
}
