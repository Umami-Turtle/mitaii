//! Windows that show other people's sites, with the extension's site scripts in them (PLAT-06).
//!
//! A site must never reach the native side or mitaii's pages, so these windows are not Tauri's: each is
//! a plain WebKitGTK view with a web context of its own (its own cookies and storage, no `mitaii://`,
//! none of Tauri's scripts, no `ipc`). There is one way in, a message handler that exists only in the
//! script world the extension's scripts run in. WebKit keeps that world apart from the page's, and
//! what comes through it is carried to the background page, which treats it as a browser treats a
//! content script's messages (web/browser/sites.ts). Nothing else is done with it here.
//!
//! WebKitGTK only. WebView2 (Windows) has no script worlds; there, links open in the browser.

use std::cell::{Cell, RefCell};
use std::collections::{BTreeMap, HashMap};
use std::path::PathBuf;
use std::rc::Rc;
use std::sync::Mutex;
use std::sync::atomic::Ordering;
use std::sync::mpsc;

use gtk::prelude::*;
use javascriptcore::ValueExt;
use serde::Deserialize;
use tauri::{AppHandle, Manager};
use webkit2gtk::glib::translate::ToGlibPtr;
use webkit2gtk::{
    CookieManagerExt, DownloadExt, LoadEvent, NavigationPolicyDecision, NavigationPolicyDecisionExt, PermissionRequestExt, PolicyDecisionExt, PolicyDecisionType, SettingsExt,
    URIRequestExt, UserContentInjectedFrames as Frames, UserContentManager, UserContentManagerExt, UserScript, UserScriptInjectionTime as Time, WebContext, WebContextExt, WebView, WebViewExt, WebViewExtManual,
    WebsiteDataManager, ffi, glib,
};

use crate::address::{is_web, site_address};
use crate::windows::{Row, Wanted, Windows, closed};

/// The script world of mitaii's scripts, and their handler's name in it.
const WORLD: &str = "mitaii";
const HANDLER: &str = "mitaii";
const YOUTUBE: [&str; 2] = ["https://*.youtube.com/*", "http://*.youtube.com/*"];
const WEB: [&str; 2] = ["https://*/*", "http://*/*"];
/// News kept for a frame that does not ask for it; then the oldest go.
const MOST_NEWS: usize = 500;

/// The words of the bar above the page, in the interface language.
#[derive(Clone, Default, Deserialize)]
pub struct Texts {
    pub back: String,
    pub reload: String,
    pub address: String,
    pub subtitles: String,
    pub browser: String,
}

/// What other threads may know about these windows.
#[derive(Default)]
pub struct Sites {
    rows: Mutex<BTreeMap<u32, Row>>,
    pub texts: Mutex<Texts>,
}

impl Sites {
    pub fn rows(&self) -> Vec<Row> {
        self.rows.lock().unwrap().values().cloned().collect()
    }
    pub fn has(&self, id: u32) -> bool {
        self.rows.lock().unwrap().contains_key(&id)
    }
    pub fn any(&self) -> bool {
        !self.rows.lock().unwrap().is_empty()
    }
    fn change(&self, id: u32, how: impl FnOnce(&mut Row)) {
        if let Some(row) = self.rows.lock().unwrap().get_mut(&id) {
            how(row);
        }
    }
}

/// An answer WebKit waits for. Dropped unanswered, the script's promise rejects.
struct Reply {
    reply: *mut ffi::WebKitScriptMessageReply,
    context: javascriptcore::Context,
}

impl Reply {
    fn send(self, text: &str) {
        let value = javascriptcore::Value::new_string(&self.context, Some(text));
        // SAFETY: `reply` is a reference of our own (see `receive`), and both live through the call.
        unsafe { ffi::webkit_script_message_reply_return_value(self.reply, value.to_glib_none().0) }
    }
}

impl Drop for Reply {
    fn drop(&mut self) {
        // SAFETY: gives back the reference `receive` took.
        unsafe { ffi::webkit_script_message_reply_unref(self.reply) }
    }
}

#[derive(Default)]
struct Frame {
    asks: Option<Reply>,
    news: Vec<String>,
}

impl Frame {
    fn bring(&mut self) {
        if self.news.is_empty() {
            return;
        }
        if let Some(reply) = self.asks.take() {
            reply.send(&format!("[{}]", std::mem::take(&mut self.news).join(",")));
        }
    }
}

struct Site {
    window: gtk::Window,
    view: WebView,
    frames: HashMap<u32, Frame>,
}

thread_local! {
    // GTK's own things stay on its thread.
    static OPEN: RefCell<BTreeMap<u32, Site>> = const { RefCell::new(BTreeMap::new()) };
    static ASKED: RefCell<HashMap<u64, (u32, Reply)>> = RefCell::new(HashMap::new());
    static TICKET: Cell<u64> = const { Cell::new(0) };
    static CONTEXT: RefCell<Option<WebContext>> = const { RefCell::new(None) };
}

#[derive(Deserialize)]
struct Said {
    op: String,
    frame: u32,
    url: String,
    #[serde(default)]
    first: bool,
    #[serde(default)]
    call: serde_json::Value,
}

/// Runs something on GTK's thread and waits for what it says.
fn on_main<T: Send + 'static>(app: &AppHandle, job: impl FnOnce(&AppHandle) -> T + Send + 'static) -> Result<T, String> {
    let (send, wait) = mpsc::channel();
    let handle = app.clone();
    app.run_on_main_thread(move || drop(send.send(job(&handle)))).map_err(|e| e.to_string())?;
    wait.recv().map_err(|e| e.to_string())
}

/// One web context for all these windows: signed in on a site in one, signed in in the next.
fn context(app: &AppHandle) -> WebContext {
    CONTEXT.with_borrow_mut(|c| {
        c.get_or_insert_with(|| {
            let folder = |base: Result<PathBuf, tauri::Error>| base.unwrap_or_else(|_| std::env::temp_dir()).join("sites").to_string_lossy().into_owned();
            let (data, cache) = (folder(app.path().app_data_dir()), folder(app.path().app_cache_dir()));
            let manager = WebsiteDataManager::builder().base_data_directory(data.clone()).base_cache_directory(cache).build();
            let context = WebContext::with_website_data_manager(&manager);
            let _ = std::fs::create_dir_all(&data);
            if let Some(cookies) = context.cookie_manager() {
                cookies.set_persistent_storage(&format!("{data}/cookies.sqlite"), webkit2gtk::CookiePersistentStorage::Sqlite);
            }
            // Watching needs no files from a site.
            context.connect_download_started(|_, download| download.cancel());
            context
        })
        .clone()
    })
}

fn scripts(app: &AppHandle, manager: &UserContentManager) {
    let folder = &app.state::<crate::AppFolder>().0;
    let add = |file: &str, frames: Frames, time: Time, own_world: bool, allow: &[&str], block: &[&str]| match std::fs::read_to_string(folder.join(file)) {
        Ok(text) if own_world => manager.add_script(&UserScript::for_world(&text, frames, time, WORLD, allow, block)),
        Ok(text) => manager.add_script(&UserScript::new(&text, frames, time, allow, block)),
        Err(error) => eprintln!("mitaii: {file}: {error}"),
    };
    add("desktop/site.js", Frames::AllFrames, Time::Start, true, &WEB, &[]);
    // As the extension's manifest and lib/sites.ts register them.
    add("content-scripts/youtube-main.js", Frames::TopFrame, Time::Start, false, &YOUTUBE, &[]);
    add("content-scripts/youtube.js", Frames::TopFrame, Time::End, true, &YOUTUBE, &[]);
    add("content-scripts/generic-main.js", Frames::AllFrames, Time::Start, false, &WEB, &YOUTUBE);
    add("content-scripts/generic.js", Frames::AllFrames, Time::End, true, &WEB, &YOUTUBE);
    add("content-scripts/lookup.js", Frames::AllFrames, Time::End, true, &WEB, &YOUTUBE);
}

/// A script of ours, in window `id`, says something and waits for an answer.
fn receive(app: &AppHandle, id: u32, text: &str, reply: Reply) {
    let Ok(said) = serde_json::from_str::<Said>(text) else { return };
    if said.op == "next" {
        return OPEN.with_borrow_mut(|open| {
            let Some(site) = open.get_mut(&id) else { return };
            if said.first && said.frame == 0 {
                // A new page: the frames of the one before are gone.
                site.frames.clear();
            }
            let frame = site.frames.entry(said.frame).or_default();
            frame.asks = Some(reply);
            frame.bring();
        });
    }
    let Some(row) = app.state::<Sites>().rows.lock().unwrap().get(&id).cloned() else { return };
    let ticket = TICKET.replace(TICKET.get() + 1);
    ASKED.with_borrow_mut(|asked| asked.insert(ticket, (id, reply)));
    let arrival = serde_json::json!({ "ticket": ticket, "tab": id, "frame": said.frame, "tabUrl": row.url, "title": row.title, "url": said.url, "call": said.call });
    if let Some(background) = app.get_webview_window(crate::windows::BACKGROUND) {
        // JSON is JavaScript as it stands; the call itself is never read as code.
        let _ = background.eval(format!("globalThis.mitaiiDesktop?.site?.({arrival})"));
    }
}

fn listen(app: &AppHandle, id: u32, manager: &UserContentManager) {
    let app = app.clone();
    manager.connect_local(&format!("script-message-with-reply-received::{HANDLER}"), false, move |values| {
        let value = values[1].get::<javascriptcore::Value>().ok()?;
        // SAFETY: the signal's third argument is a boxed WebKitScriptMessageReply; the reference taken
        // here is given back when `Reply` is dropped.
        let reply = unsafe {
            let raw = glib::gobject_ffi::g_value_get_boxed(values[2].to_glib_none().0) as *mut ffi::WebKitScriptMessageReply;
            if raw.is_null() {
                return Some(false.to_value());
            }
            ffi::webkit_script_message_reply_ref(raw);
            Reply { reply: raw, context: value.context()? }
        };
        receive(&app, id, value.to_str().as_str(), reply);
        Some(true.to_value())
    });
    // SAFETY: plain strings, copied by WebKit.
    let done = unsafe { ffi::webkit_user_content_manager_register_script_message_handler_with_reply(manager.to_glib_none().0, HANDLER.to_glib_none().0, WORLD.to_glib_none().0) };
    if done == 0 {
        eprintln!("mitaii: the site scripts' way in could not be set up");
    }
}

fn button(icon: &str, text: &str) -> gtk::Button {
    let button = gtk::Button::from_icon_name(Some(icon), gtk::IconSize::Button);
    button.set_tooltip_text(Some(text));
    button.set_relief(gtk::ReliefStyle::None);
    if let Some(a) = button.accessible() {
        a.set_name(text);
    }
    button
}

fn show(app: &AppHandle, url: &str) -> u32 {
    let sites = app.state::<Sites>();
    let id = app.state::<Windows>().next.fetch_add(1, Ordering::Relaxed);
    let words = sites.texts.lock().unwrap().clone();
    let (width, height) = app.state::<Windows>().place();

    let manager = UserContentManager::new();
    scripts(app, &manager);
    listen(app, id, &manager);
    let view = WebView::new_with_context_and_user_content_manager(&context(app), &manager);
    if let Some(settings) = WebViewExt::settings(&view) {
        settings.set_enable_page_cache(false);
        settings.set_enable_developer_extras(false);
        settings.set_media_playback_requires_user_gesture(false);
    }

    let window = gtk::Window::new(gtk::WindowType::Toplevel);
    window.set_title("mitaii");
    window.set_default_size(width, height);
    let bar = gtk::Box::new(gtk::Orientation::Horizontal, 4);
    bar.set_border_width(4);
    let back = button("go-previous-symbolic", &words.back);
    let reload = button("view-refresh-symbolic", &words.reload);
    let address = gtk::Entry::new();
    address.set_placeholder_text(Some(&words.address));
    if let Some(a) = address.accessible() {
        a.set_name(&words.address);
    }
    let subtitles = gtk::Button::with_label(&words.subtitles);
    let outside = gtk::Button::with_label(&words.browser);
    bar.pack_start(&back, false, false, 0);
    bar.pack_start(&reload, false, false, 0);
    bar.pack_start(&address, true, true, 0);
    bar.pack_start(&subtitles, false, false, 0);
    bar.pack_start(&outside, false, false, 0);
    let all = gtk::Box::new(gtk::Orientation::Vertical, 0);
    all.pack_start(&bar, false, false, 0);
    all.pack_start(&view, true, true, 0);
    window.add(&all);

    let go = |view: &WebView, what: fn(&WebView)| {
        let view = view.clone();
        move |_: &gtk::Button| what(&view)
    };
    back.connect_clicked(go(&view, |v| v.go_back()));
    reload.connect_clicked(go(&view, |v| v.reload()));
    address.connect_activate({
        let view = view.clone();
        move |entry| {
            if let Some(url) = site_address(&entry.text()) {
                view.load_uri(url.as_str());
                view.grab_focus();
            }
        }
    });
    subtitles.connect_clicked({
        let app = app.clone();
        move |_| {
            let app = app.clone();
            // The page the toolbar popup opens for a tab; the same one again when it is open.
            tauri::async_runtime::spawn(async move { crate::windows::open(&app, &format!("subtitles.html?tab={id}"), Wanted { width: Some(460.0), height: Some(720.0), full: false }) });
        }
    });
    outside.connect_clicked({
        let (app, view) = (app.clone(), view.clone());
        move |_| {
            if let Some(url) = view.uri() {
                crate::windows::open_browser(&app, &url);
            }
        }
    });

    view.connect_uri_notify({
        let (app, address) = (app.clone(), address.clone());
        move |view| {
            let url = view.uri().map(String::from).unwrap_or_default();
            if !address.has_focus() {
                address.set_text(&url);
            }
            app.state::<Sites>().change(id, |row| row.url = url);
        }
    });
    view.connect_title_notify({
        let (app, window) = (app.clone(), window.clone());
        move |view| {
            let title = view.title().map(String::from).unwrap_or_default();
            window.set_title(if title.is_empty() { "mitaii" } else { &title });
            app.state::<Sites>().change(id, |row| row.title = title);
        }
    });
    view.connect_load_changed({
        let back = back.clone();
        move |view, event| {
            if event == LoadEvent::Committed {
                back.set_sensitive(view.can_go_back());
            }
        }
    });
    back.set_sensitive(false);
    // Web addresses only: not the computer's files, and not mitaii's own pages.
    view.connect_decide_policy(|_, decision, kind| {
        if kind != PolicyDecisionType::NavigationAction {
            return false;
        }
        let url = decision.downcast_ref::<NavigationPolicyDecision>().and_then(|d| d.navigation_action()).and_then(|a| a.request()).and_then(|r| r.uri());
        let fine = url.is_some_and(|u| is_web(&u) || ["about:", "blob:", "data:"].iter().any(|s| u.starts_with(s)));
        if !fine {
            decision.ignore();
        }
        !fine
    });
    // A link to a new window gets one, from a click only.
    view.connect_create({
        let app = app.clone();
        move |_, action| {
            let url = action.request().and_then(|r| r.uri()).filter(|u| action.is_user_gesture() && is_web(u));
            if let Some(url) = url {
                let app = app.clone();
                glib::idle_add_local_once(move || {
                    show(&app, &url);
                });
            }
            None
        }
    });
    view.connect_permission_request(|_, request| {
        request.deny();
        true
    });
    view.connect_enter_fullscreen({
        let bar = bar.clone();
        move |_| {
            bar.hide();
            false
        }
    });
    view.connect_leave_fullscreen(move |_| {
        bar.show();
        false
    });
    let crashes = Rc::new(Cell::new(0));
    view.connect_web_process_terminated(move |view, reason| {
        eprintln!("mitaii: a site's page stopped ({reason:?})");
        crashes.set(crashes.get() + 1);
        if crashes.get() <= 2 {
            view.reload();
        }
    });
    window.connect_key_press_event({
        let (view, address) = (view.clone(), address.clone());
        move |window, event| {
            use gtk::gdk::ModifierType as M;
            let held = event.state() & (M::CONTROL_MASK | M::MOD1_MASK | M::SHIFT_MASK);
            let key = event.keyval().name();
            match (held, key.as_deref().unwrap_or("")) {
                (M::CONTROL_MASK, "w") => window.close(),
                (M::CONTROL_MASK, "l") => address.grab_focus(),
                (M::CONTROL_MASK, "r") => view.reload(),
                (h, "F5") if h.is_empty() => view.reload(),
                (M::MOD1_MASK, "Left") => view.go_back(),
                _ => return glib::Propagation::Proceed,
            }
            glib::Propagation::Stop
        }
    });
    window.connect_is_active_notify({
        let app = app.clone();
        move |window| app.state::<Sites>().change(id, |row| row.focused = window.is_active())
    });
    window.connect_destroy({
        let app = app.clone();
        move |_| {
            // Not while the list is in use by what closed it.
            let app = app.clone();
            glib::idle_add_local_once(move || {
                OPEN.with_borrow_mut(|open| open.remove(&id));
                ASKED.with_borrow_mut(|asked| asked.retain(|_, (tab, _)| *tab != id));
                app.state::<Sites>().rows.lock().unwrap().remove(&id);
                closed(&app, id);
            });
        }
    });

    sites.rows.lock().unwrap().insert(id, Row::site(id, url));
    OPEN.with_borrow_mut(|open| open.insert(id, Site { window: window.clone(), view: view.clone(), frames: HashMap::new() }));
    view.load_uri(url);
    window.show_all();
    view.grab_focus();
    id
}

/// Opens a window on a site. `url` is a web address.
pub fn open(app: &AppHandle, url: String) -> Result<u32, String> {
    if !is_web(&url) {
        return Err("not a web address".into());
    }
    on_main(app, move |app| show(app, &url))
}

fn with(app: &AppHandle, id: u32, what: impl FnOnce(&Site) + Send + 'static) -> Result<(), String> {
    on_main(app, move |_| {
        // Taken out of the list first: closing a window runs handlers that use it.
        let site = OPEN.with_borrow(|open| open.get(&id).map(|s| Site { window: s.window.clone(), view: s.view.clone(), frames: HashMap::new() }));
        site.map(|s| what(&s)).ok_or_else(|| format!("there is no window {id}"))
    })?
}

pub fn focus(app: &AppHandle, id: u32) -> Result<(), String> {
    with(app, id, |site| site.window.present())
}

pub fn close(app: &AppHandle, id: u32) -> Result<(), String> {
    with(app, id, |site| site.window.close())
}

pub fn navigate(app: &AppHandle, id: u32, url: String) -> Result<(), String> {
    if !is_web(&url) {
        return Err("not a web address".into());
    }
    with(app, id, move |site| site.view.load_uri(&url))
}

/// The background's answer to a script.
#[tauri::command]
pub async fn site_answer(app: AppHandle, ticket: u64, text: String) -> Result<(), String> {
    on_main(&app, move |_| {
        if let Some((_, reply)) = ASKED.with_borrow_mut(|asked| asked.remove(&ticket)) {
            reply.send(&text);
        }
    })
}

/// News for the scripts: in one window or all, one frame or all. Says how many frames get it.
#[tauri::command]
pub async fn site_tell(app: AppHandle, tab: Option<u32>, frame: Option<u32>, text: String) -> Result<u32, String> {
    on_main(&app, move |_| {
        OPEN.with_borrow_mut(|open| {
            let mut reached = 0;
            for (_, site) in open.iter_mut().filter(|(id, _)| tab.is_none_or(|t| t == **id)) {
                for (_, f) in site.frames.iter_mut().filter(|(n, _)| frame.is_none_or(|f| f == **n)) {
                    reached += 1;
                    if f.news.len() >= MOST_NEWS {
                        f.news.remove(0);
                    }
                    f.news.push(text.clone());
                    f.bring();
                }
            }
            reached
        })
    })
}

/// For the tests: runs something in a site's page (`world` empty) or in mitaii's script world.
#[cfg(feature = "driver")]
pub fn evaluate(app: &AppHandle, id: u32, world: String, js: String) -> Result<String, String> {
    let (send, wait) = mpsc::channel();
    with(app, id, move |site| {
        let world = (!world.is_empty()).then_some(world);
        site.view.evaluate_javascript(&js, world.as_deref(), None, None::<&webkit2gtk::gio::Cancellable>, move |result| {
            drop(send.send(match result {
                Ok(value) => Ok(value.to_json(0).map(String::from).unwrap_or_else(|| "null".into())),
                Err(error) => Err(error.to_string()),
            }));
        });
    })?;
    wait.recv_timeout(std::time::Duration::from_secs(20)).map_err(|_| "the site did not answer")?
}

/// For the tests: where the view is on the display, and how large.
#[cfg(feature = "driver")]
pub fn place(app: &AppHandle, id: u32) -> Result<[i32; 4], String> {
    let (send, wait) = mpsc::channel();
    with(app, id, move |site| {
        let at = site.view.window().map(|w| w.origin()).map(|(_, x, y)| (x, y)).unwrap_or_default();
        let a = site.view.allocation();
        let _ = send.send([at.0, at.1, a.width(), a.height()]);
    })?;
    wait.recv().map_err(|e| e.to_string())
}
