//! A decision's page (DCN-05), web's `DecisionPage.tsx`: the form drawn from the file's item, where each choice and note is written
//! through `/decision/update` as it is made (DCN-03) and the page then reloads. An answered or withdrawn decision reads only until Reopen.

use crate::app::State;
use crate::commands::Effect;
use crate::look::{self, Look};
use crate::tab::Tab;
use ori_view::decision::{Decision, Question};
use rune::{Color, El, Icon, TextEdit, Tx, col, el, icon, row, text, text_input};
use serde_json::{Value, json};

macro_rules! diamonds {
    ($($name:ident = $fill:literal $dash:literal,)*) => {
        $(static $name: Icon = Icon::svg(stringify!($name), concat!(
            r#"<svg viewBox="0 0 24 24" fill=""#, $fill, r#"" stroke="white" stroke-width="1.8" stroke-linejoin="round" stroke-dasharray=""#, $dash, r#""><path d="M12 3l9 9-9 9-9-9z"/></svg>"#));)*
    };
}

diamonds! {
    DIAMOND = "none" "0",
    DIAMOND_FILLED = "white" "0",
    DIAMOND_DASHED = "none" "3 2.6",
}

/// web's `--folder`, the attention colour of an open decision.
pub fn attention(t: &Look) -> Color { rune::color::hex(if t.dark { "#d6a756" } else { "#b7832f" }).unwrap() }

/// A decision's diamond for its status: an outline in the attention colour while open, filled grey once answered, dashed once withdrawn.
pub fn glyph(status: &str, size: f32, t: &Look) -> El {
    match status {
        "answered" => icon(&DIAMOND_FILLED, size).color(t.text_secondary),
        "withdrawn" => icon(&DIAMOND_DASHED, size).color(t.faint),
        _ => icon(&DIAMOND, size).color(attention(t)),
    }
}

/// The page's item as the form reads it.
struct Form {
    status: &'static str,
    title: String,
    author: Option<String>,
    asker: Option<String>,
    created: Option<String>,
    about: String,
    links: Vec<String>,
    answered: Option<String>,
    delivered: Option<String>,
    error: Option<String>,
    reason: Option<String>,
    replacement: Option<String>,
    decision: Decision,
}

fn string(value: &Value) -> Option<String> { value.as_str().filter(|text| !text.trim().is_empty()).map(str::to_owned) }

impl Form {
    fn of(item: &Value) -> Option<Form> {
        if item["type"] != "decision" { return None; }
        let front = &item["frontmatter"];
        let status = match front["status"].as_str() { Some("answered") => "answered", Some("withdrawn") => "withdrawn", _ => "open" };
        let path = item["path"].as_str().unwrap_or_default();
        let author = string(&front["author"]);
        let asker = string(&item["authorTitle"]).or_else(|| author.as_ref().map(|author| if author.starts_with("opencode://session/") { "agent".to_owned() } else { author.clone() }));
        Some(Form {
            status,
            title: string(&item["title"]).unwrap_or_else(|| path.rsplit('/').next().unwrap_or_default().to_owned()),
            author, asker,
            created: string(&front["createdAt"]),
            about: string(&front["about"]).unwrap_or_else(|| path.rsplit_once('/').map_or(String::new(), |(parent, _)| parent.to_owned())),
            links: front["links"].as_array().into_iter().flatten().filter_map(string).collect(),
            answered: string(&front["answeredAt"]),
            delivered: string(&front["deliveredAt"]),
            error: string(&front["deliveryError"]),
            reason: string(&front["withdrawnReason"]),
            replacement: string(&front["supersededBy"]),
            decision: serde_json::from_value(item["decision"].clone()).unwrap_or_default(),
        })
    }
}

/// The note fields of the open decision, which hold what is typed until it is committed.
#[derive(Default)]
pub struct Notes {
    path: String,
    edits: Vec<TextEdit>,
    saved: Vec<String>,
}

impl Notes {
    /// A build landed: fields not being edited show the file's notes.
    pub fn sync(&mut self, item: &Value) {
        let Some(form) = Form::of(item) else { return };
        let path = item["path"].as_str().unwrap_or_default();
        let notes: Vec<String> = form.decision.questions.iter().map(|question| question.note.clone().unwrap_or_default()).collect();
        if self.path != path || self.edits.len() != notes.len() {
            *self = Notes { path: path.to_owned(), edits: notes.iter().map(|note| TextEdit::new(note.clone())).collect(), saved: notes };
            return;
        }
        for (i, note) in notes.into_iter().enumerate() {
            if !self.edits[i].focused && self.edits[i].text == self.saved[i] && self.saved[i] != note { self.edits[i].replace_text(note.clone()); }
            if !self.edits[i].focused && self.edits[i].text == note { self.saved[i] = note; }
        }
    }

    pub fn edit(&mut self, question: usize) -> &mut TextEdit { self.edits.get_mut(question).expect("a note field") }
}

impl Tab {
    /// Whether the page is a decision drawn as its form (its source shows in the editor while it is being edited).
    pub fn shows_decision(&self) -> bool { self.previews_file() && self.header.item["type"] == "decision" }

    /// One change to the decision, written at once and followed by a reload.
    pub fn decide(&mut self, change: Value) {
        let path = self.spec.path.clone();
        self.write("write", move |worker| worker.client.call("/decision/update", json!({ "path": path, "change": change })));
    }

    /// A note field lost focus or took Enter: writes it if it changed.
    pub fn commit_note(&mut self, question: usize) {
        let Some(edit) = self.notes.edits.get(question) else { return };
        let text = edit.text.trim().to_owned();
        if text == self.notes.saved[question] { return; }
        self.notes.saved[question] = text.clone();
        self.decide(json!({ "action": "note", "question": question, "text": text }));
    }

    fn open_link(&mut self, link: &str) {
        if link.contains("://") { self.effects.push(Effect::OpenUrl(link.to_owned())); } else { self.open(link.trim_start_matches('/')); }
    }
}

fn link_label(link: &str) -> String {
    if link.starts_with("opencode://session/") { return "Session".into(); }
    if let Some(rest) = link.strip_prefix("https://").or_else(|| link.strip_prefix("http://")) {
        let (host, path) = rest.split_once('/').unwrap_or((rest, ""));
        let last = path.trim_end_matches('/').rsplit('/').next().unwrap_or_default();
        return if last.is_empty() { host.trim_start_matches("www.").to_owned() } else { format!("{}/{last}", host.trim_start_matches("www.")) };
    }
    link.rsplit('/').find(|part| !part.is_empty()).unwrap_or(link).to_owned()
}

fn time(iso: &str) -> Option<chrono::DateTime<chrono::Local>> { chrono::DateTime::parse_from_rfc3339(iso).ok().map(|at| at.with_timezone(&chrono::Local)) }

fn clock(iso: &str) -> String {
    let Some(at) = time(iso) else { return iso.to_owned() };
    let now = chrono::Local::now();
    if at.date_naive() == now.date_naive() { format!("today {}", at.format("%H:%M")) } else { at.format("%b %-d %H:%M").to_string() }
}

fn ago(iso: &str) -> String {
    let Some(at) = time(iso) else { return String::new() };
    let minutes = (chrono::Local::now() - at).num_minutes().max(0);
    let plural = |n: i64, unit: &str| format!("{n} {unit}{} ago", if n == 1 { "" } else { "s" });
    if minutes < 1 { "just now".into() } else if minutes < 60 { plural(minutes, "minute") } else if minutes < 1440 { plural((minutes as f64 / 60.0).round() as i64, "hour") } else {
        let days = (minutes as f64 / 1440.0).round() as i64;
        if days == 1 { "yesterday".into() } else { plural(days, "day") }
    }
}

fn dim(label: impl Into<String>, t: &Look) -> El { text(label.into()).font(look::BODY).color(t.text_secondary) }

fn pill(label: String, color: Color, fill: Color) -> El {
    row().h(21.0).px(8.0).radius(10.5).center_y().fill(fill).child(text(label).font(look::CHIP).color(color))
}

fn button(label: String, primary: bool, t: &Look) -> El {
    let (color, base) = if primary { (Color::WHITE, t.accent) } else { (t.text, t.bg) };
    let mut button = row().h(34.0).px(16.0).radius(7.0).center().fill(base).child(text(label).font(look::STRONG).color(color));
    if !primary { button = button.border(1.0, t.border).hover_fill(t.hover); }
    button
}

/// The Reopen button of an answered or withdrawn decision's toolbar.
pub fn reopen_button(tab: &Tab, t: &Look) -> Option<El> {
    let form = Form::of(&tab.header.item).filter(|form| form.status != "open" && tab.previews_file())?;
    let _ = form;
    let id = tab.id;
    Some(row().key("decision-reopen").h(24.0).px(10.0).center_y().radius(6.0).fill(t.hover).hover_fill(t.pressed)
        .child(text("Reopen").font(look::SMALL).color(t.text))
        .on_press(move |s: &mut State| { s.act(id, |tab| tab.decide(json!({ "action": "reopen" }))); }))
}

/// The decision's page body, from its title down.
pub fn page(tab: &Tab, t: &Look) -> El {
    let Some(form) = Form::of(&tab.header.item) else { return el() };
    let id = tab.id;
    let open = form.status == "open";
    let mut body = col().key("decision").w_full().gap(0.0).pl(look::GUTTER);
    body = body.child(row().w_full().gap(10.0).center_y().pb(6.0)
        .child(crate::view::reporting(glyph(form.status, 24.0, t), tab.screen.as_ref().and_then(|page| crate::view::part(page, ori_view::Component::Glyph)), &["type", "state"]))
        .child(text(form.title.clone()).key("title").font(look::PAGE_TITLE).color(t.text).grow(1.0).shrink().wrap()));

    let mut meta = row().w_full().gap(8.0).center_y().wrap().pb(6.0);
    if open { meta = meta.child(pill("Open".into(), attention(t), attention(t).alpha(0.14))); }
    if let (Some(author), Some(asker)) = (&form.author, &form.asker) {
        let url = author.clone();
        meta = meta.child(row().gap(4.0).center_y().h(21.0).px(8.0).radius(10.5).fill(t.hover).hover_fill(t.pressed)
            .child(icon(&look::BOT, 12.0).color(t.text_secondary)).child(text(asker.clone()).font(look::CHIP).color(t.text_secondary))
            .on_press_tx(move |s: &mut State, tx: &mut Tx| { s.act(id, |tab| tab.open_link(&url)); s.follow_commands(tx); }));
    }
    if let Some(created) = &form.created { meta = meta.child(dim(format!("asked {}", ago(created)), t)); }
    if !form.about.is_empty() {
        let about = form.about.clone();
        meta = meta.child(dim("· about", t)).child(text(tab.conn.title_of(&form.about)).font(look::BODY).color(t.accent).on_press(move |s: &mut State| { s.act(id, |tab| tab.open(&about)); }));
    }
    body = body.child(meta);

    if !form.links.is_empty() {
        let mut links = row().w_full().gap(8.0).wrap().pb(6.0);
        for link in &form.links {
            let target = link.clone();
            links = links.child(row().h(26.0).px(10.0).radius(6.0).center_y().border(1.0, t.border).hover_fill(t.hover)
                .child(text(link_label(link)).font(look::SMALL).color(t.accent).max_lines(1).truncate())
                .on_press_tx(move |s: &mut State, tx: &mut Tx| { s.act(id, |tab| tab.open_link(&target)); s.follow_commands(tx); }));
        }
        body = body.child(links);
    }

    body = body.child(banner(&form, Some(id), t));

    if let Some(pieces) = crate::markdown::pieces(&form.decision.context, &t.theme).filter(|_| !form.decision.context.trim().is_empty()) {
        let color = if open { t.text } else { t.text_secondary };
        let shown = |words: String| text(words).font(look::PROSE).color(color).w_full().wrap().selectable(true);
        body = body.child(el().h(8.0)).child(crate::view::rendered_markdown(&pieces, shown, id, &tab.spec.path, None, t).key("decision-context"));
    } else if !form.decision.context.trim().is_empty() {
        let styled = crate::markdown::style(&form.decision.context, ori_view::markdown::Scope::Document, true, true, &t.theme, 0..form.decision.context.len());
        let shown = styled.copies_rendered(text(form.decision.context.clone()).key("decision-context").font(look::PROSE).color(if open { t.text } else { t.text_secondary }).w_full().wrap().selectable(true)
            .line_fills(styled.fills.iter().copied()).decorations(styled.spans.clone()), &form.decision.context);
        body = body.child(el().h(8.0)).child(shown);
    }

    let total = form.decision.questions.len();
    for (i, question) in form.decision.questions.iter().enumerate() {
        body = body.child(question_view(Some(tab), i, question, open, t));
    }

    if open {
        let done = form.decision.answered_count();
        let sending = tab.in_flight > 0;
        let label = if sending { "Sending…".into() } else { form.asker.as_ref().map_or("Send".into(), |asker| format!("Send to {asker}")) };
        let send = button(label, true, t).key("decision-send")
            .on_press(move |s: &mut State| { s.act(id, |tab| tab.decide(json!({ "action": "send" }))); });
        let accept = button("Accept recommendations".into(), false, t).key("decision-accept")
            .on_press(move |s: &mut State| { s.act(id, |tab| tab.decide(json!({ "action": "accept-recommendations" }))); });
        body = body.child(row().w_full().gap(12.0).center_y().pt(14.0).child(send).child(accept)
            .child(el().grow(1.0)).child(dim(format!("{done} of {total} · ticks save to the file as you go"), t)));
    }
    body
}

fn banner(form: &Form, id: Option<crate::panes::TabId>, t: &Look) -> El {
    let asker = form.asker.as_deref();
    match form.status {
        "answered" => {
            let mut said = format!("✓ Answered {}", form.answered.as_deref().map_or(String::new(), clock));
            match (&form.delivered, &form.author) {
                (Some(at), _) => said.push_str(&format!(" · delivered to {} {}", asker.unwrap_or("the agent"), clock(at))),
                (None, Some(_)) if form.error.is_none() => said.push_str(&format!(" · sending to {}…", asker.unwrap_or("the agent"))),
                _ => {}
            }
            let mut line = row().w_full().gap(16.0).center_y().wrap().px(16.0).py(10.0).radius(8.0).fill(t.todo.alpha(0.1)).border(1.0, t.todo.alpha(0.3))
                .child(text(said).font(look::BODY).color(t.todo));
            if let Some(error) = &form.error { line = line.child(text(format!("Not delivered: {error}")).font(look::BODY).color(t.danger)); }
            if let (Some(author), Some(id)) = (form.author.clone(), id) {
                line = line.child(el().grow(1.0)).child(text("Open session").font(look::BODY).color(t.accent).on_press_tx(move |s: &mut State, tx: &mut Tx| { s.act(id, |tab| tab.open_link(&author)); s.follow_commands(tx); }));
            }
            col().w_full().py(8.0).child(line)
        }
        "withdrawn" => {
            let said = format!("Withdrawn{}{}", asker.map_or(String::new(), |asker| format!(" by {asker}")), form.reason.as_ref().map_or(String::new(), |reason| format!(": {reason}")));
            let mut line = row().w_full().gap(16.0).center_y().wrap().px(16.0).py(10.0).radius(8.0).fill(t.hover).border(1.0, t.border)
                .child(text(said).font(look::BODY).color(t.text_secondary));
            if let (Some(replacement), Some(id)) = (form.replacement.clone(), id) {
                line = line.child(el().grow(1.0)).child(text("Open the replacement").font(look::BODY).color(t.accent).on_press(move |s: &mut State| { s.act(id, |tab| tab.open(&replacement)); }));
            }
            col().w_full().py(8.0).child(line)
        }
        _ => el(),
    }
}

fn question_view(tab: Option<&Tab>, index: usize, question: &Question, asking: bool, t: &Look) -> El {
    let id = tab.map_or_else(Default::default, |tab| tab.id);
    let open = asking && tab.is_some();
    let mut view = col().key(format!("decision-q:{index}")).w_full().gap(8.0).pt(18.0);
    let mut heading = row().gap(8.0).center_y()
        .child(text((index + 1).to_string()).font(look::SMALL).color(t.faint))
        .child(text(question.title.clone()).font(look::SECTION_TITLE).color(t.text));
    if question.multiple { heading = heading.child(dim("· choose any", t)); }
    view = view.child(heading);
    for (o, option) in question.options.iter().enumerate() {
        let dimmed = !asking && !option.chosen;
        let (label_color, edge) = (if dimmed { t.faint } else { t.text }, if option.chosen { t.accent } else { t.border });
        let mark = if question.multiple { el().size(18.0, 18.0).radius(4.0) } else { el().size(18.0, 18.0).radius(9.0) };
        let mark = if option.chosen {
            mark.fill(t.accent).border(1.5, t.accent).center().child(if question.multiple { text("✓").font(look::CHIP).color(Color::WHITE) } else { text("●").font(look::CHIP).color(Color::WHITE) })
        } else {
            mark.border(1.5, if dimmed { t.border } else { t.faint })
        };
        let mut words = row().gap(8.0).center_y().child(text(option.label.clone()).font(look::BODY).color(label_color));
        if option.recommended { words = words.child(text("recommended").font(look::CHIP).color(if dimmed { t.todo.alpha(0.5) } else { t.todo })); }
        let mut stack = col().grow(1.0).shrink().min_w(0.0).child(words);
        if !option.description.is_empty() { stack = stack.child(text(option.description.clone()).font(look::SMALL).color(t.text_secondary).w_full().wrap()); }
        let mut line = row().key(format!("decision-o:{index}:{o}")).w_full().gap(12.0).px(16.0).py(10.0).radius(8.0).border(1.0, edge)
            .fill(if option.chosen { t.accent.alpha(0.08) } else { t.bg }).child(mark).child(stack);
        if open {
            let multiple = question.multiple;
            line = line.hover_fill(if option.chosen { t.accent.alpha(0.08) } else { t.hover }).on_press(move |s: &mut State| {
                let change = if multiple { json!({ "action": "choose", "question": index, "option": o }) } else { json!({ "action": "choose", "question": index, "option": o, "chosen": true }) };
                s.act(id, |tab| tab.decide(change));
            });
        }
        view = view.child(line);
    }
    if open {
        let placeholder = if question.options.is_empty() { "Your answer" } else { "Add a note or write your own answer" };
        let field = format!("note:{index}");
        let edit = tab.and_then(|tab| tab.notes.edits.get(index));
        if let Some(edit) = edit {
            view = view.child(text_input(edit, look::BODY).key(field.clone()).color(t.text).placeholder(placeholder, t.text_secondary).single_line()
                .w_full().px(12.0).py(8.0).radius(8.0).fill(t.hover).border(1.0, t.border)
                .on_edit(move |s: &mut State| s.field_edit(id, &field))
                .on_input_key(move |_: &mut State, ev, tx| match ev.key { rune::Key::Enter => { tx.blur(); true } _ => false })
                .on_focus_change(move |s: &mut State, now, _| if !now { s.act(id, |tab| tab.commit_note(index)); }));
        }
    } else if let Some(note) = question.note.as_ref().filter(|note| !note.trim().is_empty()) {
        view = view.child(row().w_full().radius(4.0).fill(t.accent.alpha(0.06))
            .child(el().w(3.0).fill(t.accent))
            .child(text(note.clone()).font(look::BODY).color(t.text).px(12.0).py(8.0).grow(1.0).shrink().wrap()));
    } else if !asking && !question.answered() {
        view = view.child(row().w_full().gap(12.0).px(16.0).py(10.0).radius(8.0).border(1.0, t.border).center_y()
            .child(el().size(18.0, 18.0).radius(9.0).border(1.0, t.border))
            .child(text("Skipped").font(look::BODY).color(t.faint)));
    }
    view
}

/// An expanded decision row's content (DCN-05): the page's banner, context and questions, read-only as a file's preview is.
pub fn preview(item: &Value, t: &Look) -> El {
    let Some(form) = Form::of(item) else { return el() };
    let asking = form.status == "open";
    let mut body = col().w_full().gap(0.0).pb(10.0);
    if form.status != "open" { body = body.child(banner(&form, None, t)); }
    let color = if asking { t.text } else { t.text_secondary };
    if let Some(pieces) = crate::markdown::pieces(&form.decision.context, &t.theme) {
        let shown = |words: String| text(words).font(look::PROSE).color(color).w_full().wrap().selectable(true);
        body = body.child(crate::view::rendered_markdown(&pieces, shown, Default::default(), "", None, t).pt(4.0));
    } else if !form.decision.context.trim().is_empty() {
        body = body.child(text(form.decision.context.clone()).font(look::PROSE).color(color).w_full().wrap().selectable(true).pt(4.0));
    }
    for (i, question) in form.decision.questions.iter().enumerate() {
        body = body.child(question_view(None, i, question, asking, t));
    }
    body
}
