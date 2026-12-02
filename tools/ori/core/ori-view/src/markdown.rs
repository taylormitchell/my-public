//! Markdown source styling: which byte ranges of raw Markdown are headings, marks, code, quotes, list markers, task boxes and
//! links, for a client that styles the source as it is typed and leaves the text as it is. `Scope::Document` reads a file or
//! a text item (blocks and inline marks); `Scope::Title` reads a todo title (inline marks, links and code, no blocks).
//!
//! Links read as the web reads them (BLK-12, TDO-17): `[[path]]` and `[[path|label]]` item links, `[label](destination)` where
//! a `/path` or `ori:/path#entry` destination is a workspace item, and `<scheme:...>` autolinks. Bare URLs are not links,
//! as in the web's renderer. One deliberate addition: the web's text items read `[[a|b]]` as the path `a|b`; here it is `a`
//! labelled `b`, as in titles.

use serde::Serialize;

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Scope {
    Document,
    Title,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
#[serde(tag = "kind", rename_all = "camelCase")]
pub enum Target {
    /// A workspace path: an item link, a `/path` or an `ori:/path#entry` destination.
    Item { path: String },
    /// A path relative to the file the link is in (`Scope::Document` only); `resolve` turns it into a workspace path.
    Relative { href: String },
    /// Anything else: an external address, or a fragment.
    Url { href: String },
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
#[serde(tag = "kind", rename_all = "camelCase")]
pub enum Style {
    /// An ATX heading's whole line.
    Heading { level: u8 },
    /// Syntax a styled editor dims: heading and quote markers, emphasis delimiters, backticks, link brackets and destinations.
    Marker,
    Strong,
    Emphasis,
    /// Inline code, backticks included.
    Code,
    /// The code lines of a fenced block (or frontmatter, as `yaml`), without the fences.
    CodeBlock { lang: Option<String> },
    /// A code fence line, or a frontmatter delimiter.
    Fence,
    /// A block quote line; `depth` counts its `>`s.
    Quote { depth: u8 },
    /// A list item's bullet or number; `indent` is the byte width of the line up to its text, for a hanging indent.
    ListMarker { indent: u32 },
    /// A task item's `[ ]` or `[x]`.
    Task { checked: bool },
    /// A link's whole syntax; the label is `label_start..label_end`.
    Link { target: Target, label_start: usize, label_end: usize },
    /// An image's whole syntax, `![alt](source)`.
    Image { target: Target },
    /// A thematic break, `---`.
    Rule,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
pub struct Token {
    pub start: usize,
    pub end: usize,
    pub style: Style,
}

/// The styled ranges of `text`, in source order; a range may sit inside another (a strong run in a heading).
pub fn tokens(text: &str, scope: Scope) -> Vec<Token> {
    tokens_near(text, scope, 0..text.len())
}

/// `tokens`, in full only on the lines that touch `near`: elsewhere just the headings, fences and code blocks, which set
/// how tall lines are. A long file's editor styles what is on screen without reading every line's inline marks.
pub fn tokens_near(text: &str, scope: Scope, near: std::ops::Range<usize>) -> Vec<Token> {
    let mut out = Vec::new();
    match scope {
        Scope::Title => inline(text, 0, text.len(), scope, &mut out),
        Scope::Document => blocks(text, near, &mut out),
    }
    out
}

/// The workspace path a link in the file `file` opens, or `None` for an external address.
pub fn resolve(file: &str, target: &Target) -> Option<String> {
    match target {
        Target::Item { path } => Some(path.clone()),
        Target::Url { .. } => None,
        Target::Relative { href } => {
            let target = decode(href.split(['?', '#']).next().unwrap_or_default());
            let mut segments: Vec<&str> = if target.starts_with('/') { Vec::new() } else { file.split('/').collect() };
            if !target.starts_with('/') { segments.pop(); }
            for segment in target.split('/') {
                match segment {
                    ".." => { segments.pop(); }
                    "" | "." => {}
                    other => segments.push(other),
                }
            }
            Some(segments.join("/"))
        }
    }
}

fn push(out: &mut Vec<Token>, start: usize, end: usize, style: Style) {
    if start < end { out.push(Token { start, end, style }); }
}

fn decode(value: &str) -> String {
    let bytes = value.as_bytes();
    let mut decoded = Vec::with_capacity(bytes.len());
    let mut i = 0;
    while i < bytes.len() {
        let hex = |b: u8| (b as char).to_digit(16);
        if bytes[i] == b'%' && i + 2 < bytes.len() {
            if let (Some(high), Some(low)) = (hex(bytes[i + 1]), hex(bytes[i + 2])) {
                decoded.push((high * 16 + low) as u8);
                i += 3;
                continue;
            }
        }
        decoded.push(bytes[i]);
        i += 1;
    }
    String::from_utf8(decoded).unwrap_or_else(|_| value.to_owned())
}

/// The lines of `text` as `(start, end)` with the line break left out.
fn lines(text: &str) -> impl Iterator<Item = (usize, usize)> + '_ {
    let mut next = Some(0);
    std::iter::from_fn(move || {
        let start = next?;
        let newline = text[start..].find('\n').map(|i| start + i);
        next = newline.map(|at| at + 1);
        let end = newline.unwrap_or(text.len());
        Some((start, if end > start && text.as_bytes()[end - 1] == b'\r' { end - 1 } else { end }))
    })
}

struct Fence { mark: u8, len: usize, code: usize, lang: Option<String> }

fn fence_open(line: &str) -> Option<(u8, usize, Option<String>)> {
    let mark = *line.as_bytes().first()?;
    if mark != b'`' && mark != b'~' { return None; }
    let len = line.bytes().take_while(|b| *b == mark).count();
    let info = line[len..].trim();
    if len < 3 || (mark == b'`' && info.contains('`')) { return None; }
    Some((mark, len, info.split_whitespace().next().map(str::to_owned)))
}

fn indent(line: &str) -> usize {
    let spaces = line.bytes().take_while(|b| *b == b' ').count();
    if spaces <= 3 { spaces } else { 0 }
}

fn blocks(text: &str, near: std::ops::Range<usize>, out: &mut Vec<Token>) {
    let all: Vec<(usize, usize)> = lines(text).collect();
    let line_of = |n: usize| &text[all[n].0..all[n].1];
    let mut first = 0;
    let frontmatter = if line_of(0).trim_end() == "---" { (1..all.len()).find(|n| line_of(*n).trim_end() == "---") } else { None };
    if let Some(close) = frontmatter {
        push(out, all[0].0, all[0].1, Style::Fence);
        if close > 1 { push(out, all[1].0, all[close - 1].1, Style::CodeBlock { lang: Some("yaml".into()) }); }
        push(out, all[close].0, all[close].1, Style::Fence);
        first = close + 1;
    }
    let mut fence: Option<Fence> = None;
    let mut previous_end = 0;
    for &(start, end) in &all[first.min(all.len())..] {
        let line = &text[start..end];
        let before = std::mem::replace(&mut previous_end, end);
        if let Some(open) = &fence {
            let at = indent(line);
            let rest = &line[at..];
            let run = rest.bytes().take_while(|b| *b == open.mark).count();
            if run >= open.len && rest[run..].trim().is_empty() {
                push(out, open.code, before, Style::CodeBlock { lang: open.lang.clone() });
                push(out, start, end, Style::Fence);
                fence = None;
            }
            continue;
        }
        let at = indent(line);
        if let Some((mark, len, lang)) = fence_open(&line[at..]) {
            push(out, start, end, Style::Fence);
            fence = Some(Fence { mark, len, code: (end + 1).min(text.len()), lang });
            continue;
        }
        block_line(text, start + at, end, end >= near.start && start <= near.end, out);
    }
    if let Some(open) = fence {
        push(out, open.code, text.len(), Style::CodeBlock { lang: open.lang });
    }
}

/// One line outside code: a heading, a rule, quote markers, a list item and a task box, then its inline marks; only a
/// heading unless `full`.
fn block_line(text: &str, start: usize, end: usize, full: bool, out: &mut Vec<Token>) {
    let bytes = text.as_bytes();
    let line = &text[start..end];
    let hashes = line.bytes().take_while(|b| *b == b'#').count();
    if (1..=6).contains(&hashes) && (hashes == line.len() || matches!(bytes[start + hashes], b' ' | b'\t')) {
        let content = start + hashes + line[hashes..].bytes().take_while(|b| matches!(b, b' ' | b'\t')).count();
        push(out, start, end, Style::Heading { level: hashes as u8 });
        if !full { return; }
        push(out, start, content, Style::Marker);
        inline(text, content, end, Scope::Document, out);
        return;
    }
    if !full { return; }
    let compact: Vec<u8> = line.bytes().filter(|b| !matches!(b, b' ' | b'\t')).collect();
    if compact.len() >= 3 && matches!(compact[0], b'-' | b'*' | b'_') && compact.iter().all(|b| *b == compact[0]) {
        push(out, start, end, Style::Rule);
        return;
    }
    let mut at = start;
    let mut depth = 0u8;
    while at < end && bytes[at] == b'>' {
        depth += 1;
        let marker = at + 1 + usize::from(at + 1 < end && bytes[at + 1] == b' ');
        push(out, at, marker, Style::Marker);
        at = marker;
        while at < end && bytes[at] == b' ' && at + 1 < end && bytes[at + 1] == b'>' { at += 1; }
    }
    if depth > 0 { out.push(Token { start, end, style: Style::Quote { depth } }); }
    let spaces = text[at..end].bytes().take_while(|b| matches!(b, b' ' | b'\t')).count();
    let mark = at + spaces;
    let marker_end = if mark < end && matches!(bytes[mark], b'-' | b'*' | b'+') {
        Some(mark + 1)
    } else {
        let digits = text[mark..end].bytes().take_while(u8::is_ascii_digit).count();
        (1..=9).contains(&digits).then_some(mark + digits).filter(|e| *e < end && matches!(bytes[*e], b'.' | b')')).map(|e| e + 1)
    };
    if let Some(marker_end) = marker_end.filter(|e| *e == end || matches!(bytes[*e], b' ' | b'\t')) {
        let content = (marker_end + 1).min(end);
        let task = &text[content..end];
        let checked = if task.starts_with("[ ]") { Some(false) } else if task.starts_with("[x]") || task.starts_with("[X]") { Some(true) } else { None };
        let boxed = checked.filter(|_| task.len() == 3 || matches!(task.as_bytes()[3], b' ' | b'\t'));
        out.push(Token { start: mark, end: marker_end, style: Style::ListMarker { indent: (content - start) as u32 } });
        at = content;
        if let Some(checked) = boxed {
            push(out, content, content + 3, Style::Task { checked });
            at = (content + 4).min(end);
        }
    }
    inline(text, at, end, Scope::Document, out);
}

fn is_space(b: Option<&u8>) -> bool { b.is_none_or(|b| b.is_ascii_whitespace()) }

/// Inline marks, code and links in `start..end`, which holds no line break that matters (a line, or a title).
fn inline(text: &str, start: usize, end: usize, scope: Scope, out: &mut Vec<Token>) {
    let bytes = text.as_bytes();
    let mut i = start;
    while i < end {
        let b = bytes[i];
        match b {
            b'\\' if i + 1 < end && bytes[i + 1].is_ascii_punctuation() => {
                push(out, i, i + 1, Style::Marker);
                i += 2;
            }
            b'`' => {
                let n = text[i..end].bytes().take_while(|c| *c == b'`').count();
                let mut j = i + n;
                let mut close = None;
                while j < end {
                    if bytes[j] == b'`' {
                        let m = text[j..end].bytes().take_while(|c| *c == b'`').count();
                        if m == n { close = Some(j); break; }
                        j += m;
                    } else {
                        j += 1;
                    }
                }
                match close {
                    Some(j) => {
                        push(out, i, j + n, Style::Code);
                        push(out, i, i + n, Style::Marker);
                        push(out, j, j + n, Style::Marker);
                        i = j + n;
                    }
                    None => i += n,
                }
            }
            b'[' if i + 1 < end && bytes[i + 1] == b'[' => match item_link(text, i, end) {
                Some(next) => { out.extend(next.1); i = next.0; }
                None => i += 2,
            },
            b'!' if i + 1 < end && bytes[i + 1] == b'[' => match markdown_link(text, i + 1, end, scope) {
                Some((next, target, _, _)) => {
                    push(out, i, next, Style::Image { target });
                    push(out, i, next, Style::Marker);
                    i = next;
                }
                None => i += 1,
            },
            b'[' => match markdown_link(text, i, end, scope) {
                Some((next, target, label_start, label_end)) => {
                    push(out, i, next, Style::Link { target, label_start, label_end });
                    push(out, i, label_start, Style::Marker);
                    push(out, label_end, next, Style::Marker);
                    inline(text, label_start, label_end, scope, out);
                    i = next;
                }
                None => i += 1,
            },
            b'<' => match autolink(text, i, end) {
                Some(next) => {
                    let href = text[i + 1..next - 1].to_owned();
                    push(out, i, next, Style::Link { target: Target::Url { href }, label_start: i + 1, label_end: next - 1 });
                    push(out, i, i + 1, Style::Marker);
                    push(out, next - 1, next, Style::Marker);
                    i = next;
                }
                None => i += 1,
            },
            b'*' | b'_' => match emphasis(text, i, end) {
                Some((close, n)) => {
                    push(out, i, close + n, if n == 2 { Style::Strong } else { Style::Emphasis });
                    push(out, i, i + n, Style::Marker);
                    push(out, close, close + n, Style::Marker);
                    inline(text, i + n, close, scope, out);
                    i = close + n;
                }
                None => i += text[i..end].bytes().take_while(|c| *c == b).count(),
            },
            _ => i += 1,
        }
    }
}

/// `[[path]]` or `[[path|label]]` at `i`: where it ends and its tokens.
fn item_link(text: &str, i: usize, end: usize) -> Option<(usize, Vec<Token>)> {
    let inner = i + 2;
    let close = inner + text[inner..end].find("]]")?;
    let body = &text[inner..close];
    if body.trim().is_empty() || body.contains(['[', ']', '\n']) { return None; }
    let (path, label) = match body.find('|') {
        Some(bar) if !body[bar + 1..].trim().is_empty() => (&body[..bar], (inner + bar + 1, close)),
        Some(bar) => (&body[..bar], (inner, inner + bar)),
        None => (body, (inner, close)),
    };
    let path = path.trim().trim_end_matches('/').to_owned();
    if path.is_empty() { return None; }
    let mut tokens = vec![Token { start: i, end: close + 2, style: Style::Link { target: Target::Item { path }, label_start: label.0, label_end: label.1 } }];
    push(&mut tokens, i, label.0, Style::Marker);
    push(&mut tokens, label.1, close + 2, Style::Marker);
    Some((close + 2, tokens))
}

/// `[label](destination)` at `i`: where it ends, its target and its label.
fn markdown_link(text: &str, i: usize, end: usize, scope: Scope) -> Option<(usize, Target, usize, usize)> {
    let bytes = text.as_bytes();
    let label_start = i + 1;
    let label_end = label_start + text[label_start..end].find(|c| c == ']' || c == '[')?;
    if bytes[label_end] != b']' || label_end == label_start || label_end + 1 >= end || bytes[label_end + 1] != b'(' { return None; }
    let dest_start = label_end + 2;
    let dest_end = dest_start + text[dest_start..end].find(|c: char| c == ')' || c == '(' || c.is_whitespace())?;
    if bytes[dest_end] != b')' || dest_end == dest_start { return None; }
    Some((dest_end + 1, target(&text[dest_start..dest_end], scope), label_start, label_end))
}

fn has_scheme(href: &str) -> bool {
    let scheme = href.split(':').next().unwrap_or_default();
    href.contains(':') && scheme.len() > 1 && scheme.starts_with(|c: char| c.is_ascii_alphabetic()) && scheme.chars().all(|c| c.is_ascii_alphanumeric() || "+.-".contains(c))
}

fn target(destination: &str, scope: Scope) -> Target {
    let rooted = destination.strip_prefix("ori:/").or_else(|| destination.strip_prefix('/').filter(|rest| !rest.starts_with('/')));
    if let Some(rooted) = rooted {
        return Target::Item { path: decode(rooted.split('#').next().unwrap_or_default()).trim_end_matches('/').to_owned() };
    }
    if scope == Scope::Title || has_scheme(destination) || destination.starts_with('#') || destination.starts_with("//") {
        return Target::Url { href: destination.to_owned() };
    }
    Target::Relative { href: destination.to_owned() }
}

/// A CommonMark autolink, `<scheme:...>`, at `i`: where it ends.
fn autolink(text: &str, i: usize, end: usize) -> Option<usize> {
    let close = i + 1 + text[i + 1..end].find(|c: char| c == '>' || c == '<' || c.is_whitespace())?;
    (text.as_bytes()[close] == b'>' && has_scheme(&text[i + 1..close])).then_some(close + 1)
}

/// A `*` or `_` run at `i` that opens emphasis (one) or strong (two): where its closing run starts and how long it is.
fn emphasis(text: &str, i: usize, end: usize) -> Option<(usize, usize)> {
    let bytes = text.as_bytes();
    let mark = bytes[i];
    let run = text[i..end].bytes().take_while(|c| *c == mark).count();
    let word = |b: Option<&u8>| b.is_some_and(|b| b.is_ascii_alphanumeric());
    if is_space(bytes.get(i + run)) || (mark == b'_' && word(i.checked_sub(1).and_then(|p| bytes.get(p)))) { return None; }
    let n = if run >= 2 { 2 } else { 1 };
    let mut j = i + n + 1;
    while j + n <= end {
        if bytes[j] == b'`' {
            j += 1 + text[j + 1..end].find('`').unwrap_or(end - j - 1);
            continue;
        }
        let closes = bytes[j..j + n].iter().all(|c| *c == mark)
            && !is_space(bytes.get(j - 1))
            && (n == 2 || bytes.get(j + 1) != Some(&mark) || bytes.get(j - 1) == Some(&mark))
            && !(mark == b'_' && word(bytes.get(j + n)));
        if closes { return Some((j, n)); }
        j += 1;
    }
    None
}

#[cfg(test)]
mod tests {
    use super::*;

    fn styled(text: &str, scope: Scope) -> Vec<(String, &str)> {
        tokens(text, scope).into_iter().map(|token| {
            let kind = match token.style {
                Style::Heading { .. } => "heading", Style::Marker => "marker", Style::Strong => "strong", Style::Emphasis => "emphasis",
                Style::Code => "code", Style::CodeBlock { .. } => "code-block", Style::Fence => "fence", Style::Quote { .. } => "quote",
                Style::ListMarker { .. } => "list", Style::Task { .. } => "task", Style::Link { .. } => "link", Style::Image { .. } => "image", Style::Rule => "rule",
            };
            (text[token.start..token.end].to_owned(), kind)
        }).collect()
    }

    fn owned(expected: &[(&str, &'static str)]) -> Vec<(String, &'static str)> {
        expected.iter().map(|(text, kind)| (text.to_string(), *kind)).collect()
    }

    #[test]
    fn a_document() {
        let text = "---\ntags: [a]\n---\n# Plan **now**\n> quote\n- [ ] see [[todo/trip|the trip]]\n1. `code` and *it*\n```rust\nfn main() {}\n```\n";
        assert_eq!(styled(text, Scope::Document), owned(&[
            ("---", "fence"), ("tags: [a]", "code-block"), ("---", "fence"),
            ("# Plan **now**", "heading"), ("# ", "marker"), ("**now**", "strong"), ("**", "marker"), ("**", "marker"),
            ("> ", "marker"), ("> quote", "quote"),
            ("-", "list"), ("[ ]", "task"), ("[[todo/trip|the trip]]", "link"), ("[[todo/trip|", "marker"), ("]]", "marker"),
            ("1.", "list"), ("`code`", "code"), ("`", "marker"), ("`", "marker"), ("*it*", "emphasis"), ("*", "marker"), ("*", "marker"),
            ("```rust", "fence"), ("fn main() {}", "code-block"), ("```", "fence"),
        ]));
    }

    #[test]
    fn title_links_read_as_the_web_reads_them() {
        let links: Vec<Target> = tokens("[[a/b/]] [x](/c%20d#e) [y](ori:/f) [z](https://g.h) [w](rel) <https://i.j>", Scope::Title).into_iter()
            .filter_map(|token| match token.style { Style::Link { target, .. } => Some(target), _ => None }).collect();
        let item = |path: &str| Target::Item { path: path.into() };
        let url = |href: &str| Target::Url { href: href.into() };
        assert_eq!(links, vec![item("a/b"), item("c d"), item("f"), url("https://g.h"), url("rel"), url("https://i.j")]);
        let relative = Target::Relative { href: "../img/a.png".into() };
        assert_eq!(resolve("notes/day/today.md", &relative).as_deref(), Some("notes/img/a.png"));
        assert_eq!(styled("snake_case_name, a * b and **", Scope::Title), owned(&[]));
    }
}
