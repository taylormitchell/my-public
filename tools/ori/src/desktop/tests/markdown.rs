//! Markdown styled as it is typed (`src/markdown.rs`): a file's page, which opens as a preview drawn the same way, with Edit or
//! Cmd-E opening the editor and Escape leaving it, a text item row and a todo title draw their raw
//! Markdown with spans and line fills from `ori-view`'s tokens; Cmd-click on an item link opens it, in a file and in a title; a
//! click on a task box checks it and saves; an open editor saves by itself and merges a change from elsewhere; `[[` opens the item link picker; Return continues a list; and typing into a 2,000-line Markdown file commits a frame in about 1 ms at p95 (checked under 1.5).

mod harness;

use harness::{CMD, NONE, PAGE, Run};
use rune::{Key, KeyEvent, PhysicalInput, Span};
use serde_json::json;
use std::time::Instant;

const NOTE: &str = "# Plan\nSome **bold** and *it* with `code`.\n[[drawer/rune-spike/buy-groceries]] to buy\n- [ ] call\n> quoted\n```rust\nfn main() {}\n```\n";

fn note_path() -> String { format!("{PAGE}/note.md") }

fn spans(run: &Run) -> Vec<Span> {
    run.rt.state.tab().header.content.as_ref().and_then(|file| file.styled.last()).map(|styled| styled.spans.clone()).unwrap_or_default()
}

/// Whether every byte of the first `part` in `text` is drawn by a span that passes `test`.
fn covers(spans: &[Span], text: &str, part: &str, test: impl Fn(&Span) -> bool) -> bool {
    let start = text.find(part).unwrap();
    (start..start + part.len()).all(|at| spans.iter().any(|span| (span.start as usize..span.end as usize).contains(&at) && test(span)))
}

/// Clicks byte `at` of the editor or text `key`, with `mods` held, by finding the point that hit-tests to it: along its line
/// in an editor, and over the whole text in a preview, which has no lines to ask for.
fn click_byte(run: &mut Run, key: &str, at: usize, mods: rune::Mods) -> bool {
    let Some((x, y)) = point_at(run, key, at + 1) else { return false };
    run.rt.physical_input(PhysicalInput::Modifiers(mods));
    run.rt.pointer_down(x - 2.0, y);
    run.rt.pointer_up(x - 2.0, y);
    run.rt.frame(1.0 / 60.0);
    run.rt.physical_input(PhysicalInput::Modifiers(NONE));
    run.settle();
    true
}

/// The first point in the editor or text `key` that hit-tests to byte `at`.
fn point_at(run: &Run, key: &str, at: usize) -> Option<(f32, f32)> {
    let (left, rows): (f32, Vec<f32>) = match run.rt.text_line(&key, at) {
        Some(line) => (line.rect[0], vec![line.rect[1] + line.rect[3] / 2.0]),
        None => { let rect = run.rect(key.rsplit('/').next().unwrap_or(key)); (rect[0], (0..(rect[3] / 2.0) as usize).map(|dy| rect[1] + 1.0 + dy as f32 * 2.0).collect()) }
    };
    rows.iter().find_map(|y| (0..600).map(|dx| left + dx as f32).find(|x| run.rt.text_offset_at(&key, *x, *y) == Some(at)).map(|x| (x, *y)))
}

/// Drags across the text `key` from byte `from` to byte `to`, as a person selecting it does, then presses Cmd-C and returns
/// what the clipboard holds.
fn drag_copy(run: &mut Run, key: &str, from: usize, to: usize) -> Option<String> {
    let ((x0, y0), (x1, y1)) = (point_at(run, key, from)?, point_at(run, key, to)?);
    let clipboard = rune::clipboard::memory();
    run.rt.use_clipboard(&clipboard);
    run.rt.pointer_down(x0, y0);
    run.rt.frame(1.0 / 60.0);
    for step in 1..=8 {
        let t = step as f32 / 8.0;
        run.rt.pointer_move(x0 + (x1 - x0) * t, y0 + (y1 - y0) * t);
        run.rt.frame(1.0 / 60.0);
    }
    run.rt.pointer_up(x1, y1);
    run.settle();
    run.press("Cmd-C", Key::Command('c'), CMD);
    clipboard.text().map(|text| text.to_string())
}

fn open(run: &mut Run, path: &str) {
    let path = path.to_owned();
    run.rt.update(move |s, _| s.tab_mut().open(&path));
    run.settle();
}

#[test]
fn markdown() {
    let mut run = Run::start(4794);
    let root = format!("/tmp/ori-rune-spike-{}/my", run.port);
    std::fs::write(format!("{root}/{}", note_path()), NOTE).unwrap();
    let client = run.rt.state.tab().conn.client.clone();
    client.call("/todo/create", json!({ "parentPath": PAGE, "title": "[[drawer/rune-spike/note.md|Read the note]] **soon**" })).unwrap();
    client.call("/file/create-many", json!({ "parentPath": PAGE, "texts": ["A **bold** text item"], "position": "end" })).unwrap();
    run.rt.update(|s, _| s.tab_mut().reload());
    run.settle();

    let styled = |run: &Run, text: &str| run.rt.state.tab().lines.iter().find(|line| line.edit.text == text).and_then(|line| line.styled.last()).map(|styled| styled.spans.clone()).unwrap_or_default();
    let title = "[[drawer/rune-spike/note.md|Read the note]] **soon**";
    let title_spans = styled(&run, title);
    run.check("a todo title draws its link underlined and its strong run bold", covers(&title_spans, title, "Read the note", |span| span.underline.is_some()) && covers(&title_spans, title, "**soon**", |span| span.weight == Some(600.0)), format!("{title_spans:?}"));
    let item_spans = styled(&run, "A **bold** text item");
    run.check("a text item row draws its strong run bold", covers(&item_spans, "A **bold** text item", "**bold**", |span| span.weight == Some(600.0)), format!("{item_spans:?}"));

    run.click("A **bold** text item", 20);
    run.typed(" see [[groc");
    let asked = Instant::now();
    while run.rt.state.link_picker_shown().is_none_or(|picker| picker.search.hits.is_empty()) && asked.elapsed().as_secs() < 3 {
        run.rt.frame(1.0 / 60.0);
        std::thread::sleep(std::time::Duration::from_millis(10));
    }
    let hits: Vec<String> = run.rt.state.link_picker_shown().map(|picker| picker.search.hits.iter().map(|hit| hit.path.clone()).collect()).unwrap_or_default();
    let drawn = run.rt.find("link-option:0").is_some();
    let at = hits.iter().position(|path| path.ends_with("buy-groceries")).unwrap_or(0);
    for _ in 0..at { run.press("Down", Key::Down, NONE); }
    run.press("Enter in the link picker", Key::Enter, NONE);
    let text = run.rt.state.tab().lines.iter().find(|line| line.edit.text.starts_with("A **bold**")).map(|line| line.edit.text.clone()).unwrap_or_default();
    run.check("typing [[ opens the item link picker under the caret, and Enter puts the link in", drawn && text == format!("A **bold** text item see [[{PAGE}/buy-groceries]]") && run.rt.state.link_picker_shown().is_none(), format!("hits {hits:?}, drawn {drawn}, text {text:?}"));
    run.press("Escape", Key::Escape, NONE);

    let field = run.rt.state.tab().lines[run.index(title)].field();
    click_byte(&mut run, &field, 30, CMD);
    run.check("Cmd-click on a title's item link opens its target", run.rt.state.tab().spec.path == note_path(), run.rt.state.tab().spec.path.clone());

    open(&mut run, &note_path());
    let content = format!("body:{}/content", run.rt.state.active_id().unwrap());
    let spans = spans(&run);
    let fills = run.rt.state.tab().header.content.as_ref().and_then(|file| file.styled.last()).map_or(0, |styled| styled.fills.len());
    run.check("a heading draws at its level's size", covers(&spans, NOTE, "Plan", |span| span.size == Some(22.0)), format!("{:?}", spans.iter().take(3).collect::<Vec<_>>()));
    run.check("strong is bold, emphasis italic, inline code mono on a tint", covers(&spans, NOTE, "**bold**", |span| span.weight == Some(600.0)) && covers(&spans, NOTE, "*it*", |span| span.italic) && covers(&spans, NOTE, "`code`", |span| span.mono && span.bg.is_some()), String::new());
    let hidden = |span: &Span| span.size == Some(0.01) && span.color == Some(rune::Color::TRANSPARENT);
    run.check("the preview hides the markers: heading marks, strong and emphasis delimiters, backticks, link brackets", ["# ", "**", "`", "[[", "]]"].iter().all(|part| covers(&spans, NOTE, part, hidden)) && covers(&spans, NOTE, "bold", |span| span.size != Some(0.01)), format!("{:?}", spans.iter().take(4).collect::<Vec<_>>()));
    run.check("a fenced block is mono with syntax colours, and the block and the quote get line fills", covers(&spans, NOTE, "fn main() {}", |span| span.mono) && covers(&spans, NOTE, "fn", |span| span.color.is_some_and(|color| color != rune::tok::theme(false).text)) && fills == 2, format!("{fills} fills"));

    let editor_focused = |run: &Run| run.rt.state.tab().header.content.as_ref().is_some_and(|file| file.edit.focused);
    let task = NOTE.find("[ ]").unwrap();
    let link = NOTE.find("[[").unwrap() + 4;
    click_byte(&mut run, &content, task, NONE);
    let saved = std::fs::read_to_string(format!("{root}/{}", note_path())).unwrap_or_default();
    run.check("a Markdown file opens as a preview with Edit in the toolbar, and its task boxes do not change", run.rt.state.tab().previews_file() && run.rt.find("file-mode").is_some() && !editor_focused(&run) && saved == NOTE, format!("{saved:?}"));
    let some = NOTE.find("Some").unwrap();
    let copied = drag_copy(&mut run, &content, some, NOTE.find(" and").unwrap());
    run.check("a drag across the preview's text selects it and Cmd-C copies it", copied.as_deref() == Some("Some bold"), format!("{copied:?}"));
    run.press("Cmd-E", Key::Command('e'), CMD);
    run.check("Cmd-E opens the editor, focused", !run.rt.state.tab().previews_file() && editor_focused(&run), String::new());
    let edited = self::spans(&run);
    run.check("the editor shows the markers, dimmed", covers(&edited, NOTE, "**", |span| span.color == Some(ori_desktop::look::look(false).text_secondary)) && covers(&edited, NOTE, "# ", |span| span.size == Some(22.0)), String::new());
    run.press("Escape", Key::Escape, NONE);
    run.check("Escape in the editor returns to the preview", run.rt.state.tab().previews_file() && !editor_focused(&run), String::new());
    let clicked = click_byte(&mut run, &content, link, NONE);
    run.check("a plain click on a link in the preview follows it", clicked && run.rt.state.tab().spec.path == format!("{PAGE}/buy-groceries"), run.rt.state.tab().spec.path.clone());
    run.press("Cmd-[", Key::Command('['), CMD);
    run.check("the file opens in its preview again", run.rt.state.tab().spec.path == note_path() && run.rt.state.tab().previews_file(), run.rt.state.tab().spec.path.clone());
    run.tap("file-mode");
    let clicked = click_byte(&mut run, &content, task, NONE);
    let saved = std::fs::read_to_string(format!("{root}/{}", note_path())).unwrap_or_default();
    run.check("a click on a task box checks it and saves", clicked && saved.contains("- [x] call"), format!("clicked {clicked}: {saved:?}"));

    let clicked = click_byte(&mut run, &content, link, NONE);
    run.check("in the editor a plain click on a link places the caret and stays", clicked && run.rt.state.tab().spec.path == note_path(), run.rt.state.tab().spec.path.clone());
    let clicked = click_byte(&mut run, &content, link, CMD);
    run.check("Cmd-click on a file's item link opens its target", clicked && run.rt.state.tab().spec.path == format!("{PAGE}/buy-groceries"), run.rt.state.tab().spec.path.clone());

    client.call("/display/set", json!({ "paths": [note_path()], "display": "content" })).unwrap();
    open(&mut run, PAGE);
    run.rt.update(|s, _| s.tab_mut().reload());
    run.settle();
    let row = run.rt.state.tab().lines.iter().position(|line| line.row.path == note_path());
    let uid = row.map(|i| run.rt.state.tab().lines[i].uid).unwrap_or_default();
    let copied = drag_copy(&mut run, &format!("shown:{uid}"), some, NOTE.find(" and").unwrap());
    run.check("a file shown as content selects and copies its text, over the rows' Copy", copied.as_deref() == Some("Some bold") && run.rt.state.tab().spec.path == PAGE, format!("{copied:?}"));
    run.rt.update(move |s, tx| { tx.clear_text_selection(); s.tab_mut().cursor = row; });
    run.press("Cmd-C", Key::Command('c'), CMD);
    let status = format!("{:?}", run.rt.state.tab().status);
    run.check("with no text selected, Cmd-C copies the cursor's row", status.contains("Copied"), status);

    let big: String = (0..2000).map(|n| match n % 10 {
        0 => format!("## Section {n}\n"),
        3 => format!("- [ ] task {n} with [[drawer/rune-spike/note.md]] and `code`\n"),
        5 => "```rust\n".into(),
        6 => format!("let n = {n}; // a comment\n"),
        7 => "```\n".into(),
        _ => format!("Line {n} has **bold**, *italic* and a [link](https://example.com/{n}) in it.\n"),
    }).collect();
    std::fs::write(format!("{root}/{PAGE}/big.md"), &big).unwrap();
    open(&mut run, &format!("{PAGE}/big.md"));
    run.tap("file-mode");
    let content = run.rect("content");
    run.rt.pointer_down(content[0] + 20.0, content[1] + 10.0);
    run.rt.pointer_up(content[0] + 20.0, content[1] + 10.0);
    run.settle();
    let middle = big.len() / 2;
    let middle = big[middle..].find('\n').map_or(middle, |i| middle + i);
    run.rt.update(move |s, _| s.tab_mut().header.content.as_mut().unwrap().edit.set_caret(middle));
    run.settle();
    for _ in 0..12 { run.rt.key(KeyEvent { key: Key::Text("x".into()), mods: NONE }); run.rt.frame(1.0 / 60.0); }
    for _ in 0..12 { run.rt.key(KeyEvent { key: Key::Backspace, mods: NONE }); run.rt.frame(1.0 / 60.0); }
    let mut letters = Vec::new();
    let mut returns = Vec::new();
    for i in 0..160 {
        let start = Instant::now();
        run.rt.key(KeyEvent { key: if i % 8 == 7 { Key::Enter } else { Key::Text("x".into()) }, mods: NONE });
        run.rt.frame(1.0 / 60.0);
        if i % 8 == 7 { &mut returns } else { &mut letters }.push(start.elapsed().as_secs_f64() * 1000.0);
        run.rt.frame(1.0 / 60.0);
    }
    let p95 = |times: &mut Vec<f64>| { times.sort_by(f64::total_cmp); (times[times.len() / 2], times[((times.len() - 1) as f64 * 0.95).round() as usize]) };
    let ((letter50, letter95), (return50, return95)) = (p95(&mut letters), p95(&mut returns));
    let typed = run.rt.state.tab().header.content.as_ref().is_some_and(|file| file.edit.text.len() >= big.len() + 160);
    // The aim is under 1 ms; the check allows for a loaded machine, as `frames` does.
    run.check("typing into a 2,000-line Markdown file commits a frame in under 1.5 ms (p95)", typed && letter95 < 1.5, format!("p50 {letter50:.2} ms, p95 {letter95:.2} ms; Return p50 {return50:.2} ms, p95 {return95:.2} ms; typed {typed}"));
    let body = run.rect(&format!("body:{}", run.rt.state.active_id().unwrap()));
    for _ in 0..200 { run.rt.wheel(body[0] + body[2] / 2.0, body[1] + body[3] / 2.0, -400.0); run.rt.frame(1.0 / 60.0); }
    run.settle();
    let window = run.rt.state.tab().header.content.as_ref().and_then(|file| file.styled.window.get());
    let last = run.rt.state.tab().header.content.as_ref().map_or(0, |file| file.edit.text.len());
    let styled_end = run.rt.state.tab().header.content.as_ref().and_then(|file| file.styled.last()).map_or(0, |styled| styled.tokens.iter().filter(|token| token.style == ori_view::markdown::Style::Marker).map(|token| token.end).max().unwrap_or(0));
    run.check("scrolled to the end, the file is styled in full around its end", window.is_some_and(|(start, end)| start > 0 && end == last) && styled_end + 200 > last, format!("window {window:?} of {last}, markers up to {styled_end}"));

    std::fs::write(format!("{root}/{PAGE}/list.md"), "- [x] one").unwrap();
    open(&mut run, &format!("{PAGE}/list.md"));
    run.tap("file-mode");
    let content = run.rect("content");
    run.rt.pointer_down(content[0] + content[2] - 4.0, content[1] + 8.0);
    run.rt.pointer_up(content[0] + content[2] - 4.0, content[1] + 8.0);
    run.settle();
    run.rt.update(|s, _| s.tab_mut().header.content.as_mut().unwrap().edit.set_caret(9));
    run.press("Return", Key::Enter, NONE);
    run.typed("two");
    run.press("Return", Key::Enter, NONE);
    run.press("Return on an empty item", Key::Enter, NONE);
    let text = run.rt.state.tab().header.content.as_ref().map(|file| file.edit.text.clone()).unwrap_or_default();
    run.check("Return continues a task list, and on an empty item ends it", text == "- [x] one\n- [ ] two\n", format!("{text:?}"));
    let on_disk = format!("{root}/{PAGE}/autosave.md");
    std::fs::write(&on_disk, "# Plan\nfirst\n").unwrap();
    open(&mut run, &format!("{PAGE}/autosave.md"));
    run.tap("file-mode");
    let wait_for = |run: &mut Run, part: &str| {
        let asked = Instant::now();
        while !std::fs::read_to_string(&on_disk).unwrap_or_default().contains(part) && asked.elapsed().as_secs() < 8 {
            run.rt.frame(1.0 / 60.0);
            std::thread::sleep(std::time::Duration::from_millis(10));
        }
        run.settle();
        (asked.elapsed().as_secs_f64(), std::fs::read_to_string(&on_disk).unwrap_or_default())
    };
    run.press("Cmd-Down", Key::Down, CMD);
    run.typed("typed and left");
    let (after, saved) = wait_for(&mut run, "typed and left");
    run.check("typing saves by itself after a pause, with the editor still open", (2.5..6.0).contains(&after) && editor_focused(&run) && saved.contains("typed and left"), format!("after {after:.1} s: {saved:?}"));
    run.typed(" alone");
    std::fs::write(&on_disk, format!("From elsewhere\n{saved}")).unwrap();
    let (_, saved) = wait_for(&mut run, "alone");
    run.typed("!");
    let shown = run.rt.state.tab().header.content.as_ref().map(|file| file.edit.text.clone()).unwrap_or_default();
    run.check("a change from elsewhere joins the typing and leaves the caret in place", saved.starts_with("From elsewhere\n# Plan") && saved.contains("typed and left alone") && shown.starts_with("From elsewhere\n") && shown.contains("typed and left alone!"), format!("{saved:?} {shown:?}"));
    run.finish();
}
