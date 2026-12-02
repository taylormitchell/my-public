//! Each command's keys, read from the shared key table (`src/client/commands.ts`, which owns them) as the web binds them: its
//! own `web` keys first, then the `keys` both clients bind. A listed key is a bound key: the row cursor runs it
//! (`outline::tab_keys`), and menus and command search show the first as the hint. The table is read at compile time, so the
//! app binds what the web binds in the same checkout.

use rune::{Chord, Key, KeyEvent, Tx};
use std::collections::HashMap;
use std::sync::OnceLock;

const TABLE: &str = include_str!("../../client/commands.ts");

fn quoted(list: &str) -> Vec<String> {
    list.split(',').filter_map(|part| part.trim().strip_prefix('"')?.strip_suffix('"').map(str::to_owned)).collect()
}

fn column(line: &str, name: &str) -> Vec<String> {
    let Some(start) = line.find(&format!(" {name}: [")) else { return Vec::new() };
    let rest = &line[start + name.len() + 4..];
    rest.find(']').map(|end| quoted(&rest[..end])).unwrap_or_default()
}

/// Each arrow's letter (`ARROW_LETTERS` in the table): left h, down j, up k, right l.
fn arrow_letters() -> &'static [(String, String)] {
    static LETTERS: OnceLock<Vec<(String, String)>> = OnceLock::new();
    LETTERS.get_or_init(|| {
        let line = TABLE.lines().find(|line| line.starts_with("export const ARROW_LETTERS")).unwrap_or_default();
        let list = line.split_once('{').and_then(|(_, rest)| rest.split_once('}')).map_or("", |(list, _)| list);
        list.split(',').filter_map(|pair| {
            let (name, letter) = pair.split_once(':')?;
            Some((name.trim().to_owned(), letter.trim().trim_matches('"').to_owned()))
        }).collect()
    })
}

/// The letter beside an arrow key with the same Alt and Shift (`alt+up` is `alt+k`, `shift+down` is `J`), as the table's `letterTwin`.
fn letter_twin(key: &str) -> Option<String> {
    let mut modifiers: Vec<&str> = key.split('+').collect();
    let arrow = modifiers.pop()?;
    let letter = arrow_letters().iter().find(|(name, _)| name == arrow)?.1.as_str();
    if modifiers.iter().any(|part| *part != "alt" && *part != "shift") { return None; }
    Some(if modifiers == ["shift"] { letter.to_uppercase() } else { modifiers.into_iter().chain([letter]).collect::<Vec<_>>().join("+") })
}

/// Every command id with web keys, in the table's order, each arrow after its letter twin unless another command lists that key.
pub fn table() -> &'static [(String, Vec<String>)] {
    static TABLE_KEYS: OnceLock<Vec<(String, Vec<String>)>> = OnceLock::new();
    TABLE_KEYS.get_or_init(|| {
        let entries: Vec<(&str, &str)> = TABLE.lines().filter_map(|line| {
            let rest = line.trim_start().strip_prefix('"')?;
            let (id, rest) = rest.split_once("\": {")?;
            rest.contains("name:").then_some((id, rest))
        }).collect();
        let listed: Vec<String> = entries.iter().flat_map(|(_, rest)| ["web", "keys", "tui"].into_iter().flat_map(|name| column(rest, name))).collect();
        entries.into_iter().filter_map(|(id, rest)| {
            let keys: Vec<String> = column(rest, "web").into_iter().chain(column(rest, "keys")).flat_map(|key| match letter_twin(&key) {
                Some(twin) if !listed.contains(&twin) => vec![twin, key],
                _ => vec![key],
            }).collect();
            (!keys.is_empty()).then(|| (id.to_owned(), keys))
        }).collect()
    })
}

pub fn keys(id: &str) -> &'static [String] {
    table().iter().find(|(command, _)| command == id).map_or(&[], |(_, keys)| keys.as_slice())
}

/// Whether a key is two characters typed one after the other (`yy`, `zR`), as the web reads them.
pub fn is_sequence(key: &str) -> bool { key.chars().count() == 2 && !(key.starts_with('f') && key[1..].chars().all(|c| c.is_ascii_digit())) }

/// The first of a command's keys as a Mac writes it: ⌘C, ⌥↑, x, tt.
pub fn hint(id: &str) -> Option<String> { keys(id).first().map(|key| label(key)) }

pub fn label(key: &str) -> String {
    if key.chars().count() == 1 || is_sequence(key) { return key.to_owned(); }
    key.split('+').map(|part| match part {
        "mod" => "⌘", "ctrl" => "⌃", "alt" => "⌥", "shift" => "⇧", "enter" => "↵", "backspace" => "⌫", "delete" => "⌦", "tab" => "⇥",
        "up" => "↑", "down" => "↓", "left" => "←", "right" => "→", "space" => "Space", "escape" => "Esc", "home" => "Home", "end" => "End", "menu" => "Menu",
        _ => "",
    }).zip(key.split('+')).map(|(named, part)| if named.is_empty() { part.to_uppercase() } else { named.to_owned() }).collect()
}

fn chords() -> &'static [(Chord, &'static str)] {
    static CHORDS: OnceLock<Vec<(Chord, &'static str)>> = OnceLock::new();
    CHORDS.get_or_init(|| table().iter().flat_map(|(id, keys)| keys.iter().filter(|key| key.chars().count() > 1 && !is_sequence(key)).filter_map(move |key| Some((Chord::parse(key).ok()?, id.as_str())))).collect())
}

fn singles() -> &'static HashMap<String, &'static str> {
    static SINGLES: OnceLock<HashMap<String, &'static str>> = OnceLock::new();
    SINGLES.get_or_init(|| table().iter().flat_map(|(id, keys)| keys.iter().filter(|key| key.chars().count() == 1 || is_sequence(key)).map(move |key| (key.clone(), id.as_str()))).collect())
}

/// The command a chord with a modifier runs wherever focus is (Cmd-K, command search).
pub fn chord(ev: &KeyEvent) -> Option<&'static str> {
    if !(ev.mods.cmd || ev.mods.ctrl) { return None; }
    chords().iter().find(|(chord, _)| chord.matches(ev)).map(|(_, id)| *id)
}

/// What a key press means on the row cursor, given the first key of a sequence typed before it (`pending`): a command, the
/// start of a sequence to wait on, or nothing.
pub enum Pressed { Command(&'static str), Pending(String), None }

/// A chord reads the key under the Option modifier by its unmodified character (`tx.key_base()`), since Option-J types ∆.
pub fn pressed(ev: &KeyEvent, pending: Option<&str>, tx: &Tx) -> Pressed {
    let typed = match &ev.key { Key::Text(text) if !ev.mods.cmd && !ev.mods.ctrl && !ev.mods.alt && text != " " => Some(text.as_str()), _ => None };
    if let (Some(first), Some(typed)) = (pending, typed) && let Some(id) = singles().get(&format!("{first}{typed}")) { return Pressed::Command(id); }
    if let Some(typed) = typed {
        if let Some(id) = singles().get(typed) { return Pressed::Command(id); }
        if singles().keys().any(|key| is_sequence(key) && key.starts_with(typed)) { return Pressed::Pending(typed.to_owned()); }
        return Pressed::None;
    }
    chords().iter().find(|(chord, _)| chord.matches_tx(ev, tx)).map_or(Pressed::None, |(_, id)| Pressed::Command(id))
}
