//! Which workspace the window shows and through which service: a folder on this machine served by the Rust engine in this
//! process, or an Ori server by URL. The choice is remembered (`Prefs`, in the app's config folder) for the next launch.

use crate::client::{Http, OriClient, Result};
use crate::live::Live;
use crate::local::Local;
use rune::prefs::Prefs;
use serde::{Deserialize, Serialize};
use std::path::PathBuf;
use std::sync::Arc;

const MY_PC: &str = "https://my-pc.tailc0f1bc.ts.net:8443/api";

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(tag = "kind", rename_all = "lowercase")]
pub enum Choice {
    Local { name: String, root: PathBuf },
    Remote { name: String, url: String },
}

impl Choice {
    pub fn name(&self) -> &str {
        match self { Choice::Local { name, .. } | Choice::Remote { name, .. } => name }
    }

    pub fn place(&self) -> String {
        match self { Choice::Local { root, .. } => format!("{} on this machine", root.display()), Choice::Remote { url, .. } => url.clone() }
    }

    /// What central telemetry calls the machine serving this workspace.
    pub fn host(&self) -> String {
        match self { Choice::Local { .. } => crate::telemetry::LOCAL_HOST.into(), Choice::Remote { url, .. } => crate::telemetry::host_name(url) }
    }

    pub fn connect(&self) -> Result<Arc<dyn OriClient>> {
        Ok(match self {
            Choice::Local { root, .. } => Arc::new(Local::open(root)?),
            Choice::Remote { url, .. } => Arc::new(Http::new(url.clone())),
        })
    }

    /// What answers `/live` (OpenCode's session state) for a workspace served by `client`: the service itself, or for a folder
    /// on this machine, the Ori servers that run the OpenCode integration (`ORI_DESKTOP_LIVE` names one instead), as the iOS
    /// app asks them.
    pub fn live(&self, client: &Arc<dyn OriClient>) -> Live {
        Live::new(match self {
            Choice::Local { .. } => match std::env::var("ORI_DESKTOP_LIVE") {
                Ok(url) => vec![Arc::new(Http::new(url))],
                Err(_) => known().into_iter().filter_map(|choice| match choice { Choice::Remote { url, .. } => Some(Arc::new(Http::new(url)) as Arc<dyn OriClient>), Choice::Local { .. } => None }).collect(),
            },
            Choice::Remote { .. } => vec![client.clone()],
        })
    }

    /// A workspace typed into the picker: a URL is an Ori server's API (`/api` is added when missing), anything else a folder.
    pub fn parse(input: &str) -> Option<Choice> {
        let input = input.trim();
        if input.is_empty() { return None; }
        if input.starts_with("http://") || input.starts_with("https://") {
            let url = input.trim_end_matches('/');
            let url = if url.ends_with("/api") { url.to_owned() } else { format!("{url}/api") };
            let name = url.split("//").nth(1).and_then(|rest| rest.split(['.', ':', '/']).next()).unwrap_or("server").to_owned();
            return Some(Choice::Remote { name, url });
        }
        let root = match input.strip_prefix("~/") {
            Some(rest) => PathBuf::from(std::env::var_os("HOME")?).join(rest),
            None => PathBuf::from(input),
        };
        let name = root.file_name().map(|name| name.to_string_lossy().into_owned()).unwrap_or_else(|| input.to_owned());
        Some(Choice::Local { name, root })
    }
}

/// The workspaces the picker offers before any typed one: `~/my` on this machine, and the two always-on services over the tailnet.
pub fn known() -> Vec<Choice> {
    let mut known = Vec::new();
    if let Some(home) = std::env::var_os("HOME").map(PathBuf::from) && home.join("my/.ori").is_dir() {
        known.push(Choice::Local { name: "This Mac".into(), root: home.join("my") });
    }
    known.push(Choice::Remote { name: "my-server".into(), url: "https://ori.taylors.tech/api".into() });
    known.push(Choice::Remote { name: "my-pc".into(), url: MY_PC.into() });
    known
}

/// What the app remembers between launches: the last workspace, the ones typed into the picker, each workspace's last page,
/// and the window's panes and tabs.
pub struct Memory { prefs: Prefs }

impl Memory {
    pub fn open() -> Memory { Memory { prefs: Prefs::open("ori-desktop") } }
    pub fn none() -> Memory { Memory { prefs: Prefs::memory() } }
    pub fn at(path: impl Into<PathBuf>) -> Memory { Memory { prefs: Prefs::at(path) } }

    /// The window's panes and tabs as the last run left them (`app::Saved`, as JSON).
    pub fn layout(&self) -> Option<String> { self.prefs.get("layout") }

    pub fn set_layout(&mut self, layout: &str) { let _ = self.prefs.set("layout", layout); }

    pub fn sidebar_hidden(&self) -> bool { self.prefs.get("sidebar-hidden").unwrap_or(false) }

    pub fn set_sidebar_hidden(&mut self, hidden: bool) { let _ = self.prefs.set("sidebar-hidden", &hidden); }

    pub fn last(&self) -> Option<Choice> { self.prefs.get("workspace") }

    pub fn typed(&self) -> Vec<Choice> { self.prefs.get("typed").unwrap_or_default() }

    pub fn choose(&mut self, choice: &Choice) {
        let _ = self.prefs.set("workspace", choice);
        if !known().contains(choice) {
            let mut typed = self.typed();
            typed.retain(|other| other != choice);
            typed.insert(0, choice.clone());
            typed.truncate(8);
            let _ = self.prefs.set("typed", &typed);
        }
    }

    pub fn page(&self, choice: &Choice) -> Option<String> {
        self.prefs.get::<std::collections::BTreeMap<String, String>>("pages")?.get(&choice.place()).cloned()
    }

    pub fn set_page(&mut self, choice: &Choice, path: &str) {
        let mut pages: std::collections::BTreeMap<String, String> = self.prefs.get("pages").unwrap_or_default();
        if pages.get(&choice.place()).map(String::as_str) == Some(path) { return; }
        pages.insert(choice.place(), path.to_owned());
        let _ = self.prefs.set("pages", &pages);
    }
}
