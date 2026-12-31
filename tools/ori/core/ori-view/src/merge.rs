//! What a file's editor does when the file changed elsewhere since the text it started from: both changes in one text, as
//! edits to the text being typed, so the editor keeps its caret and its undo.

use serde::Serialize;
use std::collections::HashMap;

/// Replace `start..end` of the typed text with `text`. Edits are in order, do not overlap, and all count from the typed text
/// as it was, in bytes (`merge`) or UTF-16 units (`merge_utf16`).
#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
pub struct Edit {
    pub start: usize,
    pub end: usize,
    pub text: String,
}

#[derive(Clone, Debug, Default, PartialEq, Eq, Serialize)]
pub struct Merge {
    pub edits: Vec<Edit>,
    /// Whether both changed the same lines, so the text now holds both versions of them.
    pub both: bool,
}

/// Lines `was` of the first text became lines `now` of the second.
#[derive(Clone, Copy)]
struct Hunk {
    was: (usize, usize),
    now: (usize, usize),
}

/// Beyond this many line pairs to compare, what lies between the first and last difference is one change.
const PAIRS: usize = 4_000_000;

fn hunks(was: &[u32], now: &[u32]) -> Vec<Hunk> {
    let head = was.iter().zip(now).take_while(|(a, b)| a == b).count();
    let tail = was[head..].iter().rev().zip(now[head..].iter().rev()).take_while(|(a, b)| a == b).count();
    let (a, b) = (&was[head..was.len() - tail], &now[head..now.len() - tail]);
    if a.is_empty() && b.is_empty() { return Vec::new(); }
    if a.is_empty() || b.is_empty() || a.len().saturating_mul(b.len()) > PAIRS {
        return vec![Hunk { was: (head, head + a.len()), now: (head, head + b.len()) }];
    }
    let width = b.len() + 1;
    let mut common = vec![0u32; (a.len() + 1) * width];
    for i in (0..a.len()).rev() {
        for j in (0..b.len()).rev() {
            common[i * width + j] = if a[i] == b[j] { common[(i + 1) * width + j + 1] + 1 } else { common[(i + 1) * width + j].max(common[i * width + j + 1]) };
        }
    }
    let mut out: Vec<Hunk> = Vec::new();
    let (mut i, mut j) = (0, 0);
    let (mut from_i, mut from_j) = (0, 0);
    loop {
        let end = i == a.len() || j == b.len();
        if end || a[i] == b[j] {
            let (to_i, to_j) = if end { (a.len(), b.len()) } else { (i, j) };
            if to_i > from_i || to_j > from_j { out.push(Hunk { was: (head + from_i, head + to_i), now: (head + from_j, head + to_j) }); }
            if end { return out; }
            i += 1;
            j += 1;
            (from_i, from_j) = (i, j);
        } else if common[(i + 1) * width + j] >= common[i * width + j + 1] {
            i += 1;
        } else {
            j += 1;
        }
    }
}

/// The edits that bring `theirs`, a newer version of `was`, into `mine`, the text typed over `was`. Lines only they changed
/// become theirs. Where both changed the same lines, theirs come first and then the lines typed here, so no words are lost.
pub fn merge(was: &str, mine: &str, theirs: &str) -> Merge {
    if was == theirs || mine == theirs { return Merge::default(); }
    // Every line ends with a newline here, the last one's not being in the text, so a line reads the same wherever it stands.
    let ended = [was, mine, theirs].map(|text| format!("{text}\n"));
    let lines = [0, 1, 2].map(|i| ended[i].split_inclusive('\n').collect::<Vec<_>>());
    let mut ids: HashMap<&str, u32> = HashMap::new();
    let keys = [0, 1, 2].map(|i| lines[i].iter().map(|line| { let next = ids.len() as u32; *ids.entry(line).or_insert(next) }).collect::<Vec<_>>());
    let (typed, other) = (hunks(&keys[0], &keys[1]), hunks(&keys[0], &keys[2]));
    let mut offsets = vec![0];
    for line in &lines[1] { offsets.push(offsets.last().unwrap() + line.len()); }

    let overlap = |a: (usize, usize), b: (usize, usize)| a.0 < b.1 && b.0 < a.1;
    let mut out = Merge::default();
    let mut raw: Vec<Edit> = Vec::new();
    let mut replace = |from: usize, to: usize, text: String| if from < to || !text.is_empty() { raw.push(Edit { start: offsets[from], end: offsets[to], text }) };
    let (mut t, mut o) = (0, 0);
    // How much further down a line of `was` is in `mine`, after the typed changes before it.
    let mut shift = 0isize;
    let at = |line: usize, shift: isize| (line as isize + shift) as usize;
    while o < other.len() {
        let next = other[o];
        if let Some(mine) = typed.get(t) {
            let same_point = mine.was == next.was && mine.was.0 == mine.was.1;
            if mine.was.1 <= next.was.0 && !same_point {
                shift = mine.now.1 as isize - mine.was.1 as isize;
                t += 1;
                continue;
            }
        }
        // The changes on both sides that reach into each other, as one region of `was`.
        let mut region = next.was;
        let first_t = t;
        o += 1;
        loop {
            if let Some(mine) = typed.get(t).filter(|mine| overlap(mine.was, region)) { region = (region.0.min(mine.was.0), region.1.max(mine.was.1)); t += 1; }
            else if let Some(their) = other.get(o).filter(|their| t > first_t && overlap(their.was, region)) { region = (region.0.min(their.was.0), region.1.max(their.was.1)); o += 1; }
            else { break; }
        }
        let theirs_from = next.now.0 - (next.was.0 - region.0);
        let last = other[o - 1];
        let theirs_to = last.now.1 + (region.1 - last.was.1);
        let text = lines[2][theirs_from..theirs_to].concat();
        let mine_from = at(region.0, shift);
        if t == first_t {
            replace(mine_from, at(region.1, shift), text);
            continue;
        }
        let end = typed[t - 1];
        let after = end.now.1 as isize - end.was.1 as isize;
        let mine_to = at(region.1, after);
        if keys[1][mine_from..mine_to] != keys[2][theirs_from..theirs_to] {
            let mut at = mine_from;
            let mut text = Some(text);
            for hunk in &typed[first_t..t] {
                replace(at, hunk.now.0, text.take().unwrap_or_default());
                at = hunk.now.1;
            }
            replace(at, mine_to, String::new());
            out.both |= typed[first_t..t].iter().any(|hunk| hunk.now.0 < hunk.now.1) && theirs_from < theirs_to;
        }
        shift = after;
    }

    let mut joined: Vec<Edit> = Vec::new();
    for edit in raw {
        match joined.last_mut().filter(|last| last.end == edit.start) {
            Some(last) => { last.end = edit.end; last.text.push_str(&edit.text); }
            None => joined.push(edit),
        }
    }
    // Back to the text without the last line's newline.
    let end = mine.len();
    for mut edit in joined {
        if edit.end > end {
            if edit.start > end {
                edit = Edit { start: end, end, text: format!("\n{}", &edit.text[..edit.text.len() - 1]) };
            } else {
                edit.end = end;
                if edit.text.pop().is_none() && edit.start > 0 { edit.start -= 1; }
            }
        }
        out.edits.push(edit);
    }
    out
}

/// `merge` for editors that count in UTF-16 units.
pub fn merge_utf16(was: &str, mine: &str, theirs: &str) -> Merge {
    let mut out = merge(was, mine, theirs);
    let (mut byte, mut unit) = (0, 0);
    let mut units = |to: usize| { unit += mine[byte..to].encode_utf16().count(); byte = to; unit };
    for edit in &mut out.edits {
        edit.start = units(edit.start);
        edit.end = units(edit.end);
    }
    out
}

/// How long after the last key an editor saves a file, in milliseconds; leaving the editor saves at once. A page of words is
/// as good half written. Source and data are read by programs, which half a line breaks, so they wait for a longer pause.
pub const fn save_after_ms(viewer: crate::Viewer) -> u32 {
    match viewer {
        crate::Viewer::Markdown | crate::Viewer::Text | crate::Viewer::Decision => 3_000,
        _ => 10_000,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn apply(mine: &str, merge: &Merge) -> String {
        let mut out = mine.to_owned();
        for edit in merge.edits.iter().rev() { out.replace_range(edit.start..edit.end, &edit.text); }
        out
    }

    #[test]
    fn keeps_both_changes() {
        for (was, mine, theirs, both, clash) in [
            ("a\nb\nc", "a!\nb\nc", "a\nb\nc\nd", "a!\nb\nc\nd", false),
            ("a\nb\nc", "a\nb\nc!", "a0\nb\nc", "a0\nb\nc!", false),
            ("a\nb\nc\nd\ne\n", "a\nb\nc!\nd\ne\n", "A\nb\nc\nd\nE\n", "A\nb\nc!\nd\nE\n", false),
            ("a\n", "a\nmine\n", "a\ntheirs\n", "a\ntheirs\nmine\n", false),
            ("a", "a\nmine", "a\ntheirs", "a\ntheirs\nmine", false),
            ("", "mine", "theirs", "theirs\nmine", true),
            ("a\nb", "a\nb mine", "a\nb theirs", "a\nb theirs\nb mine", true),
            ("a\nb", "a", "a\nb\nc", "a\nc", false),
            ("a\nb\nc", "a\nb\nc!", "a", "a\nc!", false),
            ("a\nb\nc", "a\nb\nc\nd", "a", "a\nd", false),
            ("a\nb\nc", "a!\nb\nc", "a", "a!", false),
            ("a\nb", "a\nb\n", "a0\nb", "a0\nb\n", false),
            ("a\nb\nc\nd", "a1\nb\nc\nd1", "x\ny", "x\ny\na1\nd1", true),
            ("a\nb", "a\nsame", "a\nsame", "a\nsame", false),
            ("é\nb", "é😀\nb", "é\nb\nc", "é😀\nb\nc", false),
        ] {
            let merged = merge(was, mine, theirs);
            assert_eq!((apply(mine, &merged).as_str(), merged.both), (both, clash), "{was:?} {mine:?} {theirs:?} {merged:?}");
        }
    }

    /// Every line either side added is in the merge, and merging a second time changes nothing.
    #[test]
    fn loses_no_added_line() {
        let mut seed = 7u64;
        let mut random = |n: usize| { seed = seed.wrapping_mul(6364136223846793005).wrapping_add(1442695040888963407); (seed >> 33) as usize % n };
        for round in 0..20_000 {
            let was: Vec<String> = (0..random(7)).map(|_| ["a", "b", "c", ""][random(4)].to_owned()).collect();
            let mut change = |name: &str| {
                let mut lines = was.clone();
                for n in 0..random(4) {
                    let at = random(lines.len() + 1);
                    match random(3) {
                        0 if at < lines.len() => { lines.remove(at); }
                        1 if at < lines.len() => lines[at] = format!("{name}{n}"),
                        _ => lines.insert(at, format!("{name}{n}")),
                    }
                }
                lines
            };
            let (mine, theirs) = (change("m"), change("t"));
            let [was, mine_text, theirs_text] = [was.join("\n"), mine.join("\n"), theirs.join("\n")];
            let merged = apply(&mine_text, &merge(&was, &mine_text, &theirs_text));
            for line in mine.iter().chain(&theirs).filter(|line| line.len() > 1) {
                assert_eq!(merged.split('\n').filter(|other| other == line).count(), 1, "round {round}: {line} in {merged:?} from {was:?} {mine_text:?} {theirs_text:?}");
            }
            assert_eq!(merge(&theirs_text, &merged, &theirs_text), Merge::default());
        }
    }

    #[test]
    fn counts_utf16_units() {
        let merged = merge_utf16("é\nb", "é😀\nb", "é\nb\nc");
        assert_eq!(merged.edits, [Edit { start: 5, end: 5, text: "\nc".into() }]);
    }
}
