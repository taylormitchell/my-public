//! Search over the snapshot: fuzzy matching of names, titles and paths (a port of fuzzysort's scoring), and matching by the links items hold. Ranked as `OriRepository.search` ranks, without access history.

use super::snapshot::Snapshot;
use crate::model::{EntryKind, Item};
use crate::query::collate_compare;
use crate::text::plain_title_text;
use regex::Regex;
use std::cmp::Ordering;
use std::collections::{HashMap, HashSet};
use std::sync::LazyLock;
use url::Url;

static URL_IN_TEXT: LazyLock<Regex> = LazyLock::new(|| Regex::new(r#"(?i)[a-z][a-z0-9+.-]*://[^\s<>"']+"#).unwrap());
static SCHEME: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"(?i)^[a-z][a-z0-9+.-]*://").unwrap());
static BARE_ADDRESS: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"(?i)^(?:www\.)?[a-z0-9-]+(?:\.[a-z0-9-]+)+(?::\d+)?/\S*$").unwrap());
static NUMBERED_PAGE: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"^(.*/(?:pull|pulls|issues|merge_requests)/\d+)(?:/.*)?$").unwrap());
const MAX_LINK_QUERY_TOKENS: usize = 4;

pub struct SearchEntry {
    pub path: String,
    pub search_text: String,
    pub entry_kind: EntryKind,
    lower: Vec<u16>,
    next: Vec<usize>,
}

pub struct SearchIndex {
    entries: Vec<SearchEntry>,
    by_full: HashMap<String, Vec<usize>>,
    by_page: HashMap<String, Vec<usize>>,
    by_segment: HashMap<String, HashSet<usize>>,
    segments: HashMap<usize, Vec<Vec<String>>>,
}

struct Link {
    full: String,
    page: String,
    segments: Vec<String>,
}

/// The names Ori's web app has, and where they serve a file itself.
const ORI_HOSTS: [&str; 2] = ["ori.taylors.tech/", "files.taylors.tech/"];
const RAW: [&str; 2] = ["api/files/", "api/fs/raw/"];

/// The lowercased workspace path that `page`, a normalized address, opens in Ori.
fn ori_path(page: &str) -> Option<&str> {
    let address = ORI_HOSTS.iter().find_map(|host| page.strip_prefix(host)).or_else(|| page.strip_prefix("taylors.tech/").filter(|path| path.starts_with(RAW[0])))?;
    Some(RAW.iter().find_map(|raw| address.strip_prefix(raw)).unwrap_or(address))
}

fn normalize_link(text: &str) -> Option<Link> {
    let trimmed = text.trim().trim_start_matches(['(', '<', '[', '"', '\'']).trim_end_matches([')', '.', ',', ';', ':', '!', '?', ']', '>', '"', '\'']).to_string();
    let address = if SCHEME.is_match(&trimmed) {
        trimmed
    } else if BARE_ADDRESS.is_match(&trimmed) {
        format!("https://{trimmed}")
    } else {
        return None;
    };
    let url = Url::parse(&address).ok()?;
    if url.scheme() != "http" && url.scheme() != "https" {
        let whole = address.to_lowercase().trim_end_matches('/').to_string();
        let page = whole.split('#').next().unwrap_or("").trim_end_matches('/').to_string();
        return Some(Link { full: whole, page, segments: vec![] });
    }
    let host = url.host_str().unwrap_or("").to_lowercase();
    let host = host.strip_prefix("www.").unwrap_or(&host);
    let host = match url.port() {
        Some(port) => format!("{host}:{port}"),
        None => host.to_string(),
    };
    let path = percent_encoding::percent_decode_str(url.path()).decode_utf8().map_or_else(|_| url.path().to_string(), |text| text.into_owned()).to_lowercase();
    let path = path.trim_end_matches('/');
    let page = format!("{host}{}", NUMBERED_PAGE.replace(path, "$1"));
    let query = url.query().filter(|query| !query.is_empty()).map(|query| format!("?{}", query.to_lowercase())).unwrap_or_default();
    Some(Link { full: format!("{host}{path}{query}"), segments: page.split('/').skip(1).filter(|s| !s.is_empty()).map(str::to_string).collect(), page })
}

fn addresses(item: &Item) -> Vec<String> {
    let mut values: Vec<String> = Vec::new();
    if item.item_type == "todo" {
        if let Some(url) = item.frontmatter.get("url").and_then(|v| v.as_str()) {
            values.push(url.to_string());
        }
        if let Some(links) = item.frontmatter.get("links").and_then(|v| v.as_array()) {
            values.extend(links.iter().filter_map(|v| v.as_str().map(str::to_string)));
        }
    }
    if let Some(link) = &item.link {
        values.push(link.uri.clone());
    }
    values.iter().flat_map(|value| URL_IN_TEXT.find_iter(value).map(|m| m.as_str().to_string()).collect::<Vec<_>>()).collect()
}

impl SearchIndex {
    pub fn new(snapshot: &Snapshot) -> SearchIndex {
        let mut index = SearchIndex { entries: Vec::with_capacity(snapshot.len()), by_full: HashMap::new(), by_page: HashMap::new(), by_segment: HashMap::new(), segments: HashMap::new() };
        for item in snapshot.items() {
            let name = item.path.rsplit('/').next().unwrap_or(&item.path);
            let title = item.title.as_deref().filter(|title| !title.is_empty()).map(plain_title_text).unwrap_or_default();
            let search_text = format!("{name} {title} {}", item.path);
            let (lower, next) = prepare_target(&search_text);
            let position = index.entries.len();
            for address in addresses(item) {
                let Some(link) = normalize_link(&address) else { continue };
                index.by_full.entry(link.full).or_default().push(position);
                index.by_page.entry(link.page).or_default().push(position);
                for segment in &link.segments {
                    if segment.chars().any(|c| c.is_ascii_digit()) {
                        index.by_segment.entry(segment.clone()).or_default().insert(position);
                    }
                }
                if !link.segments.is_empty() {
                    index.segments.entry(position).or_default().push(link.segments);
                }
            }
            index.entries.push(SearchEntry { path: item.path.clone(), search_text, entry_kind: item.entry_kind, lower, next });
        }
        index
    }

    /// Entries the query names by link: -3 for the item an Ori address opens, -2 for the same address, -1 for the same page, 2 for a number with the repository or other segments around it.
    fn link_matches(&self, query: &str) -> HashMap<usize, i32> {
        let mut matches = HashMap::new();
        let link = if query.trim().chars().any(char::is_whitespace) { None } else { normalize_link(query) };
        if let Some(link) = link {
            for position in self.by_full.get(&link.full).into_iter().flatten() {
                matches.insert(*position, -2);
            }
            for position in self.by_page.get(&link.page).into_iter().flatten() {
                matches.entry(*position).or_insert(-1);
            }
            if let Some(path) = ori_path(&link.page) {
                matches.extend(self.entries.iter().enumerate().filter(|(_, entry)| entry.path.to_lowercase() == path).map(|(position, _)| (position, -3)));
            }
            return matches;
        }
        let lowered = query.to_lowercase();
        let tokens: Vec<&str> = lowered.split(|c: char| c.is_whitespace() || c == '#' || c == '/').filter(|t| !t.is_empty()).collect();
        let identifiers: Vec<&&str> = tokens.iter().filter(|t| t.chars().any(|c| c.is_ascii_digit())).collect();
        if identifiers.is_empty() || tokens.len() > MAX_LINK_QUERY_TOKENS {
            return matches;
        }
        let mut candidates: Option<HashSet<usize>> = None;
        for identifier in identifiers {
            let found = self.by_segment.get(*identifier).cloned().unwrap_or_default();
            candidates = Some(match candidates {
                None => found,
                Some(previous) => previous.intersection(&found).copied().collect(),
            });
        }
        for position in candidates.unwrap_or_default() {
            if self.segments.get(&position).is_some_and(|links| links.iter().any(|segments| tokens.iter().all(|token| segments.iter().any(|s| s == token)))) {
                matches.insert(position, 2);
            }
        }
        matches
    }

    /// The paths that best match `query`, best first.
    pub fn search(&self, query: &str, limit: usize, history: &Accesses, now_ms: i64) -> Vec<String> {
        let needle = query.trim();
        if needle.is_empty() {
            return vec![];
        }
        let prepared = Needle::new(needle);
        let mut scored: Vec<(usize, f64)> = self.entries.iter().enumerate().filter_map(|(position, entry)| prepared.score(entry).map(|score| (position, score))).collect();
        let fuzzy_limit = (limit * 10).max(200);
        scored.sort_by(|a, b| b.1.partial_cmp(&a.1).unwrap_or(Ordering::Equal));
        let mut candidates: HashMap<usize, f64> = HashMap::new();
        let links = self.link_matches(needle);
        for position in links.keys() {
            candidates.insert(*position, 0.0);
        }
        for (position, score) in scored.iter().take(fuzzy_limit) {
            candidates.insert(*position, *score);
        }
        for (position, score) in &scored {
            if path_tier(&self.entries[*position].path, needle) < 4 {
                candidates.insert(*position, *score);
            }
        }
        let tier = |position: usize| match links.get(&position) {
            Some(tier @ -3..=-1) => *tier,
            Some(_) => path_tier(&self.entries[position].path, needle).min(1),
            None => path_tier(&self.entries[position].path, needle),
        };
        let mut ordered: Vec<(usize, f64, i32)> = candidates.into_iter().map(|(position, score)| (position, score, tier(position))).collect();
        ordered.sort_by(|left, right| {
            let penalty = |(position, _, tier): &(usize, f64, i32)| i32::from(*tier > 0 && *tier <= 2 && self.entries[*position].entry_kind == EntryKind::Symlink);
            left.2
                .cmp(&right.2)
                .then(penalty(left).cmp(&penalty(right)))
                .then_with(|| {
                    let ranked = |(position, score, _): &(usize, f64, i32)| ranked_score(*score, history.get(&self.entries[*position].path), now_ms);
                    ranked(right).partial_cmp(&ranked(left)).unwrap_or(Ordering::Equal)
                })
                .then(self.entries[left.0].path.encode_utf16().count().cmp(&self.entries[right.0].path.encode_utf16().count()))
                .then_with(|| collate_compare(&self.entries[left.0].path, &self.entries[right.0].path))
        });
        ordered.into_iter().take(limit).map(|(position, ..)| self.entries[position].path.clone()).collect()
    }
}

/// How often and how lately each path was opened: `(access count, last access in ms)`.
pub type Accesses = HashMap<String, (i64, i64)>;

const FRECENCY_HALF_LIFE_MS: f64 = 30.0 * 24.0 * 60.0 * 60.0 * 1000.0;
const MAX_FRECENCY_BONUS: f64 = 0.12;

fn ranked_score(fuzzy: f64, access: Option<&(i64, i64)>, now_ms: i64) -> f64 {
    let Some((count, last)) = access else { return fuzzy };
    let age = (now_ms - last).max(0) as f64;
    let frecency = ((*count + 1) as f64).log2() * 0.5f64.powf(age / FRECENCY_HALF_LIFE_MS);
    fuzzy + (frecency * 0.025).min(MAX_FRECENCY_BONUS)
}

fn path_tier(path: &str, query: &str) -> i32 {
    let path = path.to_lowercase();
    let query = query.to_lowercase();
    let name = path.rsplit('/').next().unwrap_or(&path);
    if query.contains('/') && path == query {
        0
    } else if name == query {
        1
    } else if name.starts_with(&query) || ends_with_words(&path, &query) {
        2
    } else if path.starts_with(&query) {
        3
    } else {
        4
    }
}

/// Whether each word of `query` (split at spaces and slashes) starts the matching segment among the path's last segments, as "ori todos" does for `tools/ori/todos`.
fn ends_with_words(path: &str, query: &str) -> bool {
    let words: Vec<&str> = query.split(|c: char| c.is_whitespace() || c == '/').filter(|word| !word.is_empty()).collect();
    let segments: Vec<&str> = path.split('/').collect();
    words.len() > 1 && words.len() <= segments.len() && segments[segments.len() - words.len()..].iter().zip(&words).all(|(segment, word)| segment.starts_with(word))
}

fn units(text: &str) -> Vec<u16> {
    text.to_lowercase().encode_utf16().collect()
}

fn prepare_target(text: &str) -> (Vec<u16>, Vec<usize>) {
    (units(text), next_beginnings(&text.encode_utf16().collect::<Vec<_>>()))
}

fn next_beginnings(target: &[u16]) -> Vec<usize> {
    let (mut beginnings, mut was_upper, mut was_alnum) = (Vec::new(), false, false);
    for (index, &code) in target.iter().enumerate() {
        let upper = (65..=90).contains(&code);
        let alnum = upper || (97..=122).contains(&code) || (48..=57).contains(&code);
        if upper && !was_upper || !was_alnum || !alnum {
            beginnings.push(index);
        }
        was_upper = upper;
        was_alnum = alnum;
    }
    let mut next = Vec::with_capacity(target.len());
    let (mut last, mut last_index) = (beginnings.first().copied(), 0usize);
    for index in 0..target.len() {
        if last.is_some_and(|last| last > index) {
            next.push(last.unwrap());
        } else {
            last_index += 1;
            last = beginnings.get(last_index).copied();
            next.push(last.unwrap_or(target.len()));
        }
    }
    next
}

struct Needle {
    lower: Vec<u16>,
    spaces: Vec<Vec<u16>>,
}

impl Needle {
    fn new(text: &str) -> Needle {
        let lower = units(text);
        let spaces = if lower.contains(&32) {
            let mut seen = HashSet::new();
            text.split_whitespace().filter(|part| seen.insert(part.to_string())).map(units).collect()
        } else {
            vec![]
        };
        Needle { lower, spaces }
    }

    fn score(&self, entry: &SearchEntry) -> Option<f64> {
        if self.spaces.is_empty() {
            return algorithm(&self.lower, &entry.lower, &entry.next).map(|result| result.0);
        }
        self.algorithm_spaces(entry).map(|result| result.0)
    }

    fn algorithm_spaces(&self, entry: &SearchEntry) -> Option<(f64, Vec<usize>)> {
        let mut next = entry.next.clone();
        let mut score = 0.0;
        let mut first_seen_last = 0usize;
        let count = self.spaces.len() as f64;
        let mut seen: Vec<usize> = Vec::new();
        for (position, search) in self.spaces.iter().enumerate() {
            let (value, indexes) = algorithm(search, &entry.lower, &next)?;
            if position + 1 != self.spaces.len() && indexes.windows(2).all(|pair| pair[1] - pair[0] == 1) {
                let begin = indexes.last().unwrap() + 1;
                let replace = next[begin - 1];
                for index in (0..begin).rev() {
                    if next[index] != replace {
                        break;
                    }
                    next[index] = begin;
                }
            }
            score += value / count;
            if indexes[0] < first_seen_last {
                score -= ((first_seen_last - indexes[0]) * 2) as f64;
            }
            first_seen_last = indexes[0];
            for index in indexes {
                if !seen.contains(&index) {
                    seen.push(index);
                }
            }
        }
        if let Some((whole, indexes)) = algorithm(&self.lower, &entry.lower, &entry.next) {
            if whole > score {
                return Some((whole, indexes));
            }
        }
        Some((score, seen))
    }
}

/// fuzzysort's `algorithm` for one search: the score (higher is better, at most 0) and the matched indexes, or none.
fn algorithm(search: &[u16], target: &[u16], next: &[usize]) -> Option<(f64, Vec<usize>)> {
    let (search_len, target_len) = (search.len(), target.len());
    let mut simple = Vec::with_capacity(search_len);
    let (mut search_i, mut target_i) = (0, 0);
    loop {
        if search[search_i] == target[target_i] {
            simple.push(target_i);
            search_i += 1;
            if search_i == search_len {
                break;
            }
        }
        target_i += 1;
        if target_i >= target_len {
            return None;
        }
    }
    let mut strict: Vec<usize> = Vec::new();
    let mut success_strict = false;
    search_i = 0;
    target_i = if simple[0] == 0 { 0 } else { next[simple[0] - 1] };
    let mut backtracks = 0;
    if target_i != target_len {
        loop {
            if target_i >= target_len {
                if search_i == 0 {
                    break;
                }
                backtracks += 1;
                if backtracks > 200 {
                    break;
                }
                search_i -= 1;
                let last = strict.pop().unwrap();
                target_i = next[last];
            } else if search[search_i] == target[target_i] {
                strict.push(target_i);
                search_i += 1;
                if search_i == search_len {
                    success_strict = true;
                    break;
                }
                target_i += 1;
            } else {
                target_i = next[target_i];
            }
        }
    }
    let mut substring = if search_len <= 1 { None } else { find_units(target, search, simple[0]) };
    let mut substring_beginning = substring.is_some_and(|at| at == 0 || next[at - 1] == at);
    if let (Some(at), false) = (substring, substring_beginning) {
        let mut i = 0;
        while i < next.len() {
            if i > at && (0..search_len).all(|s| target.get(i + s) == Some(&search[s])) {
                substring = Some(i);
                substring_beginning = true;
                break;
            }
            i = next[i];
        }
    }
    let score_of = |matches: &[usize]| {
        let mut score = 0.0f64;
        let mut groups = 0.0f64;
        for i in 1..search_len {
            if matches[i] - matches[i - 1] != 1 {
                score -= matches[i] as f64;
                groups += 1.0;
            }
        }
        let unmatched = (matches[search_len - 1] - matches[0]) as f64 - (search_len as f64 - 1.0);
        score -= (12.0 + unmatched) * groups;
        if matches[0] != 0 {
            score -= (matches[0] * matches[0]) as f64 * 0.2;
        }
        if !success_strict {
            score *= 1000.0;
        } else {
            let mut unique = 1;
            let mut i = next[0];
            while i < target_len {
                unique += 1;
                i = next[i];
            }
            if unique > 24 {
                score *= ((unique - 24) * 10) as f64;
            }
        }
        let longer = (target_len as f64 - search_len as f64) / 2.0;
        score -= longer;
        let square = 1.0 + (search_len * search_len) as f64;
        if substring.is_some() {
            score /= square;
        }
        if substring_beginning {
            score /= square;
        }
        score - longer
    };
    let at = substring.unwrap_or(0);
    let from_substring = |_: ()| (at..at + search_len).collect::<Vec<usize>>();
    let best = if !success_strict {
        if substring.is_some() { from_substring(()) } else { simple }
    } else if substring_beginning {
        from_substring(())
    } else {
        strict
    };
    Some((score_of(&best), best))
}

fn find_units(haystack: &[u16], needle: &[u16], from: usize) -> Option<usize> {
    if needle.is_empty() || haystack.len() < needle.len() {
        return None;
    }
    (from..=haystack.len() - needle.len()).find(|&start| haystack[start..start + needle.len()] == *needle)
}
