//! What a file is from its name: the media type it has, whether Ori shows and edits it as text, and which viewer its page
//! opens in. The engine, the server's raw route and every client ask this one table.

use crate::merge::save_after_ms;
use serde::Serialize;

/// How a file's page shows it.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "kebab-case")]
pub enum Viewer {
    Markdown,
    Html,
    Code,
    Text,
    Table,
    Json,
    Link,
    Image,
    Pdf,
    Audio,
    Video,
    Font,
    /// A decision's answer form (DCN-05); its file is Markdown.
    Decision,
    None,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct FileKind {
    /// The file's media type, as the API reports it.
    pub media_type: &'static str,
    /// The `Content-Type` its raw bytes are served with: text as UTF-8, and Markdown and source as plain text so a browser
    /// shows them rather than downloading them.
    pub served_type: &'static str,
    /// Whether Ori reads it as text, so it can preview and edit it (within the edit limit).
    pub text: bool,
    pub viewer: Viewer,
    /// The language a code viewer highlights it as.
    pub language: Option<&'static str>,
    /// How long after the last key an editor saves it, in milliseconds (`merge::save_after_ms`).
    pub save_after_ms: u32,
}

struct Kind {
    extensions: &'static [&'static str],
    media_type: &'static str,
    served_type: &'static str,
    text: bool,
    viewer: Viewer,
    language: Option<&'static str>,
}

const PLAIN: &str = "text/plain; charset=utf-8";

const fn text(extensions: &'static [&'static str], media_type: &'static str, viewer: Viewer, language: Option<&'static str>) -> Kind {
    Kind { extensions, media_type, served_type: PLAIN, text: true, viewer, language }
}

const fn code(extensions: &'static [&'static str], language: &'static str) -> Kind {
    text(extensions, "text/plain", Viewer::Code, Some(language))
}

const fn binary(extensions: &'static [&'static str], media_type: &'static str, viewer: Viewer) -> Kind {
    Kind { extensions, media_type, served_type: media_type, text: false, viewer, language: None }
}

const KINDS: &[Kind] = &[
    text(&[".md", ".markdown"], "text/markdown", Viewer::Markdown, Some("markdown")),
    Kind { extensions: &[".html", ".htm"], media_type: "text/html", served_type: "text/html; charset=utf-8", text: true, viewer: Viewer::Html, language: Some("html") },
    Kind { extensions: &[".csv"], media_type: "text/csv", served_type: "text/csv; charset=utf-8", text: true, viewer: Viewer::Table, language: None },
    text(&[".tsv"], "text/tab-separated-values", Viewer::Table, None),
    Kind { extensions: &[".json"], media_type: "application/json", served_type: "application/json", text: true, viewer: Viewer::Json, language: Some("json") },
    text(&[".uri"], "text/uri-list", Viewer::Link, None),
    text(&["", ".txt", ".link", ".block", ".text"], "text/plain", Viewer::Text, None),
    Kind { extensions: &[".js", ".mjs", ".cjs"], media_type: "text/javascript", served_type: "text/javascript; charset=utf-8", text: true, viewer: Viewer::Code, language: Some("javascript") },
    Kind { extensions: &[".css"], media_type: "text/css", served_type: "text/css; charset=utf-8", text: true, viewer: Viewer::Code, language: Some("css") },
    code(&[".jsx"], "jsx"),
    code(&[".ts", ".mts", ".cts"], "typescript"),
    code(&[".tsx"], "tsx"),
    code(&[".py"], "python"),
    code(&[".rs"], "rust"),
    code(&[".go"], "go"),
    code(&[".c", ".h"], "c"),
    code(&[".cpp", ".cc", ".hpp"], "cpp"),
    code(&[".java"], "java"),
    code(&[".kt", ".kts"], "kotlin"),
    code(&[".swift"], "swift"),
    code(&[".rb"], "ruby"),
    code(&[".sh", ".bash", ".zsh"], "shell"),
    code(&[".scss"], "scss"),
    code(&[".sql"], "sql"),
    code(&[".toml"], "toml"),
    text(&[".yaml", ".yml"], "application/yaml", Viewer::Code, Some("yaml")),
    code(&[".xml"], "xml"),
    code(&[".ini", ".conf", ".cfg"], "toml"),
    code(&[".lua"], "lua"),
    code(&[".diff", ".patch"], "diff"),
    binary(&[".png"], "image/png", Viewer::Image),
    binary(&[".jpg", ".jpeg"], "image/jpeg", Viewer::Image),
    binary(&[".gif"], "image/gif", Viewer::Image),
    binary(&[".webp"], "image/webp", Viewer::Image),
    binary(&[".avif"], "image/avif", Viewer::Image),
    binary(&[".svg"], "image/svg+xml", Viewer::Image),
    binary(&[".bmp"], "image/bmp", Viewer::Image),
    binary(&[".ico"], "image/x-icon", Viewer::Image),
    binary(&[".heic"], "image/heic", Viewer::Image),
    binary(&[".heif"], "image/heif", Viewer::Image),
    binary(&[".pdf"], "application/pdf", Viewer::Pdf),
    binary(&[".mp3"], "audio/mpeg", Viewer::Audio),
    binary(&[".m4a"], "audio/mp4", Viewer::Audio),
    binary(&[".aac"], "audio/aac", Viewer::Audio),
    binary(&[".wav"], "audio/wav", Viewer::Audio),
    binary(&[".ogg", ".oga"], "audio/ogg", Viewer::Audio),
    binary(&[".opus"], "audio/opus", Viewer::Audio),
    binary(&[".flac"], "audio/flac", Viewer::Audio),
    binary(&[".mp4", ".m4v"], "video/mp4", Viewer::Video),
    binary(&[".mov"], "video/quicktime", Viewer::Video),
    binary(&[".webm"], "video/webm", Viewer::Video),
    binary(&[".woff"], "font/woff", Viewer::Font),
    binary(&[".woff2"], "font/woff2", Viewer::Font),
    binary(&[".ttf"], "font/ttf", Viewer::Font),
    binary(&[".otf"], "font/otf", Viewer::Font),
    binary(&[".wasm"], "application/wasm", Viewer::None),
    binary(&[".zip"], "application/zip", Viewer::None),
    binary(&[".sqlite", ".sqlite3", ".db"], "application/vnd.sqlite3", Viewer::None),
];

const OTHER: Kind = binary(&[], "application/octet-stream", Viewer::None);

/// A name's extension as Ori compares it: lowercase with its dot, and empty for none or a leading-dot name (`.env`).
pub fn extension(name: &str) -> String {
    let base = name.rsplit('/').next().unwrap_or(name);
    match base.rfind('.') {
        Some(index) if index > 0 => base[index..].to_lowercase(),
        _ => String::new(),
    }
}

/// What a file with this name (or path) is.
pub fn file_kind(name: &str) -> FileKind {
    if crate::decision::is_decision_name(name) {
        return FileKind { media_type: "text/markdown", served_type: "text/plain; charset=utf-8", text: true, viewer: Viewer::Decision, language: Some("markdown"), save_after_ms: save_after_ms(Viewer::Decision) };
    }
    let extension = extension(name);
    let kind = KINDS.iter().find(|kind| kind.extensions.contains(&extension.as_str())).unwrap_or(&OTHER);
    FileKind { media_type: kind.media_type, served_type: kind.served_type, text: kind.text, viewer: kind.viewer, language: kind.language, save_after_ms: save_after_ms(kind.viewer) }
}

/// A CSV or TSV file's rows of cells: `delimiter` separates cells, a cell may be quoted to hold delimiters, quotes
/// (doubled) and line breaks, and a line ends with LF or CRLF.
pub fn parse_delimited(text: &str, delimiter: char) -> Vec<Vec<String>> {
    let mut rows = Vec::new();
    let mut row = Vec::new();
    let mut cell = String::new();
    let mut quoted = false;
    let mut chars = text.chars().peekable();
    while let Some(char) = chars.next() {
        if quoted {
            match char {
                '"' if chars.peek() == Some(&'"') => { cell.push('"'); chars.next(); }
                '"' => quoted = false,
                _ => cell.push(char),
            }
        } else if char == '"' && cell.is_empty() {
            quoted = true;
        } else if char == delimiter {
            row.push(std::mem::take(&mut cell));
        } else if char == '\n' || char == '\r' {
            if char == '\r' && chars.peek() == Some(&'\n') { chars.next(); }
            row.push(std::mem::take(&mut cell));
            rows.push(std::mem::take(&mut row));
        } else {
            cell.push(char);
        }
    }
    if !cell.is_empty() || !row.is_empty() {
        row.push(cell);
        rows.push(row);
    }
    rows
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn kinds() {
        assert_eq!(file_kind("notes/a.md").viewer, Viewer::Markdown);
        assert_eq!(file_kind("A.PNG").viewer, Viewer::Image);
        assert_eq!(file_kind("src/app.tsx").language, Some("tsx"));
        assert_eq!(file_kind("data.tsv").viewer, Viewer::Table);
        assert!(file_kind(".env").text);
        assert!(file_kind("Makefile").text);
        assert!(!file_kind("photo.heic").text);
        assert_eq!(file_kind("a.dir/archive").viewer, Viewer::Text);
        assert_eq!(file_kind("x.bin").media_type, "application/octet-stream");
        assert_eq!(file_kind("talk.mp3").served_type, "audio/mpeg");
        assert_eq!(file_kind("a.md").served_type, PLAIN);
    }

    #[test]
    fn delimited() {
        assert_eq!(parse_delimited("a,b\r\n\"x, \"\"y\"\"\",2\n", ','), vec![vec!["a", "b"], vec!["x, \"y\"", "2"]]);
        assert_eq!(parse_delimited("1\t2", '\t'), vec![vec!["1", "2"]]);
    }
}
