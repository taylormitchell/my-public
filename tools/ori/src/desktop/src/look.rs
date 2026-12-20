//! Web desktop's look in Rune: its colours (`:root` in `src/web/styles.css`, light and dark), the sizes of its dense desktop
//! layout, and its icons (`src/web/components/ui/Icon.tsx`, `TodoStateShape.tsx`). Web is the design's source of truth; when
//! it changes a token, change it here.

use crate::page::Todo;
use rune::tok::{self, Theme};
use rune::{Color, El, Icon, LoopSpec, TextStyle, el, icon};
use std::ops::Deref;

/// Body text and the row's label: 14 px on 21 px lines in rows 27 px high.
pub const BODY: TextStyle = TextStyle::new(14.0, 400.0).lh(21.0);
pub const SMALL: TextStyle = TextStyle::new(13.0, 400.0);
/// A toast's message, as web's 14 px `.toast`.
pub const TOAST: TextStyle = TextStyle::new(14.0, 400.0);
pub const CHIP: TextStyle = TextStyle::new(11.5, 400.0);
pub const STRONG: TextStyle = TextStyle::new(14.0, 500.0).lh(21.0);
pub const SECTION: TextStyle = TextStyle::new(12.0, 500.0);
pub const SECTION_TITLE: TextStyle = TextStyle::new(14.0, 600.0);
/// A folder's title in a row, a little heavier than a file's.
pub const FOLDER_TITLE: TextStyle = TextStyle::new(14.0, 550.0).lh(21.0);
/// A Markdown or text file's page, as web's `.md-view` on desktop.
pub const PROSE: TextStyle = TextStyle::new(15.0, 400.0).lh(24.0);
/// A source file on its page: monospaced, as the web's code viewer.
pub const CODE: TextStyle = TextStyle::new(13.0, 400.0).lh(20.0).mono();
pub const PAGE_TITLE: TextStyle = TextStyle::new(24.0, 700.0);
/// A text item heading's size by level, in a row.
pub const HEADING: [TextStyle; 3] = [TextStyle::new(19.0, 650.0).lh(24.7), TextStyle::new(16.5, 650.0).lh(21.45), TextStyle::new(15.0, 650.0).lh(19.5)];
pub const ROW_H: f32 = 27.0;
/// The gutter left of a row's glyph: the drag handle (20) and the disclosure (24), with 20 for web's Add control.
pub const GUTTER: f32 = 64.0;
pub const GLYPH_W: f32 = 22.0;
pub const GLYPH_GAP: f32 = 6.0;
/// The page's text column, centred in its pane with the gutter's width as its margins.
pub const COLUMN: f32 = 720.0;
pub const SIDEBAR_W: f32 = 208.0;
pub const STRIP_H: f32 = 34.0;
pub const TOOLBAR_H: f32 = 40.0;
pub const FIELD_LABEL_W: f32 = 104.0;

/// The colours: rune's `Theme` slots (which the Markdown styling also reads) filled with web's, and web's other colours.
#[derive(Clone, Copy)]
pub struct Look {
    pub theme: Theme,
    pub dark: bool,
    pub sidebar: Color,
    pub faint: Color,
    pub border: Color,
    pub accent: Color,
    pub danger: Color,
    /// The sync dot while the app catches up, muted; while it cannot reach the workspace the dot is `danger`.
    pub catching: Color,
    /// A todo's green: an agent working on it.
    pub todo: Color,
    pub pressed: Color,
    /// A row under the pointer, and the row cursor's band (web's 5 % ink and 9 % accent, mixed onto the page's colour).
    pub row_hover: Color,
    pub cursor_band: Color,
    /// The current favourite in the sidebar.
    pub current: Color,
    /// A selected row's band and the rubber band's fill (web's `--selection-bg`).
    pub selection: Color,
    /// `selection` over `bg`: what a selected row's background is where something must be knocked out of it (the alias mark).
    pub selection_solid: Color,
}

impl Deref for Look {
    type Target = Theme;
    fn deref(&self) -> &Theme { &self.theme }
}

/// An sRGB colour as CSS writes it.
fn rgb(r: u8, g: u8, b: u8) -> Color { rune::color::hex(&format!("#{r:02x}{g:02x}{b:02x}")).unwrap() }

pub fn look(dark: bool) -> Look {
    let mut theme = tok::theme(dark);
    if dark {
        (theme.bg, theme.card, theme.card_border, theme.text, theme.text_secondary, theme.separator, theme.hover, theme.press) =
            (rgb(25, 25, 25), rgb(37, 37, 37), rgb(51, 50, 48), rgb(232, 230, 225), rgb(155, 153, 147), rgb(51, 50, 48), rgb(42, 42, 42), rgb(50, 50, 50));
        Look {
            theme, dark, sidebar: rgb(32, 32, 32), faint: rgb(95, 94, 90), border: rgb(51, 50, 48), accent: rgb(90, 162, 239), danger: rgb(239, 107, 97), catching: rgb(201, 160, 80), todo: rgb(122, 181, 133),
            pressed: rgb(50, 50, 50), row_hover: rgb(37, 37, 37), cursor_band: rgb(31, 37, 44), current: rgb(50, 50, 49), selection: rgb(35, 131, 226).alpha(0.26), selection_solid: rgb(28, 53, 77),
        }
    } else {
        (theme.bg, theme.card, theme.card_border, theme.text, theme.text_secondary, theme.separator, theme.hover, theme.press) =
            (rgb(255, 255, 255), rgb(255, 255, 255), rgb(230, 228, 223), rgb(47, 46, 43), rgb(139, 137, 132), rgb(230, 228, 223), rgb(242, 241, 238), rgb(235, 234, 230));
        Look {
            theme, dark, sidebar: rgb(247, 246, 243), faint: rgb(185, 183, 177), border: rgb(230, 228, 223), accent: rgb(46, 125, 215), danger: rgb(209, 69, 59), catching: rgb(196, 148, 58), todo: rgb(79, 138, 91),
            pressed: rgb(235, 234, 230), row_hover: rgb(245, 245, 244), cursor_band: rgb(236, 243, 251), current: rgb(229, 228, 225), selection: rgb(35, 131, 226).alpha(0.14), selection_solid: rgb(224, 238, 251),
        }
    }
}

macro_rules! icons {
    ($($name:ident = $path:literal,)*) => {
        $(pub static $name: Icon = Icon::svg(stringify!($name), concat!(
            r#"<svg viewBox="0 0 24 24" fill="none" stroke="white" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d=""#, $path, r#""/></svg>"#));)*
    };
}

icons! {
    CHEVRON = "M9 6l6 6-6 6",
    SEARCH = "M11 4a7 7 0 1 0 0 14a7 7 0 1 0 0-14zM20 20l-4-4",
    PLUS = "M12 5v14M5 12h14",
    FILE = "M7 3h7l4 4v14H7zM14 3v4h4",
    QUERY = "M10 4a6 6 0 1 0 0 12a6 6 0 1 0 0-12zM14.5 14.5L20 20M7.5 10h5",
    LINK = "M14 5h5v5M19 5l-8 8M17 14v5H5V7h5",
    CLOSE = "M6 6l12 12M18 6L6 18",
    MORE = "M5 10.8a1.2 1.2 0 1 0 0 2.4a1.2 1.2 0 1 0 0-2.4zM12 10.8a1.2 1.2 0 1 0 0 2.4a1.2 1.2 0 1 0 0-2.4zM19 10.8a1.2 1.2 0 1 0 0 2.4a1.2 1.2 0 1 0 0-2.4z",
    GRIP = "M9 4.8a1.2 1.2 0 1 0 0 2.4a1.2 1.2 0 1 0 0-2.4zM15 4.8a1.2 1.2 0 1 0 0 2.4a1.2 1.2 0 1 0 0-2.4zM9 10.8a1.2 1.2 0 1 0 0 2.4a1.2 1.2 0 1 0 0-2.4zM15 10.8a1.2 1.2 0 1 0 0 2.4a1.2 1.2 0 1 0 0-2.4zM9 16.8a1.2 1.2 0 1 0 0 2.4a1.2 1.2 0 1 0 0-2.4zM15 16.8a1.2 1.2 0 1 0 0 2.4a1.2 1.2 0 1 0 0-2.4z",
    OPEN = "M14 4h6v6M10 20H4v-6M20 4l-6.5 6.5M4 20l6.5-6.5",
    FOLDER = "M3 6h6l2 2h10v11H3z",
    CHAIN = "M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1 1M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1-1",
    SIDEBAR = "M4 5h16v14H4zM9.5 5v14",
    COMMENT = "M3.6 5.4a3 3 0 0 1 3-3h10.8a3 3 0 0 1 3 3v8.4a3 3 0 0 1-3 3h-6.6l-4.8 4.2v-4.2a3 3 0 0 1-2.4-3z",
    HOME = "M4 11l8-7 8 7M6 10v10h12V10",
    LOGS = "M9 6h11M9 12h11M9 18h11M4.5 6h.01M4.5 12h.01M4.5 18h.01",
    CARDS = "M4 5h7v14H4zM13 5h7v14h-7zM6.5 9h2M15.5 9h2",
    ICONS = "M4 4h6v6H4zM14 4h6v6h-6zM4 14h6v6H4zM14 14h6v6h-6z",
    TRASH = "M5 7h14M10 7V4h4v3M7 7l1 13h8l1-13",
    SETTINGS = "M4 7h9M17 7h3M4 17h3M11 17h9M15 5v4M9 15v4",
    REPEAT = "M5 10a5 5 0 0 1 5-5h7l-2-2M19 14a5 5 0 0 1-5 5H7l2 2",
    BLOCKED = "M12 4a8 8 0 1 0 0 16a8 8 0 1 0 0-16zM6.5 6.5l11 11",
    LATER = "M5 12h14M13 6l6 6-6 6",
    REPLY = "M10.2 18.6L4.2 12.6l6-6M20.4 19.8v-2.4a4.8 4.8 0 0 0-4.8-4.8H4.2",
    BOT = "M12 4v3M8 7h8a3 3 0 0 1 3 3v6a3 3 0 0 1-3 3H8a3 3 0 0 1-3-3v-6a3 3 0 0 1 3-3zM9.5 12v1M14.5 12v1M3 12v3M21 12v3",
    BELL = "M6 16V11a6 6 0 0 1 12 0v5l1.5 2h-15zM10 20h4",
    EDIT = "M4 20h4L19 9l-4-4L4 16z",
    CHECK = "M6 12.5l4 4 8-9",
    MOVE = "M4 7v11h16V9h-8l-2-2zM10 13.5h6M14 11l2.5 2.5L14 16",
    COPY = "M9 9h11v11H9zM5 15V4h11",
    CALENDAR = "M5 6h14v14H5zM5 10h14M9 4v4M15 4v4",
}

macro_rules! marks {
    ($($name:ident = $body:literal,)*) => {
        $(static $name: Icon = Icon::svg(stringify!($name), concat!(
            r#"<svg viewBox="0 0 20 20" fill="none" stroke="white" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round">"#, $body, "</svg>"));)*
    };
}

// The marks inside a todo's box, on TodoStateShape's 20-unit grid; each is drawn in one colour over the box.
marks! {
    BOX = r#"<rect x="1.8" y="1.8" width="16.4" height="16.4" rx="4.5"/>"#,
    BOX_DASHED = r#"<rect x="1.8" y="1.8" width="16.4" height="16.4" rx="4.5" stroke-dasharray="3 2.4"/>"#,
    BOX_FILLED = r#"<rect x="1.8" y="1.8" width="16.4" height="16.4" rx="4.5" fill="white"/>"#,
    TICK = r#"<path d="M5.6 10.4l3 3 5.8-6.6" stroke-width="2"/>"#,
    CROSS = r#"<path d="M6.5 6.5l7 7M13.5 6.5l-7 7" stroke-width="1.8"/>"#,
    HALF = r#"<path d="M10 2.6h3.6a3.6 3.6 0 0 1 3.6 3.6v7.6a3.6 3.6 0 0 1-3.6 3.6H10z" fill="white" stroke="none"/>"#,
    SLASH = r#"<path d="M5.5 5.5l9 9"/>"#,
    CLOCK = r#"<circle cx="10" cy="10" r="4.6" stroke-width="1.3"/><path d="M10 7.6v2.6l1.7 1" stroke-width="1.3"/>"#,
    DOT = r#"<circle cx="10" cy="10" r="3.2" fill="white" stroke="none"/>"#,
    SPINNER = r#"<circle cx="10" cy="10" r="4.4" stroke-width="1.8" stroke-dasharray="20 7.7"/>"#,
    EXCLAIM = r#"<path d="M10 5.6v5.2M10 14.2v.1" stroke-width="2.2"/>"#,
    QUESTION = r#"<path d="M7.9 7.6a2.2 2.2 0 1 1 3.1 2c-.6.3-1 .8-1 1.5v.4M10 14.2v.1" stroke-width="1.8"/>"#,
    FAILED = r#"<path d="M7 7l6 6M13 7l-6 6" stroke-width="1.8"/>"#,
    MERGE = r#"<path d="M6.6 14.4v-1.6Q6.6 9.4 10 9.4T13.4 12.8v1.6M10 9.4V5.4M8.1 7.2L10 5.3l1.9 1.9"/>"#,
    QUEUE = r#"<path d="M6 6.8h8M6 10h8M6 13.2h8"/>"#,
    REVIEW = r#"<path d="M4.9 10Q10 3.6 15.1 10Q10 16.4 4.9 10zM10 9.2a.8.8 0 1 1 0 1.6.8.8 0 1 1 0-1.6z"/>"#,
    ALIAS_ARROW = r#"<path d="M5.2 14.8L14.8 5.2M7.8 5.2h7v7" stroke-width="3.2"/>"#,
    ALIAS_ARROW_KNOCK = r#"<path d="M5.2 14.8L14.8 5.2M7.8 5.2h7v7" stroke-width="7.6"/>"#,
    ALIAS_GLASS = r#"<circle cx="8.6" cy="8.6" r="5.4" stroke-width="3.2"/><path d="M12.8 12.8L17.4 17.4" stroke-width="3.2"/>"#,
    ALIAS_GLASS_KNOCK = r#"<circle cx="8.6" cy="8.6" r="5.4" stroke-width="7.6"/><path d="M12.8 12.8L17.4 17.4" stroke-width="7.6"/>"#,
}

/// The alias mark (ORI-236), 10 points square: Finder's alias arrow for `symlink`, else a magnifier, in `ink` over a knock-out stroke in `halo`, the row's background there.
pub fn alias_mark(kind: &str, ink: Color, halo: Color) -> El {
    let (knock, shape) = if kind == "symlink" { (&ALIAS_ARROW_KNOCK, &ALIAS_ARROW) } else { (&ALIAS_GLASS_KNOCK, &ALIAS_GLASS) };
    el().size(10.0, 10.0).child(icon(knock, 10.0).color(halo).absolute(0.0, 0.0)).child(icon(shape, 10.0).color(ink).absolute(0.0, 0.0))
}

/// An icon `size` points square in `color`.
pub fn glyph_icon(i: &'static Icon, size: f32, color: Color) -> El { icon(i, size).color(color) }

/// A todo's checkbox, `size` points square, as web's `TodoStateShape`: the shape, never the colour, says the state. An agent's
/// state (`Todo::agent`) takes the inside of an empty box: a turning ring while it works or watches, a mark when it needs
/// permission, asks a question or failed, or its provider's mark (`Todo::mark`) in the state's colour.
pub fn todo_box(todo: &Todo, size: f32, l: &Look) -> El {
    let ink = l.text;
    let layer = |mark: &'static Icon, color: Color| icon(mark, size).color(color).absolute(0.0, 0.0);
    let display = if todo.agent.is_some() { "" } else { todo.display.as_str() };
    let frame = match display { "backlog" => &BOX_DASHED, "done" | "closed" => &BOX_FILLED, _ => &BOX };
    let mut shape = el().size(size, size).child(layer(frame, ink));
    let inner = match display {
        "done" => Some((&TICK, l.bg)),
        "closed" => Some((&CROSS, l.bg)),
        "active" => Some((&HALF, ink)),
        "blocked" => Some((&SLASH, ink)),
        "scheduled" => Some((&CLOCK, ink)),
        "review" => Some((&DOT, ink)),
        _ => None,
    };
    if let Some((mark, color)) = inner { shape = shape.child(layer(mark, color)); }
    let mark = match todo.mark.as_deref() { Some("merge") => Some(&MERGE), Some("queue") => Some(&QUEUE), Some("review") => Some(&REVIEW), _ => None };
    match (todo.agent.as_deref(), mark) {
        (Some("permission" | "question"), Some(mark)) => shape = shape.child(layer(mark, l.accent)),
        (Some("failed"), Some(mark)) => shape = shape.child(layer(mark, l.danger)),
        (Some(_), Some(mark)) => shape = shape.child(layer(mark, l.todo)),
        (Some("working"), None) => shape = shape.child(layer(&SPINNER, l.todo).looping(LoopSpec::rotation(0.9))),
        (Some("watching"), None) => shape = shape.child(layer(&SPINNER, l.todo).looping(LoopSpec::rotation(2.4))),
        (Some("permission"), None) => shape = shape.child(layer(&EXCLAIM, l.accent)),
        (Some("question"), None) => shape = shape.child(layer(&QUESTION, l.accent)),
        (Some("failed"), None) => shape = shape.child(layer(&FAILED, l.danger)),
        _ => {}
    }
    if todo.title.is_empty() { shape } else { shape.help(todo.title.clone()) }
}
