//! Raw Markdown styled as it is typed, as Obsidian's source mode does: `ori_view::markdown` says which ranges are headings,
//! marks, code, quotes, lists, task boxes and links; this draws them with Rune's spans and line fills, colours fenced code
//! with `rune_kit::syntax`, and finds the link or task box under a click.

use ori_view::markdown::{self, Block, Scope, Style, Target, Token};
use rune::tok::{self, Theme};
use rune::{LineFill, Span, oklcha};
use rune_kit::syntax::{SyntaxTheme, highlight};
use crate::page::{Kind, Row};
use crate::tab::{Open, Tab};
use std::cell::{Cell, RefCell};
use std::rc::Rc;

const HEADING_SIZES: [f32; 6] = [22.0, 18.0, 16.0, 16.0, 16.0, 16.0];

pub struct Styled {
    pub tokens: Vec<Token>,
    pub spans: Vec<Span>,
    pub fills: Vec<LineFill>,
}

impl Styled {
    /// `shown`, the selectable text `text` drawn with these spans, copying a selection as it reads: without the markers a
    /// preview hides or draws clear.
    pub fn copies_rendered(&self, shown: rune::El, text: &str) -> rune::El {
        let hidden: Vec<(usize, usize)> = self.spans.iter().filter(|span| span.size == Some(0.01) || span.color == Some(rune::Color::TRANSPARENT))
            .map(|span| (span.start as usize, span.end as usize)).collect();
        if hidden.is_empty() { return shown; }
        let text = text.to_owned();
        shown.selection_copy(move |selection| {
            let [selected] = selection.texts() else { return None };
            let range = selected.range();
            let copied: String = text.get(range.clone())?.char_indices().map(|(i, c)| (range.start + i, c))
                .filter(|(at, _)| !hidden.iter().any(|(start, end)| (start..end).contains(&at))).map(|(_, c)| c).collect();
            Some(copied)
        })
    }
}

/// What a press on styled text lands on.
#[derive(Clone, Debug, PartialEq)]
pub enum Hit {
    Link(Target),
    /// A task box: where its `[ ]` starts, and whether it is checked.
    Task { at: usize, checked: bool },
}

/// A run of rendered Markdown (FIL-10): text styled as a preview draws it, from byte `start` of the document, or a table's source.
pub enum Piece {
    Text { start: usize, text: String, styled: Styled },
    Table(String),
}

/// `text` split around its tables (`markdown::split_tables`), each run of text styled with its markers hidden; `None` when it
/// has no table, so it draws as one styled text.
pub fn pieces(text: &str, t: &Theme) -> Option<Vec<Piece>> {
    let blocks = if text.contains('|') { markdown::split_tables(text) } else { return None };
    if !blocks.iter().any(|block| matches!(block, Block::Table { .. })) { return None; }
    Some(blocks.into_iter().map(|block| match block {
        Block::Text { start, text, .. } => {
            let lead = text.len() - text.trim_start_matches(['\n', '\r']).len();
            let text = text[lead..].trim_end().to_owned();
            let styled = style(&text, Scope::Document, true, true, t, 0..text.len());
            Piece::Text { start: start + lead, text, styled }
        }
        Block::Table { start, end, .. } => Piece::Table(text[start..end].to_owned()),
    }).collect())
}

/// The last styling of one editor, kept while its text, appearance and window stay the same.
///
/// Rune's cost per frame grows with the spans it is given, and styling every line of a long file on each keystroke takes
/// longer than a frame should. So a long file is styled in full only near what is on screen (`window`, in bytes); the rest
/// keeps its headings and code blocks, which set how tall lines are. The page records where it drew its viewport
/// (`viewport`), and `poll` hit-tests that rect's top and bottom when it scrolls to move the window.
#[derive(Default)]
pub struct Cache {
    styled: RefCell<Option<(String, bool, bool, (usize, usize), Rc<Styled>)>>,
    pieces: RefCell<Option<(String, bool, Rc<Option<Vec<Piece>>>)>>,
    pub window: Cell<Option<(usize, usize)>>,
    pub viewport: Cell<Option<[f32; 4]>>,
    asked: Cell<Option<[f32; 5]>>,
    top: Cell<usize>,
}

/// From how long a file is styled only near the screen, how much of it is styled before its first hit test, and how many
/// lines past the screen on each side.
const LONG: usize = 24_000;
const FIRST: usize = 12_000;
const MARGIN: usize = 20;

impl Cache {
    /// `hide`: the markers take no room and draw nothing, as a file's preview reads (FIL-05).
    pub fn get(&self, text: &str, scope: Scope, sized: bool, hide: bool, t: &Theme) -> Rc<Styled> {
        let dark = is_dark(t);
        let near = if text.len() > LONG { self.window.get().unwrap_or((0, FIRST)) } else { (0, text.len()) };
        let mut cached = self.styled.borrow_mut();
        if let Some((seen, was_dark, was_hidden, was_near, styled)) = cached.as_ref() && *was_near == near && *was_dark == dark && *was_hidden == hide && seen == text { return styled.clone(); }
        let styled = Rc::new(style(text, scope, sized, hide, t, near.0..near.1));
        *cached = Some((text.to_owned(), dark, hide, near, styled.clone()));
        styled
    }

    /// What the editor was last drawn with.
    /// `pieces`, kept while the text and appearance stay the same.
    pub fn pieces(&self, text: &str, t: &Theme) -> Rc<Option<Vec<Piece>>> {
        let dark = is_dark(t);
        let mut cached = self.pieces.borrow_mut();
        if let Some((seen, was_dark, pieces)) = cached.as_ref() && *was_dark == dark && seen == text { return pieces.clone(); }
        let pieces = Rc::new(pieces(text, t));
        *cached = Some((text.to_owned(), dark, pieces.clone()));
        pieces
    }

    pub fn last(&self) -> Option<Rc<Styled>> { self.styled.borrow().as_ref().map(|(_, _, _, _, styled)| styled.clone()) }

    /// Whether `poll` should hit-test the viewport: it was drawn, and it moved or scrolled since the last time.
    pub fn ask(&self, scroll: f32) -> Option<[f32; 4]> {
        let rect = self.viewport.get()?;
        let asked = [rect[0], rect[1], rect[2], rect[3], scroll];
        (self.asked.replace(Some(asked)) != Some(asked)).then_some(rect)
    }

    /// The first byte on screen, from the hit test at the viewport's top.
    pub fn saw_top(&self, at: Option<usize>) { self.top.set(at.unwrap_or(0)); }

    /// The last byte on screen: moves the window when what is on screen comes within `MARGIN / 3` lines of its edge.
    pub fn saw_bottom(&self, text: &str, at: Option<usize>) {
        let top = self.top.get().min(text.len());
        let bottom = at.unwrap_or(text.len()).clamp(top, text.len());
        let near = |from: usize, lines: usize, back: bool| -> usize {
            if back { text[..from].rmatch_indices('\n').nth(lines).map_or(0, |(i, _)| i) } else { text[from..].match_indices('\n').nth(lines).map_or(text.len(), |(i, _)| from + i) }
        };
        if let Some((start, end)) = self.window.get() && near(top, MARGIN / 3, true) >= start && near(bottom, MARGIN / 3, false) <= end { return; }
        self.window.set(Some((near(top, MARGIN, true), near(bottom, MARGIN, false))));
    }
}

fn is_dark(t: &Theme) -> bool { t.bg.to_oklab()[0] < 0.5 }

/// A source file's colours for its language (FIL-11), as the web's code viewer draws them.
pub fn code_spans(text: &str, language: Option<&str>, t: &Theme) -> Vec<Span> {
    SyntaxTheme::neutral(is_dark(t)).spans(&highlight(language, text), 0)
}

/// The spans and line fills for `text`, in full on the lines that touch `near`. `sized`: headings take their level's size
/// (a file's page); a text item row already draws its heading at its size. `hide`: markers draw at almost no size and clear,
/// so the text reads as rendered while every byte stays where a click finds it (the live-preview spike in the README).
pub fn style(text: &str, scope: Scope, sized: bool, hide: bool, t: &Theme, near: std::ops::Range<usize>) -> Styled {
    let dark = is_dark(t);
    let dim = t.text_secondary;
    let link = tok::accent(0, dark);
    let code_bg = if dark { oklcha(1.0, 0.0, 0.0, 0.07) } else { oklcha(0.2, 0.01, 265.0, 0.07) };
    let tokens = markdown::tokens_near(text, scope, near.clone());
    let syntax = SyntaxTheme::neutral(dark);
    let mut spans = Vec::with_capacity(tokens.len());
    let mut fills = Vec::new();
    let mut fence_start = None;
    for token in &tokens {
        let span = Span::new(token.start, token.end);
        match &token.style {
            Style::Heading { level } => spans.push(if sized { span.size(HEADING_SIZES[(*level as usize).clamp(1, 6) - 1]).weight(650.0) } else { span.weight(650.0) }),
            Style::Marker if hide => spans.push(span.size(0.01).color(rune::Color::TRANSPARENT)),
            Style::Marker | Style::Rule => spans.push(span.color(dim)),
            Style::Strong => spans.push(span.bold()),
            Style::Emphasis => spans.push(span.italic()),
            Style::Code => spans.push(span.mono().bg(code_bg, 2.0)),
            Style::Fence => match fence_start.take() {
                Some(start) => {
                    if token.end >= near.start && start <= near.end { spans.push(Span::new(start, token.end).mono()); }
                    fills.push(LineFill::new(start, token.end).bg(code_bg).radius(6.0));
                }
                None => fence_start = Some(token.start),
            },
            Style::CodeBlock { lang } => {
                if token.end >= near.start && token.start <= near.end {
                    spans.extend(syntax.spans(&highlight(lang.as_deref(), &text[token.start..token.end]), token.start));
                }
            }
            Style::Quote { .. } => {
                // The bar stands where the `>`s are, so they draw clear: the bar is the marker, still typed and deleted as text.
                fills.push(LineFill::new(token.start, token.end).left_bar(3.0, dim.alpha(0.5)));
                let markers = text[token.start..token.end].bytes().take_while(|b| matches!(b, b'>' | b' ')).count();
                spans.push(Span::new(token.start, token.start + markers).color(rune::Color::TRANSPARENT));
            }
            Style::ListMarker { .. } => spans.push(span.color(dim).bold()),
            Style::Task { checked } => {
                spans.push(span.mono().color(link).bold());
                let line_end = text[token.end..].find('\n').map_or(text.len(), |i| token.end + i);
                if *checked { spans.push(Span::new(token.end, line_end).color(dim)); }
            }
            Style::Link { label_start, label_end, .. } => {
                spans.push(span.color(link));
                spans.push(Span::new(*label_start, *label_end).underline(link.alpha(0.5)));
            }
            Style::Image { .. } => spans.push(span.color(link)),
        }
    }
    if let Some(start) = fence_start {
        spans.push(Span::new(start, text.len()).mono());
        fills.push(LineFill::new(start, text.len()).bg(code_bg).radius(6.0));
    }
    for token in tokens.iter().filter(|token| token.style == Style::Fence && token.end >= near.start && token.start <= near.end) {
        spans.push(Span::new(token.start, token.end).color(dim));
    }
    // Rune takes spans that do not overlap as they are, and the fewer the cheaper each frame: flatten them once here, and
    // join neighbours that look the same.
    let mut flat: Vec<Span> = Vec::with_capacity(spans.len());
    for span in rune::text::flatten_spans(&spans) {
        match flat.last_mut() {
            Some(last) if last.end == span.start && Span { start: span.start, end: span.end, ..last.clone() } == span => last.end = span.end,
            _ => flat.push(span),
        }
    }
    Styled { tokens, spans: flat, fills }
}

/// The link or task box at byte `at`, the innermost when they nest.
pub fn hit(tokens: &[Token], at: usize) -> Option<Hit> {
    tokens.iter().rev().find_map(|token| match &token.style {
        Style::Link { target, .. } | Style::Image { target } if (token.start..token.end).contains(&at) => Some(Hit::Link(target.clone())),
        Style::Task { checked } if (token.start..=token.end).contains(&at) => Some(Hit::Task { at: token.start, checked: *checked }),
        _ => None,
    })
}

/// Opens an external address in the browser; only web and mail addresses open (LNK-08).
pub fn open_external(href: &str) {
    if ["https://", "http://", "mailto:"].iter().any(|scheme| href.starts_with(scheme)) {
        let _ = std::process::Command::new("open").arg(href).spawn();
    }
}

pub use markdown::resolve;

/// How a row's text reads: a text item is a Markdown file; a todo's title takes inline marks, links and code (TDO-17).
pub fn scope_of(row: &Row) -> Scope { if matches!(row.kind, Kind::Text { .. }) { Scope::Document } else { Scope::Title } }

/// How much of `line` is its prefix (indent, quote markers, a list marker and a task box), and the prefix the line after it
/// carries: the next number, and an open task box.
fn prefix(line: &str) -> (usize, String) {
    let mut at = line.bytes().take_while(|b| matches!(b, b' ' | b'\t' | b'>')).count();
    let mut next = line[..at].to_owned();
    let rest = &line[at..];
    let digits = rest.bytes().take_while(u8::is_ascii_digit).count();
    let marker = if ["- ", "* ", "+ "].iter().any(|bullet| rest.starts_with(bullet)) {
        Some((2, rest[..2].to_owned()))
    } else if (1..=9).contains(&digits) && (rest[digits..].starts_with(". ") || rest[digits..].starts_with(") ")) {
        Some((digits + 2, format!("{}{} ", rest[..digits].parse::<u64>().unwrap_or(0) + 1, &rest[digits..digits + 1])))
    } else {
        None
    };
    if let Some((len, marker)) = marker {
        at += len;
        next += &marker;
        if ["[ ] ", "[x] ", "[X] "].iter().any(|task| line[at..].starts_with(task)) {
            at += 4;
            next += "[ ] ";
        }
    }
    (at, next)
}

/// Where an item link trigger typed before `caret` starts, and where its query starts: the last `[[`, or `@` at the start
/// of the line or after a space, on the caret's line, with no bracket or more than 60 bytes after it.
pub fn link_trigger(text: &str, caret: usize) -> Option<(usize, usize)> {
    let line_start = text[..caret].rfind('\n').map_or(0, |i| i + 1);
    let before = &text[line_start..caret];
    let bracket = before.rfind("[[").map(|i| (i, i + 2));
    let at = before.rfind('@').filter(|i| *i == 0 || before[..*i].ends_with(char::is_whitespace)).map(|i| (i, i + 1));
    let (start, query) = bracket.into_iter().chain(at).max()?;
    let typed = &before[query..];
    (typed.len() <= 60 && !typed.contains(['[', ']'])).then_some((line_start + start, line_start + query))
}

impl Tab {
    /// Puts `[[path]]` over the trigger at `start` and the query typed after it in the editor `field`, with the caret after
    /// it; a `]]` the editor already had after the caret is replaced too.
    pub fn insert_item_link(&mut self, field: &str, start: usize, path: &str) {
        let edit = match self.index_of(field) {
            _ if field == "content" => match self.header.content.as_mut() { Some(content) => &mut content.edit, None => return },
            Some(i) => &mut self.lines[i].edit,
            None => return,
        };
        let caret = edit.focus.max(start);
        let closing = if edit.text[start..].starts_with("[[") && edit.text[caret..].starts_with("]]") { 2 } else { 0 };
        edit.set_selection(start, caret + closing);
        edit.insert(&format!("[[{path}]]"));
    }

    /// Return in a Markdown file: a line break that continues the line's quote and list, as Obsidian does; on an item with
    /// nothing after its marker it ends the list instead, clearing the marker.
    pub fn markdown_enter(&mut self) {
        let Some(file) = self.header.content.as_mut() else { return };
        let edit = &mut file.edit;
        let (start, end) = edit.range();
        let line_start = edit.text[..start].rfind('\n').map_or(0, |i| i + 1);
        let line_end = edit.text[end..].find('\n').map_or(edit.text.len(), |i| end + i);
        let (len, next) = prefix(&edit.text[line_start..start]);
        if len > 0 && len == start - line_start && edit.text[end..line_end].trim().is_empty() && !next.trim().is_empty() {
            edit.set_selection(line_start, line_end);
            edit.insert("");
        } else {
            edit.insert(&format!("\n{next}"));
        }
    }

    /// Follows a link in a rendered table's cell, read as a link in the file `base` (a preview's plain click).
    pub fn open_href(&mut self, base: &str, href: &str) {
        match resolve(base, &markdown::target(href, Scope::Document)) {
            Some(path) => self.open_with(&path, Open::Here),
            None => open_external(href),
        }
    }

    /// A press at byte `at` of the editor `field` (`content` for a file's page, else a row's field): Cmd-click or a middle
    /// click on a link follows it (Cmd-Shift-click in a new tab, Cmd-Alt-click to the side), and a plain click on a task box
    /// checks or unchecks it and saves.
    pub fn press_markdown(&mut self, field: &str, at: usize, mods: rune::Mods, middle: bool) {
        let file = field == "content";
        let (text, scope, base) = match self.index_of(field) {
            _ if file => match &self.header.content { Some(content) => (content.edit.text.clone(), Scope::Document, self.spec.path.clone()), None => return },
            Some(i) => (self.lines[i].edit.text.clone(), scope_of(&self.lines[i].row), self.lines[i].row.path.clone()),
            None => return,
        };
        // A file's preview follows a link on a plain click, as rendered Markdown does, and opens it in a new tab with Cmd.
        let preview = file && self.previews_file();
        match hit(&markdown::tokens(&text, scope), at) {
            Some(Hit::Link(target)) if mods.cmd || middle || preview => match resolve(&base, &target) {
                Some(path) => self.open_with(&path, if middle || mods.shift || preview && mods.cmd { Open::NewTab } else if mods.alt { Open::Side } else { Open::Here }),
                None => if let Target::Url { href } = &target { open_external(href) },
            },
            Some(Hit::Task { at, checked }) if !(mods.cmd || mods.alt || mods.shift || middle || preview) => {
                let edit = match self.index_of(field) {
                    _ if file => match self.header.content.as_mut() { Some(content) => &mut content.edit, None => return },
                    Some(i) => &mut self.lines[i].edit,
                    None => return,
                };
                let (anchor, focus) = (edit.anchor, edit.focus);
                edit.set_selection(at, at + 3);
                edit.insert(if checked { "[ ]" } else { "[x]" });
                edit.set_selection(anchor, focus);
                if file { self.save_file() } else { self.commit_field(field) }
            }
            _ => {}
        }
    }
}
