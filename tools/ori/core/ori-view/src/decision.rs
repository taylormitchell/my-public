//! A decision (DCN-01): a `<slug>.decision.md` file whose body is checklist Markdown. Everything before the first `##` heading is the
//! context, each `##` heading a question, each top-level `- [ ]` task under it an option (the first the recommendation), indented lines
//! under an option its description, and `>` lines Taylor's note or free-text answer. The parser is lenient: anything else in a question
//! is prose, and no file fails to read. Answering edits the same text, so the file stays the source of truth in any editor.

use serde::{Deserialize, Serialize};

pub const EXTENSION: &str = ".decision.md";
const RECOMMENDED: &str = "(recommended)";
const CHOOSE_ANY: &str = "(choose any)";

/// Whether a file name is a decision's.
pub fn is_decision_name(name: &str) -> bool {
    name.len() > EXTENSION.len() && name.to_ascii_lowercase().ends_with(EXTENSION)
}

#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Decision {
    /// The Markdown before the first question.
    pub context: String,
    pub questions: Vec<Question>,
}

#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Question {
    pub title: String,
    /// `(choose any)`: several options may be chosen.
    pub multiple: bool,
    pub options: Vec<Choice>,
    /// Taylor's note, or the answer to a question with no options.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub note: Option<String>,
    /// Any other Markdown inside the question.
    #[serde(default, skip_serializing_if = "String::is_empty")]
    pub prose: String,
}

#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Choice {
    pub label: String,
    #[serde(default, skip_serializing_if = "String::is_empty")]
    pub description: String,
    pub recommended: bool,
    pub chosen: bool,
}

impl Question {
    pub fn answered(&self) -> bool {
        self.options.iter().any(|option| option.chosen) || self.note.is_some()
    }

    /// The answer in a few words: the chosen labels, else the note; none when skipped.
    pub fn answer(&self) -> Option<String> {
        let chosen: Vec<&str> = self.options.iter().filter(|option| option.chosen).map(|option| option.label.as_str()).collect();
        if chosen.is_empty() { self.note.clone() } else { Some(chosen.join(", ")) }
    }
}

impl Decision {
    pub fn answered_count(&self) -> usize {
        self.questions.iter().filter(|question| question.answered()).count()
    }

    /// The answer as a chip reads it: each question's answer in short, or "skipped".
    pub fn answer_summary(&self) -> String {
        let parts: Vec<String> = self.questions.iter().map(|question| question.answer().map_or_else(|| "skipped".into(), |answer| first_line(&answer).to_string())).collect();
        cut(&parts.join(" · "), 48)
    }
}

fn first_line(text: &str) -> &str {
    text.lines().next().unwrap_or_default()
}

/// `text` cut to `limit` characters with an ellipsis.
pub fn cut(text: &str, limit: usize) -> String {
    if text.chars().count() <= limit {
        return text.to_string();
    }
    let kept: String = text.chars().take(limit - 1).collect();
    format!("{}…", kept.trim_end())
}

/// The file's frontmatter lines (between the opening and closing `---`) and the line index where the body starts.
fn split(lines: &[&str]) -> (Option<(usize, usize)>, usize) {
    if lines.first().map(|line| line.trim_end()) != Some("---") {
        return (None, 0);
    }
    match lines.iter().skip(1).position(|line| matches!(line.trim_end(), "---" | "...")) {
        Some(offset) => (Some((1, offset + 1)), offset + 2),
        None => (None, 0),
    }
}

fn option_line(line: &str) -> Option<(bool, &str)> {
    let rest = line.strip_prefix("- [").or_else(|| line.strip_prefix("* ["))?;
    let mut chars = rest.chars();
    let mark = chars.next()?;
    let rest = chars.as_str().strip_prefix(']')?;
    let label = rest.strip_prefix(' ').unwrap_or(rest);
    match mark {
        ' ' => Some((false, label)),
        'x' | 'X' => Some((true, label)),
        _ => None,
    }
}

fn question_line(line: &str) -> Option<&str> {
    line.strip_prefix("## ").or_else(|| (line.trim_end() == "##").then_some(""))
}

fn quote_line(line: &str) -> Option<&str> {
    let rest = line.trim_start().strip_prefix('>')?;
    Some(rest.strip_prefix(' ').unwrap_or(rest))
}

fn indented(line: &str) -> bool {
    line.starts_with("  ") || line.starts_with('\t')
}

/// Where each part of a question sits in the file, so an answer edits only its own lines.
#[derive(Debug, Default)]
struct Spans {
    options: Vec<usize>,
    /// The last line of the option block (options and their descriptions).
    options_end: Option<usize>,
    quotes: Vec<usize>,
    heading: usize,
    end: usize,
}

fn parse_lines(lines: &[&str]) -> (Decision, Vec<Spans>) {
    let (_, start) = split(lines);
    let mut decision = Decision::default();
    let mut spans: Vec<Spans> = vec![];
    let mut context = vec![];
    let mut fence = false;
    let mut last_option = false;
    for (index, line) in lines.iter().enumerate().skip(start) {
        if line.trim_start().starts_with("```") {
            fence = !fence;
        }
        if !fence {
            if let Some(title) = question_line(line) {
                let title = title.trim();
                let (title, multiple) = match title.strip_suffix(CHOOSE_ANY) {
                    Some(stripped) => (stripped.trim_end(), true),
                    None => (title, false),
                };
                if let Some(previous) = spans.last_mut() {
                    previous.end = index;
                }
                decision.questions.push(Question { title: title.to_string(), multiple, ..Question::default() });
                spans.push(Spans { heading: index, end: lines.len(), ..Spans::default() });
                last_option = false;
                continue;
            }
        }
        let (Some(question), Some(span)) = (decision.questions.last_mut(), spans.last_mut()) else {
            context.push(*line);
            continue;
        };
        if fence || line.trim_start().starts_with("```") {
            push_line(&mut question.prose, line);
            last_option = false;
        } else if let Some((chosen, label)) = option_line(line) {
            let label = label.trim();
            let (label, recommended) = match label.strip_suffix(RECOMMENDED) {
                Some(stripped) => (stripped.trim_end(), true),
                None => (label, false),
            };
            question.options.push(Choice { label: label.to_string(), description: String::new(), recommended, chosen });
            span.options.push(index);
            span.options_end = Some(index);
            last_option = true;
        } else if last_option && indented(line) && !line.trim().is_empty() {
            let option = question.options.last_mut().unwrap();
            push_line(&mut option.description, line.trim());
            span.options_end = Some(index);
        } else if let Some(quote) = quote_line(line) {
            let note = question.note.get_or_insert_with(String::new);
            if span.quotes.is_empty() {
                note.push_str(quote);
            } else {
                note.push('\n');
                note.push_str(quote);
            }
            span.quotes.push(index);
            last_option = false;
        } else if line.trim().is_empty() {
            last_option = false;
        } else {
            push_line(&mut question.prose, line);
            last_option = false;
        }
    }
    for question in &mut decision.questions {
        if question.note.as_deref().is_some_and(|note| note.trim().is_empty()) {
            question.note = None;
        }
        question.prose = question.prose.trim().to_string();
    }
    decision.context = context.join("\n").trim().to_string();
    (decision, spans)
}

fn push_line(text: &mut String, line: &str) {
    if !text.is_empty() {
        text.push('\n');
    }
    text.push_str(line);
}

/// The decision a file's text holds; frontmatter is read by the caller.
pub fn parse(text: &str) -> Decision {
    let lines: Vec<&str> = text.lines().collect();
    parse_lines(&lines).0
}

/// What answering, sending, reopening or withdrawing does to a decision's file. Times are ISO instants the caller supplies.
#[derive(Debug, Clone, PartialEq, Deserialize)]
#[serde(tag = "action", rename_all = "kebab-case", rename_all_fields = "camelCase")]
pub enum Change {
    /// Ticks an option; in a single-choice question the others are cleared, in `(choose any)` it toggles. `chosen: false` clears it.
    Choose { question: usize, option: usize, #[serde(default)] chosen: Option<bool> },
    /// Sets the question's note, or removes it when blank.
    Note { question: usize, text: String },
    /// `now` is `answeredAt`; the engine fills it when a client leaves it out.
    Send { #[serde(default)] now: Option<String> },
    /// Ticks the first option of every question with nothing chosen and no note, then sends.
    AcceptRecommendations { #[serde(default)] now: Option<String> },
    Reopen,
    Withdraw { #[serde(default)] reason: Option<String>, #[serde(default)] superseded_by: Option<String> },
    /// The delivery job's record that the asking session received the answer.
    Delivered { at: String },
    DeliveryFailed { error: String },
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum ChangeError {
    /// The change does not apply to the decision as it is now (an answered decision cannot be ticked, and so on).
    Conflict(String),
    Invalid(String),
}

impl std::fmt::Display for ChangeError {
    fn fmt(&self, formatter: &mut std::fmt::Formatter) -> std::fmt::Result {
        match self {
            ChangeError::Conflict(message) | ChangeError::Invalid(message) => formatter.write_str(message),
        }
    }
}

/// The decision's status as its frontmatter says: `open`, `answered` or `withdrawn`; anything else reads as open.
pub fn status_of(text: &str) -> &'static str {
    match frontmatter_value(text, "status").as_deref().map(str::trim) {
        Some("answered") => "answered",
        Some("withdrawn") => "withdrawn",
        _ => "open",
    }
}

/// A decision item's status as its stored frontmatter says, read like `status_of`.
pub fn status_value(item: &serde_json::Value) -> &'static str {
    match item.get("frontmatter").and_then(|fields| fields.get("status")).and_then(serde_json::Value::as_str).map(str::trim) {
        Some("answered") => "answered",
        Some("withdrawn") => "withdrawn",
        _ => "open",
    }
}

/// A top-level scalar of the frontmatter, unquoted.
pub fn frontmatter_value(text: &str, key: &str) -> Option<String> {
    let lines: Vec<&str> = text.lines().collect();
    let (Some((from, to)), _) = split(&lines) else { return None };
    lines[from..to].iter().find_map(|line| scalar(line, key))
}

fn scalar(line: &str, key: &str) -> Option<String> {
    let value = line.strip_prefix(key)?.strip_prefix(':')?.trim();
    if value.starts_with('"') {
        return serde_json::from_str::<String>(value).ok();
    }
    if let Some(inner) = value.strip_prefix('\'').and_then(|value| value.strip_suffix('\'')) {
        return Some(inner.replace("''", "'"));
    }
    Some(value.to_string())
}

/// A YAML scalar for `value`: plain when that reads back the same, else double-quoted.
pub fn yaml_scalar(value: &str) -> String {
    let plain = !value.is_empty()
        && value.trim() == value
        && !value.contains(": ")
        && !value.contains(" #")
        && !value.ends_with(':')
        && !value.contains('\n')
        && !value.starts_with(|c: char| "-?:,[]{}#&*!|>'\"%@`".contains(c))
        && !matches!(value.to_ascii_lowercase().as_str(), "true" | "false" | "yes" | "no" | "on" | "off" | "null" | "~")
        && value.parse::<f64>().is_err();
    if plain { value.to_string() } else { serde_json::to_string(value).unwrap() }
}

/// Applies `change` to a decision file's text and answers the new text.
pub fn apply(text: &str, change: &Change) -> Result<String, ChangeError> {
    let newline = if text.contains("\r\n") { "\r\n" } else { "\n" };
    let mut lines: Vec<String> = text.lines().map(str::to_string).collect();
    let status = status_of(text);
    let open = || if status == "open" { Ok(()) } else { Err(ChangeError::Conflict(format!("The decision is {status}; reopen it to change the answer"))) };
    match change {
        Change::Choose { question, option, chosen } => {
            open()?;
            let borrowed: Vec<&str> = lines.iter().map(String::as_str).collect();
            let (decision, spans) = parse_lines(&borrowed);
            let found = decision.questions.get(*question).ok_or_else(|| ChangeError::Invalid(format!("No question {question}")))?;
            let choice = found.options.get(*option).ok_or_else(|| ChangeError::Invalid(format!("No option {option} in question {question}")))?;
            let tick = chosen.unwrap_or(if found.multiple { !choice.chosen } else { true });
            let span = &spans[*question];
            for (index, line) in span.options.iter().enumerate() {
                let set = if index == *option { tick } else if found.multiple || !tick { found.options[index].chosen } else { false };
                lines[*line] = set_tick(&lines[*line], set);
            }
        }
        Change::Note { question, text: note } => {
            open()?;
            let borrowed: Vec<&str> = lines.iter().map(String::as_str).collect();
            let (decision, spans) = parse_lines(&borrowed);
            decision.questions.get(*question).ok_or_else(|| ChangeError::Invalid(format!("No question {question}")))?;
            let span = &spans[*question];
            let quoted: Vec<String> = if note.trim().is_empty() { vec![] } else { note.trim().lines().map(|line| if line.is_empty() { ">".to_string() } else { format!("> {line}") }).collect() };
            if let Some(&first) = span.quotes.first() {
                // The note is one block, written where its first line was.
                for index in span.quotes.iter().rev() {
                    lines.remove(*index);
                }
                if quoted.is_empty() {
                    if first > 0 && lines[first - 1].trim().is_empty() && lines.get(first).is_none_or(|line| line.trim().is_empty()) {
                        lines.remove(first - 1);
                    }
                } else {
                    lines.splice(first..first, quoted);
                }
            } else if !quoted.is_empty() {
                let after = span.options_end.unwrap_or(span.heading);
                let mut block = vec![String::new()];
                block.extend(quoted);
                if lines.get(after + 1).is_some_and(|line| !line.trim().is_empty()) {
                    block.push(String::new());
                }
                lines.splice(after + 1..after + 1, block);
            }
        }
        Change::Send { now } => {
            open()?;
            send(&mut lines, now.as_deref().ok_or_else(|| ChangeError::Invalid("Sending needs the time".into()))?);
        }
        Change::AcceptRecommendations { now } => {
            open()?;
            let now = now.as_deref().ok_or_else(|| ChangeError::Invalid("Sending needs the time".into()))?;
            let borrowed: Vec<&str> = lines.iter().map(String::as_str).collect();
            let (decision, spans) = parse_lines(&borrowed);
            for (question, span) in decision.questions.iter().zip(&spans) {
                if !question.answered() {
                    if let Some(&first) = span.options.first() {
                        lines[first] = set_tick(&lines[first], true);
                    }
                }
            }
            send(&mut lines, now);
        }
        Change::Reopen => {
            if status == "open" {
                return Err(ChangeError::Conflict("The decision is already open".into()));
            }
            set_field(&mut lines, "status", Some("open"));
            for key in ["answeredAt", "deliveredAt", "deliveryError", "withdrawnReason", "supersededBy"] {
                set_field(&mut lines, key, None);
            }
        }
        Change::Withdraw { reason, superseded_by } => {
            if status == "withdrawn" {
                return Err(ChangeError::Conflict("The decision is already withdrawn".into()));
            }
            set_field(&mut lines, "status", Some("withdrawn"));
            set_field(&mut lines, "withdrawnReason", reason.as_deref().map(str::trim).filter(|reason| !reason.is_empty()));
            set_field(&mut lines, "supersededBy", superseded_by.as_deref().map(str::trim).filter(|path| !path.is_empty()));
        }
        Change::Delivered { at } => {
            set_field(&mut lines, "deliveredAt", Some(at));
            set_field(&mut lines, "deliveryError", None);
        }
        Change::DeliveryFailed { error } => {
            set_field(&mut lines, "deliveryError", Some(&cut(first_line(error), 200)));
        }
    }
    let mut out = lines.join(newline);
    if text.ends_with('\n') || text.is_empty() {
        out.push_str(newline);
    }
    Ok(out)
}

fn send(lines: &mut Vec<String>, now: &str) {
    set_field(lines, "status", Some("answered"));
    set_field(lines, "answeredAt", Some(now));
    set_field(lines, "deliveredAt", None);
    set_field(lines, "deliveryError", None);
}

fn set_tick(line: &str, chosen: bool) -> String {
    let marker = if chosen { "x" } else { " " };
    format!("{}{}{}", &line[..3], marker, &line[4..])
}

/// Sets a top-level frontmatter scalar in place, appends it before the closing `---`, or removes it with `None`. A file without
/// frontmatter gets one.
fn set_field(lines: &mut Vec<String>, key: &str, value: Option<&str>) {
    let borrowed: Vec<&str> = lines.iter().map(String::as_str).collect();
    let (range, _) = split(&borrowed);
    let (from, to) = match range {
        Some(range) => range,
        None => {
            if value.is_none() {
                return;
            }
            lines.splice(0..0, ["---".to_string(), "---".to_string()]);
            (1, 1)
        }
    };
    let found = (from..to).find(|index| lines[*index].strip_prefix(key).is_some_and(|rest| rest.starts_with(':')));
    match (found, value) {
        (Some(index), Some(value)) => lines[index] = format!("{key}: {}", yaml_scalar(value)),
        (Some(index), None) => {
            let mut end = index + 1;
            while end < to && (indented(&lines[end]) || lines[end].trim_start().starts_with("- ") && lines[end].starts_with(' ')) {
                end += 1;
            }
            lines.drain(index..end);
        }
        (None, Some(value)) => lines.insert(to, format!("{key}: {}", yaml_scalar(value))),
        (None, None) => {}
    }
}

/// What an agent sends to ask a decision.
#[derive(Debug, Clone, Default, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct NewDecision {
    pub title: String,
    #[serde(default)]
    pub context: Option<String>,
    pub questions: Vec<NewQuestion>,
    #[serde(default)]
    pub links: Vec<String>,
    #[serde(default)]
    pub about: Option<String>,
}

#[derive(Debug, Clone, Default, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct NewQuestion {
    pub title: String,
    /// The options, the first the recommendation; none asks for free text.
    #[serde(default)]
    pub options: Vec<NewOption>,
    #[serde(default)]
    pub multiple: bool,
}

/// An option as a label alone or with a description.
#[derive(Debug, Clone, Deserialize, Serialize)]
#[serde(untagged)]
pub enum NewOption {
    Label(String),
    Described { label: String, #[serde(default)] description: Option<String> },
}

impl NewOption {
    fn parts(&self) -> (&str, Option<&str>) {
        match self {
            NewOption::Label(label) => (label, None),
            NewOption::Described { label, description } => (label, description.as_deref()),
        }
    }
}

fn single_line(text: &str) -> String {
    text.split_whitespace().collect::<Vec<_>>().join(" ")
}

/// A new decision's file text. `id`, `author` and `created_at` are the caller's.
pub fn render(input: &NewDecision, id: &str, author: Option<&str>, created_at: &str) -> Result<String, String> {
    let title = single_line(&input.title);
    if title.is_empty() {
        return Err("A decision needs a title".into());
    }
    if input.questions.is_empty() {
        return Err("A decision needs at least one question".into());
    }
    let mut out = vec!["---".to_string(), format!("id: {}", yaml_scalar(id)), format!("title: {}", yaml_scalar(&title)), "status: open".into()];
    if let Some(author) = author.filter(|author| !author.trim().is_empty()) {
        out.push(format!("author: {}", yaml_scalar(author.trim())));
    }
    out.push(format!("createdAt: {}", yaml_scalar(created_at)));
    let links: Vec<&str> = input.links.iter().map(|link| link.trim()).filter(|link| !link.is_empty()).collect();
    if !links.is_empty() {
        out.push("links:".into());
        out.extend(links.iter().map(|link| format!("  - {}", yaml_scalar(link))));
    }
    if let Some(about) = input.about.as_deref().map(str::trim).filter(|about| !about.is_empty()) {
        out.push(format!("about: {}", yaml_scalar(about)));
    }
    out.push("---".into());
    if let Some(context) = input.context.as_deref().map(str::trim).filter(|context| !context.is_empty()) {
        out.push(context.to_string());
    }
    for question in &input.questions {
        let heading = single_line(&question.title);
        if heading.is_empty() {
            return Err("Every question needs a title".into());
        }
        out.push(String::new());
        out.push(format!("## {heading}{}", if question.multiple { format!(" {CHOOSE_ANY}") } else { String::new() }));
        for (index, option) in question.options.iter().enumerate() {
            let (label, description) = option.parts();
            let label = single_line(label);
            let label = label.strip_suffix(RECOMMENDED).map(str::trim_end).unwrap_or(&label);
            if label.is_empty() {
                return Err(format!("An option of \"{heading}\" has no label"));
            }
            out.push(format!("- [ ] {label}{}", if index == 0 { format!(" {RECOMMENDED}") } else { String::new() }));
            for line in description.unwrap_or_default().trim().lines().filter(|line| !line.trim().is_empty()) {
                out.push(format!("  {}", line.trim()));
            }
        }
    }
    Ok(format!("{}\n", out.join("\n")))
}

/// The message the asking session receives once Taylor answers.
pub fn prompt(title: &str, path: &str, decision: &Decision) -> String {
    let mut out = format!("Taylor answered your decision \"{title}\"\n({path}):");
    for (index, question) in decision.questions.iter().enumerate() {
        let chosen: Vec<String> = question.options.iter().filter(|option| option.chosen).map(|option| if option.recommended { format!("{} (recommended)", option.label) } else { option.label.clone() }).collect();
        let note = question.note.as_deref().map(|note| note.lines().collect::<Vec<_>>().join(" "));
        let answer = match (chosen.is_empty(), note) {
            (true, None) => "skipped".to_string(),
            (true, Some(note)) => note,
            (false, None) => chosen.join(", "),
            (false, Some(note)) => format!("{}. Note: {note}", chosen.join(", ")),
        };
        out.push_str(&format!("\n{}. {}: {answer}", index + 1, question.title));
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    const FILE: &str = "---\nid: d1\ntitle: Fun money fund setup\nstatus: open\nauthor: opencode://session/ses_1\ncreatedAt: 2026-12-07T21:04:00Z\nlinks:\n  - https://example.com\n---\nA monthly fund.\n\n## Start month\n- [ ] January (recommended)\n- [ ] December\n\n## Amount per month\n- [ ] $200 (recommended)\n  The usual.\n- [ ] $150\n\n## Which shops? (choose any)\n- [ ] Groceries (recommended)\n- [ ] Dining\n\n## Anything else?\n";

    #[test]
    fn parses_the_checklist() {
        let decision = parse(FILE);
        assert_eq!(decision.context, "A monthly fund.");
        assert_eq!(decision.questions.len(), 4);
        let amount = &decision.questions[1];
        assert_eq!(amount.options[0], Choice { label: "$200".into(), description: "The usual.".into(), recommended: true, chosen: false });
        assert!(decision.questions[2].multiple);
        assert_eq!(decision.questions[2].title, "Which shops?");
        assert!(decision.questions[3].options.is_empty());
    }

    #[test]
    fn answers_and_sends() {
        let text = apply(FILE, &Change::Choose { question: 1, option: 1, chosen: None }).unwrap();
        let text = apply(&text, &Change::Note { question: 1, text: "Start at 150 and revisit in March.".into() }).unwrap();
        let text = apply(&text, &Change::Choose { question: 2, option: 1, chosen: None }).unwrap();
        let text = apply(&text, &Change::Note { question: 3, text: "No".into() }).unwrap();
        let text = apply(&text, &Change::AcceptRecommendations { now: Some("2026-12-10T08:12:00Z".into()) }).unwrap();
        assert!(text.contains("- [x] $150\n\n> Start at 150 and revisit in March.\n\n## Which"), "{text}");
        assert!(text.contains("## Anything else?\n\n> No\n"), "{text}");
        assert!(text.contains("status: answered\n"));
        assert!(text.contains("answeredAt: 2026-12-10T08:12:00Z\n---"));
        let decision = parse(&text);
        assert!(decision.questions[0].options[0].chosen);
        assert!(!decision.questions[1].options[0].chosen);
        assert_eq!(decision.questions[1].note.as_deref(), Some("Start at 150 and revisit in March."));
        assert_eq!(decision.questions[2].options.iter().filter(|option| option.chosen).count(), 1);
        assert_eq!(status_of(&text), "answered");
        assert_eq!(apply(&text, &Change::Choose { question: 0, option: 1, chosen: None }).map(|_| ()), Err(ChangeError::Conflict("The decision is answered; reopen it to change the answer".into())));
        assert_eq!(
            prompt("Fun money fund setup", "a/fun.decision.md", &decision),
            "Taylor answered your decision \"Fun money fund setup\"\n(a/fun.decision.md):\n1. Start month: January (recommended)\n2. Amount per month: $150. Note: Start at 150 and revisit in March.\n3. Which shops?: Dining\n4. Anything else?: No"
        );
        let reopened = apply(&apply(&text, &Change::Delivered { at: "2026-12-10T08:12:03Z".into() }).unwrap(), &Change::Reopen).unwrap();
        assert!(!reopened.contains("answeredAt") && !reopened.contains("deliveredAt") && reopened.contains("status: open"));
        let cleared = apply(&reopened, &Change::Note { question: 1, text: " ".into() }).unwrap();
        assert!(cleared.contains("- [x] $150\n\n## Which"), "{cleared}");
    }

    #[test]
    fn single_choice_moves_the_tick() {
        let text = apply(FILE, &Change::Choose { question: 0, option: 0, chosen: None }).unwrap();
        let text = apply(&text, &Change::Choose { question: 0, option: 1, chosen: None }).unwrap();
        assert!(text.contains("- [ ] January (recommended)\n- [x] December"));
        let text = apply(&text, &Change::Choose { question: 0, option: 1, chosen: Some(false) }).unwrap();
        assert!(text.contains("- [ ] January (recommended)\n- [ ] December"));
    }

    #[test]
    fn renders_and_withdraws() {
        let input: NewDecision = serde_json::from_value(serde_json::json!({
            "title": "Backfill: old items?", "context": "Shared albums.", "links": ["https://x.test/a"],
            "questions": [{ "title": "Backfill", "options": ["Going forward only", { "label": "Backfill now", "description": "Slow" }] }, { "title": "Notes" }]
        }))
        .unwrap();
        let text = render(&input, "d2", Some("opencode://session/ses_2"), "2026-12-10T00:00:00Z").unwrap();
        assert_eq!(text, "---\nid: d2\ntitle: \"Backfill: old items?\"\nstatus: open\nauthor: opencode://session/ses_2\ncreatedAt: 2026-12-10T00:00:00Z\nlinks:\n  - https://x.test/a\n---\nShared albums.\n\n## Backfill\n- [ ] Going forward only (recommended)\n- [ ] Backfill now\n  Slow\n\n## Notes\n");
        assert_eq!(frontmatter_value(&text, "title").as_deref(), Some("Backfill: old items?"));
        let withdrawn = apply(&text, &Change::Withdraw { reason: Some("Merged".into()), superseded_by: Some("a/b.decision.md".into()) }).unwrap();
        assert!(withdrawn.contains("status: withdrawn\n") && withdrawn.contains("withdrawnReason: Merged\nsupersededBy: a/b.decision.md\n---"));
        assert_eq!(parse(&withdrawn).questions[0].options[1].description, "Slow");
    }
}
