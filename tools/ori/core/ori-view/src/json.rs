//! Reads of the JSON the clients hand over: items and listings keep every field they came with, hydrated ones included.

use serde_json::Value;

static NULL: Value = Value::Null;

pub fn get<'a>(value: &'a Value, key: &str) -> &'a Value {
    value.get(key).unwrap_or(&NULL)
}

pub fn text<'a>(value: &'a Value, key: &str) -> Option<&'a str> {
    value.get(key).and_then(Value::as_str)
}

/// A string field, empty when absent or not a string.
pub fn string<'a>(value: &'a Value, key: &str) -> &'a str {
    text(value, key).unwrap_or("")
}

/// A string with something in it once trimmed.
pub fn filled(value: &Value) -> Option<&str> {
    value.as_str().map(str::trim).filter(|text| !text.is_empty())
}

pub fn frontmatter(item: &Value) -> &Value {
    get(item, "frontmatter")
}

pub fn item_type(item: &Value) -> &str {
    string(item, "type")
}

pub fn entry_kind(item: &Value) -> &str {
    string(item, "entryKind")
}

pub fn path(item: &Value) -> &str {
    string(item, "path")
}

pub fn is_directory(item: &Value) -> bool {
    entry_kind(item) == "directory"
}

pub fn has_query_source(item: &Value) -> bool {
    is_directory(item) && frontmatter(item).get("query").is_some_and(Value::is_string)
}

/// The sort or group a folder or todo saves for its listing.
pub fn saved_listing_field<'a>(item: &'a Value, field: &str) -> Option<&'a str> {
    if !is_directory(item) {
        return None;
    }
    filled(get(frontmatter(item), field))
}

pub fn parent_path(path: &str) -> &str {
    path.rfind('/').map_or("", |index| &path[..index])
}

pub fn base_name(path: &str) -> &str {
    path.rfind('/').map_or(path, |index| &path[index + 1..])
}

pub fn is_comment_folder_path(path: &str) -> bool {
    let name = base_name(path);
    name == "log" || (name == "comments" && base_name(parent_path(path)) == ".ori")
}

pub fn is_comment_path(path: &str) -> bool {
    path.ends_with(".md") && !parent_path(path).is_empty() && is_comment_folder_path(parent_path(path))
}

pub fn comment_directory_path(comment_path: &str) -> &str {
    let folder = parent_path(comment_path);
    if base_name(folder) == "log" { parent_path(folder) } else { parent_path(parent_path(folder)) }
}
