//! What the headless checks share: a scratch Ori service on a port of their own, and the real window driven through it.
#![allow(dead_code)]

use ori_desktop::app::{State, spec};
use rune::{App, Env, Key, KeyEvent, Mods, Runtime};
use std::io::{BufRead, BufReader};
use std::process::{Child, Command, Stdio};
use std::time::Instant;

pub const PAGE: &str = "drawer/rune-spike";

/// The check's own port, or a free one when another server (another agent's look server, say) holds it.
fn free_port(port: u16) -> u16 {
    if std::net::TcpListener::bind(("127.0.0.1", port)).is_ok() { return port; }
    std::net::TcpListener::bind(("127.0.0.1", 0)).and_then(|listener| listener.local_addr()).map_or(port, |address| address.port())
}
pub const NONE: Mods = Mods { shift: false, cmd: false, alt: false, ctrl: false, logo: false };
pub const SHIFT: Mods = Mods { shift: true, ..NONE };
pub const ALT: Mods = Mods { alt: true, ..NONE };
pub const CMD: Mods = Mods { cmd: true, logo: true, ..NONE };

struct Server(Child);
impl Drop for Server {
    fn drop(&mut self) { let _ = self.0.kill(); }
}

pub struct Run { pub rt: Runtime<State>, pub port: u16, pub failures: Vec<String>, pub times: Vec<(String, f64)>, _server: Server }

impl Run {
    /// Serves a fresh scratch workspace on `port` (`scratch-server.ts`) and opens the window on its page `PAGE`, through that
    /// server, or with `local` through the Rust engine in process over the same folder.
    pub fn start(port: u16) -> Run { Run::start_with(port, false) }

    pub fn start_with(port: u16, local: bool) -> Run { Run::launch(port, local, 0) }

    /// `start`, over a server that waits `delay_ms` before each answer.
    pub fn start_slow(port: u16, delay_ms: u64) -> Run { Run::launch(port, false, delay_ms) }

    fn launch(port: u16, local: bool, delay_ms: u64) -> Run {
        let port = free_port(port);
        let mut child = Command::new("bun").args(["src/desktop/scratch-server.ts", &port.to_string()]).current_dir("../..").env("ORI_SCRATCH_DELAY_MS", delay_ms.to_string())
            .stdout(Stdio::piped()).stderr(Stdio::inherit()).spawn().expect("bun");
        let mut lines = BufReader::new(child.stdout.take().unwrap()).lines();
        let ready = lines.by_ref().map_while(Result::ok).any(|line| line.starts_with("READY"));
        assert!(ready, "scratch server (bun src/desktop/scratch-server.ts {port}) exited before printing READY; run it by hand in tools/ori to see why");
        unsafe {
            let workspace = if local { format!("/tmp/ori-rune-spike-{port}/my") } else { format!("http://127.0.0.1:{port}/api") };
            std::env::set_var("ORI_DESKTOP_WORKSPACE", workspace);
            std::env::set_var("ORI_DESKTOP_PAGE", PAGE);
        }
        let rt = App::new(spec()).headless_runtime((760.0, 520.0), Env::new(false, 1.0));
        let mut run = Run { rt, port, failures: Vec::new(), times: Vec::new(), _server: Server(child) };
        run.settle();
        run
    }

    /// The scratch server's process id, which a check stops and continues to cut the workspace off.
    pub fn server_pid(&self) -> u32 { self._server.0.id() }

    /// A file of the scratch workspace, relative to `PAGE`.
    pub fn file(&self, name: &str) -> Option<String> {
        std::fs::read_to_string(format!("/tmp/ori-rune-spike-{}/my/{PAGE}/{name}", self.port)).ok().map(|text| text.trim_end().to_owned())
    }

    pub fn texts(&self) -> Vec<String> { self.rt.state.tab().lines.iter().map(|line| line.edit.text.clone()).collect() }
    pub fn index(&self, text: &str) -> usize { self.rt.state.tab().lines.iter().position(|line| line.edit.text == text).unwrap_or_else(|| panic!("no row {text:?} in {:?}", self.texts())) }
    pub fn uid(&self, text: &str) -> u64 { self.rt.state.tab().lines[self.index(text)].uid }
    pub fn focused(&self) -> Option<(String, usize)> { self.rt.state.tab().focused().map(|i| (self.rt.state.tab().lines[i].edit.text.clone(), self.rt.state.tab().lines[i].edit.focus)) }

    /// Frames until every queued call and search has answered and been applied.
    pub fn settle(&mut self) {
        let start = Instant::now();
        loop {
            for _ in 0..3 { self.rt.frame(1.0 / 60.0); }
            let busy = self.rt.state.in_flight() > 0 || self.rt.state.searching();
            if !busy || start.elapsed().as_secs_f64() > 5.0 { break; }
            std::thread::sleep(std::time::Duration::from_millis(2));
        }
        for _ in 0..2 { self.rt.frame(1.0 / 60.0); }
    }

    /// Clicks the element with `key`.
    pub fn tap(&mut self, key: &str) {
        let (x, y) = self.rt.find(key).unwrap_or_else(|| panic!("no element {key}"));
        self.rt.pointer_down(x, y);
        self.rt.pointer_up(x, y);
        self.settle();
    }

    /// Drags the element with `key` to `x`, `y` in the window, in steps, letting the worker answer the press first.
    pub fn drag(&mut self, key: &str, x: f32, y: f32) {
        let (from_x, from_y) = self.rt.find(key).unwrap_or_else(|| panic!("no element {key}"));
        self.rt.pointer_move(from_x, from_y);
        self.rt.frame(1.0 / 60.0);
        self.rt.pointer_down(from_x, from_y);
        self.settle();
        for step in 1..=8 {
            let t = step as f32 / 8.0;
            self.rt.pointer_move(from_x + (x - from_x) * t, from_y + (y - from_y) * t);
            self.rt.frame(1.0 / 60.0);
        }
        self.rt.pointer_up(x, y);
        self.settle();
    }

    /// The window rect of the element with `key`.
    pub fn rect(&self, key: &str) -> [f32; 4] {
        self.rt.elements().into_iter().find(|element| element.key.as_deref() == Some(key)).map(|element| element.rect).unwrap_or_else(|| panic!("no element {key}"))
    }

    /// Clicks a row's text, then puts the caret at `caret`.
    pub fn click(&mut self, text: &str, caret: usize) {
        let field = self.rt.state.tab().lines[self.index(text)].field();
        self.tap(&field);
        let i = self.index(text);
        self.rt.update(|s, _| s.tab_mut().lines[i].edit.set_caret(caret));
        self.settle();
    }

    /// Presses a key and times it to the committed frame, which never waits on the service; then lets the calls land.
    pub fn press(&mut self, label: &str, key: Key, mods: Mods) {
        let start = Instant::now();
        self.rt.key(KeyEvent { key, mods });
        self.rt.frame(0.0);
        let ms = start.elapsed().as_secs_f64() * 1000.0;
        self.times.push((label.to_owned(), ms));
        self.settle();
    }

    /// Presses Option+`base` as a Mac delivers it: the key types a symbol (`∆`), and the keyboard reports the physical key and its unmodified letter.
    pub fn option(&mut self, symbol: &str, shift: bool, physical: rune::PhysicalKeyCode, base: char) {
        self.rt.key_with(KeyEvent { key: Key::Text(symbol.into()), mods: Mods { alt: true, shift, ..NONE } }, physical, Some(base));
        self.rt.frame(0.0);
        self.settle();
    }

    pub fn typed(&mut self, text: &str) { self.press(&format!("type {text:?}"), Key::Text(text.into()), Mods::default()); }

    pub fn check(&mut self, step: &str, ok: bool, detail: String) {
        println!("{} {step}: {detail}", if ok { "ok  " } else { "FAIL" });
        if !ok { self.failures.push(format!("{step}: {detail}")); }
    }

    pub fn finish(self) {
        assert!(self.failures.is_empty(), "{} failures:\n{}", self.failures.len(), self.failures.join("\n"));
    }
}
