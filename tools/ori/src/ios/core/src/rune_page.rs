//! A page drawn by a script in the workspace (`*.rune.js`), as a `UIView` for `RunePage.swift`.
//!
//! The script exports `render(view, page)`. What it asks of Ori (`require("ori")`, `ui.image`) goes to Swift through `send`, and the answers come back through `ori_rune_*`. When a new version fails, the last one that drew stays and Swift is told the error.
#![allow(clippy::missing_safety_doc)]

use rune::{col, el, AppSpec, Cx, El, Pixels, SurfaceFit, Tx, Waker};
use rune_psychoscript::{Completer, Data, HostNode, LogLevel, Script, ScriptOptions, Sources, Val};
use serde_json::{json, Value};
use std::cell::{Cell, RefCell};
use std::collections::HashMap;
use std::ffi::{c_char, c_void, CStr, CString};
use std::rc::Rc;
use std::sync::{Arc, LazyLock, Mutex};

/// Tells Swift something about `page`: `kind` with a JSON body, on the main thread. A `call` other than 0 is answered with `ori_rune_answer`.
type Send = extern "C" fn(page: u64, call: u64, kind: *const c_char, body: *const c_char);

enum Message {
    Load { entry: String, files: Vec<(String, String)> },
    Search(String),
    Answer { call: u64, value: Result<Value, String> },
    Image { path: String, width: u32, height: u32, rgba: Vec<u8> },
}

#[derive(Default)]
struct Inbox {
    messages: Mutex<Vec<Message>>,
    waker: Mutex<Option<Waker>>,
}

/// The open pages' inboxes, by page.
static OPEN: LazyLock<Mutex<HashMap<u64, Arc<Inbox>>>> = LazyLock::new(Mutex::default);

fn post(page: u64, message: Message) {
    let Some(inbox) = OPEN.lock().unwrap().get(&page).cloned() else { return };
    inbox.messages.lock().unwrap().push(message);
    let waker = inbox.waker.lock().unwrap().clone();
    if let Some(waker) = waker { waker(); }
}

struct Host {
    page: u64,
    send: Send,
    calls: RefCell<HashMap<u64, Completer>>,
    last_call: Cell<u64>,
    images: RefCell<HashMap<String, Pixels>>,
    error: RefCell<Option<String>>,
}

impl Host {
    fn tell(&self, call: u64, kind: &str, body: Value) {
        let (kind, body) = (CString::new(kind).unwrap_or_default(), CString::new(body.to_string()).unwrap_or_default());
        (self.send)(self.page, call, kind.as_ptr(), body.as_ptr());
    }

    fn fail(&self, error: Option<String>) {
        if *self.error.borrow() == error { return; }
        self.tell(0, "error", json!(error));
        *self.error.borrow_mut() = error;
    }

    /// The image at `path`, empty until Swift has read and decoded it at `width` pixels.
    fn image(&self, path: &str, width: f64) -> Pixels {
        let key = format!("{width}:{path}");
        if let Some(pixels) = self.images.borrow().get(&key) { return pixels.clone(); }
        let pixels = Pixels::new();
        self.images.borrow_mut().insert(key.clone(), pixels.clone());
        self.tell(0, "image", json!({ "key": key, "path": path, "width": width }));
        pixels
    }
}

struct State {
    host: Rc<Host>,
    inbox: Arc<Inbox>,
    waker: Option<Waker>,
    script: Option<Script>,
    /// The last sources that drew.
    good: RefCell<Option<Sources>>,
    query: Value,
    search: String,
}

fn options(host: &Rc<Host>) -> ScriptOptions {
    let (calls, drawn, logged) = (host.clone(), host.clone(), host.clone());
    ScriptOptions::new()
        .setup(move |vm| {
            let ori = vm.ctx().new_object(4);
            for name in ["list", "read"] {
                let host = calls.clone();
                let function = vm.async_function(name, move |ctx, args, done| {
                    let args: Vec<Option<String>> = args.into_iter().map(|arg| ctx.as_str(arg)).collect();
                    let call = host.last_call.get() + 1;
                    host.last_call.set(call);
                    host.calls.borrow_mut().insert(call, done);
                    host.tell(call, name, json!(args));
                    Ok(())
                })?;
                vm.ctx().obj_set_str(ori, name, function);
            }
            let host = calls.clone();
            let open = vm.ctx().new_local_fn("open", move |ctx, args| {
                let path = ctx.as_str(args.get(0));
                host.tell(0, "open", json!(path));
                Ok(Val::UNDEFINED)
            });
            vm.ctx().obj_set_str(ori, "open", open);
            vm.register_module("ori", ori);
            Ok(())
        })
        .node(HostNode::new("image", move |args| {
            let path = args.string("path").ok_or("ui.image needs a path, such as ui.image({ path: \"photos/cat.jpg\", w: 200, h: 150 })")?.to_owned();
            let points = args.number("w").unwrap_or(400.0);
            let pixels = drawn.image(&path, (args.number("pixels").unwrap_or(points * 3.0)).round());
            let fit = if args.string("fit") == Some("contain") { SurfaceFit::Fit } else { SurfaceFit::Fill };
            let mut image = el().w(points as f32).radius(args.number("radius").unwrap_or(0.0) as f32).pixels_fit(&pixels, fit);
            if let Some(height) = args.number("h") { image = image.h(height as f32); }
            if let Some(color) = args.color("fill") { image = image.fill(color); }
            if let Some(label) = args.string("label") { image = image.role("img").label(label.to_owned()); }
            Ok(args.on_press(image, "onPress"))
        }).props(|name| ["path", "w", "h", "pixels", "radius", "fit", "fill", "label", "onPress", "key"].contains(&name)))
        .on_log(move |level, line| if level == LogLevel::Error { logged.fail(Some(line.to_owned())) })
}

impl State {
    fn load(&mut self, sources: Sources) {
        self.host.fail(None);
        let loaded = match &self.script {
            Some(script) => script.reload(sources).map(|_| ()),
            None => {
                let script = Script::with_options("page", sources, options(&self.host));
                match script.error() {
                    Some(error) => Err(error),
                    None => {
                        if let Some(waker) = &self.waker { script.set_waker(waker.clone()); }
                        self.script = Some(script);
                        Ok(())
                    }
                }
            }
        };
        match loaded {
            Ok(()) => self.describe(),
            Err(error) => self.host.fail(Some(error.message)),
        }
    }

    /// Tells Swift what the script says its bar shows: `title`, and `search` as the search field's prompt.
    fn describe(&self) {
        let Some(script) = &self.script else { return };
        let Some(module) = script.module() else { return };
        let text = |name: &str| script.with_ctx(|ctx| module.get(ctx, name).and_then(|value| ctx.as_str(value))).flatten();
        self.host.tell(0, "bar", json!({ "title": text("title"), "search": text("search") }));
    }

    fn draw(&self, dark: bool, page: &Data) -> Option<El> {
        let script = self.script.as_ref()?;
        let render = || {
            let function = script.module().and_then(|module| script.with_ctx(|ctx| module.get_fn(ctx, "render")).flatten());
            let Some(function) = function else { return Err("The script exports no render function".to_owned()) };
            script.try_render_fn::<State>(dark, &function, std::slice::from_ref(page)).map_err(|error| error.message).and_then(|drawn| drawn.ok_or_else(|| "render returned nothing".to_owned()))
        };
        match render() {
            Ok(drawn) => {
                *self.good.borrow_mut() = Some(script.sources());
                Some(drawn)
            }
            Err(error) => {
                let good = self.good.borrow().clone();
                let drawn = good.and_then(|good| { script.reload(good).ok()?; self.describe(); render().ok() });
                self.host.fail(Some(error));
                drawn
            }
        }
    }
}

fn setup(state: &mut State, waker: Waker) {
    *state.inbox.waker.lock().unwrap() = Some(waker.clone());
    if let Some(script) = &state.script { script.set_waker(waker.clone()); }
    state.waker = Some(waker);
}

fn poll(state: &mut State, now: f64, tx: &mut Tx) -> bool {
    let messages = std::mem::take(&mut *state.inbox.messages.lock().unwrap());
    let mut changed = !messages.is_empty();
    for message in messages {
        match message {
            Message::Load { entry, files } => {
                let mut sources = Sources::new().entry(entry);
                for (name, text) in files { sources.insert(name, text); }
                state.load(sources);
            }
            Message::Search(text) => state.search = text,
            Message::Answer { call, value } => {
                let Some(done) = state.host.calls.borrow_mut().remove(&call) else { continue };
                match value {
                    Ok(value) => done.complete(Data::from_json(&value)),
                    Err(error) => done.reject(error),
                }
            }
            Message::Image { path, width, height, rgba } => {
                if let Some(pixels) = state.host.images.borrow().get(&path) { pixels.set(width, height, rgba); }
            }
        }
    }
    if let Some(script) = &state.script { changed |= script.poll(now, tx); }
    changed
}

fn view(state: &State, cx: &mut Cx<State>) -> El {
    let (width, height) = cx.window_size();
    let [top, _, bottom, _] = cx.safe_area();
    let page = Data::from_json(&json!({
        "width": width, "height": height, "top": top, "bottom": bottom.max(cx.keyboard_inset()), "query": state.query, "search": state.search,
    }));
    let dark = cx.system_dark();
    let root = col().w_full().h_full().fill(if dark { rune::Color::BLACK } else { rune::Color::WHITE });
    match state.draw(dark, &page) {
        Some(drawn) => root.child(drawn),
        None => root,
    }
}

unsafe fn text(text: *const c_char) -> String { CStr::from_ptr(text).to_string_lossy().into_owned() }

/// A new `UIView`, retained once, for the page `page`; `query` is the JSON object the script gets as `page.query`. Call it on the main thread, and `ori_rune_close` when the page goes.
#[no_mangle]
pub unsafe extern "C" fn ori_rune_view(page: u64, query: *const c_char, send: Send) -> *mut c_void {
    let inbox = OPEN.lock().unwrap().entry(page).or_default().clone();
    let host = Rc::new(Host { page, send, calls: RefCell::default(), last_call: Cell::new(0), images: RefCell::default(), error: RefCell::default() });
    let state = State { host, inbox, waker: None, script: None, good: RefCell::default(), query: serde_json::from_str(&text(query)).unwrap_or_default(), search: String::new() };
    let spec = AppSpec { setup: Some(setup), poll: Some(poll), families: ("system-ui", "ui-monospace"), ..AppSpec::without_init("Ori", (393.0, 852.0), view) };
    rune::ios::view_app(spec.with_state(state))
}

/// Runs a version of the script: `{"entry": "gifts.rune.js", "files": {"gifts.rune.js": "..."}}`.
#[no_mangle]
pub unsafe extern "C" fn ori_rune_load(page: u64, sources: *const c_char) {
    let sources: Value = serde_json::from_str(&text(sources)).unwrap_or_default();
    let files = sources["files"].as_object().into_iter().flatten().map(|(name, source)| (name.clone(), source.as_str().unwrap_or_default().to_owned())).collect();
    OPEN.lock().unwrap().entry(page).or_default();
    post(page, Message::Load { entry: sources["entry"].as_str().unwrap_or_default().to_owned(), files });
}

#[no_mangle]
pub unsafe extern "C" fn ori_rune_search(page: u64, words: *const c_char) { post(page, Message::Search(text(words))) }

/// Settles a call with a JSON value, or with an error's message.
#[no_mangle]
pub unsafe extern "C" fn ori_rune_answer(page: u64, call: u64, value: *const c_char, error: *const c_char) {
    let value = if error.is_null() { serde_json::from_str(&text(value)).map_err(|error| error.to_string()) } else { Err(text(error)) };
    post(page, Message::Answer { call, value });
}

/// The pixels of an image the page asked for, as RGBA rows from the top.
#[no_mangle]
pub unsafe extern "C" fn ori_rune_image(page: u64, key: *const c_char, width: u32, height: u32, rgba: *const u8) {
    let rgba = std::slice::from_raw_parts(rgba, width as usize * height as usize * 4).to_vec();
    post(page, Message::Image { path: text(key), width, height, rgba });
}

#[no_mangle]
pub extern "C" fn ori_rune_close(page: u64) { OPEN.lock().unwrap().remove(&page); }
