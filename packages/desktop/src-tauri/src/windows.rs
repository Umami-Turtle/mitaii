//! mitaii's windows. Each one is a "tab" to the extension, numbered from 1; the hidden background page
//! is number 0. Windows of our own pages are labelled `page-<number>`, which is what the capabilities
//! go by.

use std::collections::BTreeMap;
use std::path::{Path, PathBuf};
use std::sync::Mutex;
use std::sync::atomic::{AtomicU32, Ordering};

use serde::{Deserialize, Serialize};
use tauri::webview::{DownloadEvent, NewWindowResponse};
use tauri::{AppHandle, Manager, State, Url, WebviewUrl, WebviewWindow, WebviewWindowBuilder, WindowEvent};

use crate::guard::write_file;
use crate::pages::{BASE, is_own};

pub const BACKGROUND: &str = "background";
pub const START: &str = "start.html";

pub struct Windows {
    pub(crate) next: AtomicU32,
    /// This start of the app.
    run: String,
    shim: String,
    titles: Mutex<BTreeMap<u32, String>>,
    /// Windows without a menu bar.
    small: Mutex<Vec<u32>>,
    size_file: PathBuf,
}

#[derive(Clone, Serialize)]
pub struct Row {
    id: u32,
    pub url: String,
    pub title: String,
    pub focused: bool,
    /// It shows another site (sites.rs), not a page of ours.
    site: bool,
}

#[derive(Clone, Copy, Debug, Deserialize, Serialize, PartialEq)]
struct Size {
    width: f64,
    height: f64,
    maximized: bool,
}

impl Row {
    #[cfg(target_os = "linux")]
    pub fn site(id: u32, url: &str) -> Self {
        Self { id, url: url.into(), title: String::new(), focused: false, site: true }
    }
    pub fn id(&self) -> u32 {
        self.id
    }
}

const DEFAULT_SIZE: Size = Size { width: 1200.0, height: 820.0, maximized: false };

fn label(id: u32) -> String {
    format!("page-{id}")
}
fn id_of(label: &str) -> Option<u32> {
    label.strip_prefix("page-")?.parse().ok()
}

impl Windows {
    pub fn new(app_dir: &Path, data: &Path) -> std::io::Result<Self> {
        let started = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).unwrap_or_default();
        Ok(Self {
            next: AtomicU32::new(1),
            run: format!("{:x}-{:x}", started.as_nanos(), std::process::id()),
            shim: std::fs::read_to_string(app_dir.join("desktop/install.js"))?,
            titles: Mutex::default(),
            small: Mutex::default(),
            size_file: data.join("window.json"),
        })
    }

    /// What runs before anything else in a page of ours: who it is, then the stand-in for `browser.*`.
    fn script(&self, id: u32) -> String {
        let os = match std::env::consts::OS {
            "macos" => "mac",
            "windows" => "win",
            other => other,
        };
        let host = serde_json::json!({
            "base": BASE, "tab": id, "run": self.run, "os": os, "arch": std::env::consts::ARCH,
            "sites": sites_work(), "missingMedia": crate::media::missing(),
        });
        format!("window.__MITAII_HOST__ = {host};\n{}", self.shim)
    }

    /// Width and height for a new window.
    #[cfg(target_os = "linux")]
    pub fn place(&self) -> (i32, i32) {
        let size = self.size();
        (size.width as i32, size.height as i32)
    }

    fn size(&self) -> Size {
        std::fs::read(&self.size_file)
            .ok()
            .and_then(|b| serde_json::from_slice::<Size>(&b).ok())
            .filter(|s| (300.0..10_000.0).contains(&s.width) && (200.0..10_000.0).contains(&s.height))
            .unwrap_or(DEFAULT_SIZE)
    }
}

fn address(url: &str) -> Result<Url, String> {
    let full = if url.contains(':') { url.to_string() } else { format!("{BASE}/{}", url.trim_start_matches('/')) };
    if !is_own(&full) {
        return Err("not one of mitaii's pages".into());
    }
    full.parse().map_err(|e| format!("{e}"))
}

/// Whether other sites can be shown in windows of our own (sites.rs), with their videos playing.
pub fn sites_work() -> bool {
    cfg!(target_os = "linux") && crate::media::missing().is_none()
}

/// The hidden page that runs the extension's background script.
pub fn open_background(app: &AppHandle) -> tauri::Result<()> {
    let windows = app.state::<Windows>();
    let url = address("desktop/background.html").expect("our own page");
    let window = WebviewWindowBuilder::new(app, BACKGROUND, WebviewUrl::CustomProtocol(url))
        .initialization_script(windows.script(0))
        .on_navigation(|url| is_own(url.as_str()))
        .on_new_window(|_, _| NewWindowResponse::Deny)
        // The windows share one web context, and WebKitGTK asks only the first window's handler.
        .on_download(|webview, event| save_download(&webview, event))
        .visible(false)
        .skip_taskbar(true)
        .build()?;
    #[cfg(target_os = "linux")]
    crate::linux::prepare(&window, true);
    #[cfg(not(target_os = "linux"))]
    let _ = window;
    Ok(())
}

#[derive(Default, Clone, Copy)]
pub struct Wanted {
    pub width: Option<f64>,
    pub height: Option<f64>,
    /// Over the whole screen, without a frame.
    pub full: bool,
}

/// Opens one of our pages in a window of its own.
pub fn open(app: &AppHandle, url: &str, wanted: Wanted) -> Result<u32, String> {
    let url = address(url)?;
    let windows = app.state::<Windows>();
    let id = windows.next.fetch_add(1, Ordering::Relaxed);
    let size = windows.size();
    let small = wanted.full || wanted.width.is_some() || wanted.height.is_some();
    let window = WebviewWindowBuilder::new(app, label(id), WebviewUrl::CustomProtocol(url))
        .title("mitaii")
        .inner_size(wanted.width.unwrap_or(size.width), wanted.height.unwrap_or(size.height))
        .min_inner_size(360.0, 320.0)
        .maximized(size.maximized && !small)
        .fullscreen(wanted.full)
        .decorations(!wanted.full)
        // The page takes dropped files itself, as in a browser.
        .disable_drag_drop_handler()
        .initialization_script(windows.script(id))
        .on_navigation({
            let app = app.clone();
            move |url| {
                let inside = is_own(url.as_str()) || matches!(url.scheme(), "about" | "blob");
                if !inside {
                    open_outside(&app, url.as_str());
                }
                inside
            }
        })
        .on_new_window({
            let app = app.clone();
            move |url, _| {
                if is_own(url.as_str()) {
                    // Not from inside the web view's own callback.
                    let (app, url) = (app.clone(), url.to_string());
                    tauri::async_runtime::spawn(async move { open(&app, &url, Wanted::default()) });
                } else {
                    open_outside(&app, url.as_str());
                }
                NewWindowResponse::Deny
            }
        })
        .on_download(|webview, event| save_download(&webview, event))
        .on_document_title_changed(|window, title| {
            let _ = window.set_title(if title.is_empty() { "mitaii" } else { &title });
            if let Some(id) = id_of(window.label()) {
                window.state::<Windows>().titles.lock().unwrap().insert(id, title);
            }
        })
        .build()
        .map_err(|e| e.to_string())?;
    #[cfg(target_os = "linux")]
    crate::linux::prepare(&window, false);
    // Asked for as well as "full screen", which a plain X session without a window manager does not know.
    if wanted.full
        && let Some(screen) = app.cursor_position().ok().and_then(|at| app.monitor_from_point(at.x, at.y).ok().flatten())
    {
        let _ = window.set_position(*screen.position());
        let _ = window.set_size(*screen.size());
    }
    if small {
        // The keys of the menu go on working.
        windows.small.lock().unwrap().push(id);
        let _ = window.hide_menu();
    }
    window.on_window_event({
        let window = window.clone();
        move |event| match event {
            WindowEvent::CloseRequested { .. } if !small => remember_size(&window),
            WindowEvent::Destroyed => closed(window.app_handle(), id),
            _ => {}
        }
    });
    Ok(id)
}

fn remember_size(window: &WebviewWindow) {
    let state = window.state::<Windows>();
    let maximized = window.is_maximized().unwrap_or(false);
    let (Ok(size), Ok(scale)) = (window.inner_size(), window.scale_factor()) else { return };
    let now = size.to_logical::<f64>(scale);
    // A maximized window keeps the size it will go back to.
    let size = if maximized { Size { maximized, ..state.size() } } else { Size { width: now.width, height: now.height, maximized } };
    if let Ok(bytes) = serde_json::to_vec(&size) {
        let _ = write_file(&state.size_file, &bytes);
    }
}

pub(crate) fn closed(app: &AppHandle, id: u32) {
    app.state::<Windows>().titles.lock().unwrap().remove(&id);
    app.state::<Windows>().small.lock().unwrap().retain(|small| *small != id);
    if let Some(background) = app.get_webview_window(BACKGROUND) {
        let _ = background.eval(format!("globalThis.mitaiiDesktop?.closed({id})"));
    }
    #[cfg(target_os = "linux")]
    {
        crate::anywhere::closed(app, id);
        if app.state::<crate::anywhere::Anywhere>().stays() {
            return;
        }
    }
    // The last window closes the app: the background page alone is nothing to come back to.
    #[cfg(target_os = "linux")]
    if app.state::<crate::sites::Sites>().any() {
        return;
    }
    if !app.webview_windows().keys().any(|l| l != BACKGROUND && *l != label(id)) {
        app.exit(0);
    }
}

/// Saves into the learner's own Downloads folder, beside what is there. False cancels it.
fn save_download(webview: &tauri::Webview, event: DownloadEvent<'_>) -> bool {
    if let DownloadEvent::Requested { destination, .. } = event {
        let Ok(folder) = webview.path().download_dir().or_else(|_| webview.path().home_dir()) else { return false };
        *destination = free_name(&folder, destination.file_name().and_then(|n| n.to_str()).unwrap_or("mitaii"));
    }
    true
}

/// `name`, or `name (2)` when there is such a file already.
pub fn free_name(folder: &Path, name: &str) -> PathBuf {
    let name = name.replace(['/', '\\', '\0'], "_");
    let first = folder.join(&name);
    if !first.exists() {
        return first;
    }
    let (stem, end) = match name.rsplit_once('.') {
        Some((stem, end)) if !stem.is_empty() => (stem, format!(".{end}")),
        _ => (name.as_str(), String::new()),
    };
    (2..).map(|n| folder.join(format!("{stem} ({n}){end}"))).find(|p| !p.exists()).expect("a free name")
}

/// Opens an address that is not ours: a video in a window of the app's own where that works, anything
/// else in the learner's browser.
pub fn open_outside(app: &AppHandle, url: &str) {
    #[cfg(target_os = "linux")]
    if sites_work() && crate::address::is_video_link(url) {
        let (app, url) = (app.clone(), url.to_string());
        // Not from inside a web view's own callback.
        tauri::async_runtime::spawn_blocking(move || crate::sites::open(&app, url));
        return;
    }
    open_browser(app, url);
}

/// Hands an address to the learner's browser or mail program. Nothing else is opened.
pub fn open_browser(app: &AppHandle, url: &str) {
    if !["https://", "http://", "mailto:"].iter().any(|s| url.starts_with(s)) {
        return;
    }
    #[cfg(feature = "driver")]
    if crate::driver::caught_outside(url) {
        return;
    }
    let (_app, url) = (app.clone(), url.to_string());
    // On a thread of its own: starting a program may take a moment.
    std::thread::spawn(move || {
        if let Err(error) = open::that_detached(&url) {
            eprintln!("mitaii: could not open the browser: {error}");
        }
    });
}

/// A new menu shows in every window; the small ones go without.
pub fn hide_small_menus(app: &AppHandle) {
    for id in app.state::<Windows>().small.lock().unwrap().iter() {
        if let Ok(window) = window(app, *id) {
            let _ = window.hide_menu();
        }
    }
}

/// Runs a line of ours in one of our windows.
#[cfg(target_os = "linux")]
pub fn eval(app: &AppHandle, id: u32, js: &str) {
    if let Ok(window) = window(app, id) {
        let _ = window.eval(js);
    }
}

/// Puts a small window beside the pointer, above the others. Wayland leaves places to the desktop.
#[cfg(target_os = "linux")]
pub fn to_pointer(app: &AppHandle, id: u32, asked: (f64, f64)) {
    let Ok(window) = window(app, id) else { return };
    let _ = window.set_always_on_top(true);
    if crate::selection::on_wayland() {
        return;
    }
    let (Ok(at), Ok(size)) = (app.cursor_position(), window.outer_size()) else { return };
    let Ok(Some(screen)) = app.monitor_from_point(at.x, at.y) else { return };
    let (left, top) = (f64::from(screen.position().x), f64::from(screen.position().y));
    let (right, bottom) = (left + f64::from(screen.size().width), top + f64::from(screen.size().height));
    // Before it is on the screen the window may not know its size yet.
    let scale = window.scale_factor().unwrap_or(1.0);
    let (width, height) = (f64::from(size.width).max(asked.0 * scale), f64::from(size.height).max(asked.1 * scale));
    let x = (at.x + 12.0).min(right - width).max(left);
    // Under the pointer, or above it where there is no room.
    let y = if at.y + 18.0 + height <= bottom { at.y + 18.0 } else { (at.y - 18.0 - height).max(top) };
    let _ = window.set_position(tauri::PhysicalPosition::new(x, y));
}

fn window(app: &AppHandle, id: u32) -> Result<WebviewWindow, String> {
    app.get_webview_window(&label(id)).ok_or_else(|| format!("there is no window {id}"))
}

pub fn focus(app: &AppHandle, id: u32) -> Result<(), String> {
    #[cfg(target_os = "linux")]
    if app.state::<crate::sites::Sites>().has(id) {
        return crate::sites::focus(app, id);
    }
    let window = window(app, id)?;
    let _ = window.unminimize();
    window.show().and_then(|()| window.set_focus()).map_err(|e| e.to_string())
}

pub fn rows(app: &AppHandle) -> Vec<Row> {
    let titles = app.state::<Windows>().titles.lock().unwrap().clone();
    let mut rows: Vec<Row> = app
        .webview_windows()
        .iter()
        .filter_map(|(label, w)| {
            let id = id_of(label)?;
            Some(Row {
                id,
                url: w.url().ok()?.to_string(),
                title: titles.get(&id).cloned().unwrap_or_default(),
                focused: w.is_focused().unwrap_or(false),
                site: false,
            })
        })
        .collect();
    #[cfg(target_os = "linux")]
    rows.extend(app.state::<crate::sites::Sites>().rows());
    rows.sort_by_key(|r| r.id);
    rows
}

/// Brings one of our pages to the front: the window that shows it, a window on the start page, or a
/// new one. A window with something else in it is left alone: it may be playing.
pub fn show_page(app: &AppHandle, path: &str) -> Result<(), String> {
    let wanted = address(path)?;
    let rows = rows(app);
    let at = |url: &str| url.split(['?', '#']).next().unwrap_or("").to_string();
    if let Some(row) = rows.iter().find(|r| at(&r.url) == at(wanted.as_str())) {
        return focus(app, row.id);
    }
    let start = address(START)?;
    if let Some(row) = rows.iter().find(|r| at(&r.url) == at(start.as_str())) {
        window(app, row.id)?.navigate(wanted).map_err(|e| e.to_string())?;
        return focus(app, row.id);
    }
    open(app, wanted.as_str(), Wanted::default()).map(|_| ())
}

#[tauri::command]
pub async fn windows(app: AppHandle) -> Vec<Row> {
    rows(&app)
}

#[tauri::command]
pub async fn open_window(app: AppHandle, url: String, width: Option<f64>, height: Option<f64>) -> Result<u32, String> {
    open(&app, &url, Wanted { width, height, full: false })
}

#[tauri::command]
pub async fn open_external(app: AppHandle, url: String) {
    open_outside(&app, &url);
}

/// What the learner typed on the start page: a link, an address, or something to search on YouTube.
#[tauri::command]
pub async fn open_site(app: AppHandle, text: String) -> Result<(), String> {
    let Some(url) = crate::address::site_address(&text) else { return Ok(()) };
    #[cfg(target_os = "linux")]
    if sites_work() && !crate::address::needs_browser(&url) {
        return crate::sites::open(&app, url.into()).map(|_| ());
    }
    open_browser(&app, url.as_str());
    Ok(())
}

#[tauri::command]
pub async fn navigate(app: AppHandle, id: u32, url: String) -> Result<(), String> {
    #[cfg(target_os = "linux")]
    if app.state::<crate::sites::Sites>().has(id) {
        return crate::sites::navigate(&app, id, url);
    }
    let url = address(&url)?;
    window(&app, id)?.navigate(url).map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn focus_window(app: AppHandle, id: u32) -> Result<(), String> {
    focus(&app, id)
}

pub fn close(app: &AppHandle, id: u32) -> Result<(), String> {
    #[cfg(target_os = "linux")]
    if app.state::<crate::sites::Sites>().has(id) {
        return crate::sites::close(app, id);
    }
    window(app, id)?.close().map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn close_window(app: AppHandle, id: u32) -> Result<(), String> {
    close(&app, id)
}

#[tauri::command]
pub fn grants(list: State<'_, crate::guard::Grants>) -> Vec<String> {
    list.list()
}

#[tauri::command]
pub fn grant(list: State<'_, crate::guard::Grants>, hosts: Vec<String>) -> Result<(), String> {
    list.change(&hosts, true).map_err(|e| e.to_string())
}

#[tauri::command]
pub fn revoke(list: State<'_, crate::guard::Grants>, hosts: Vec<String>) -> Result<(), String> {
    list.change(&hosts, false).map_err(|e| e.to_string())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_our_pages_open_in_our_windows() {
        assert_eq!(address("/reader.html?a=1").unwrap().as_str(), format!("{BASE}/reader.html?a=1"));
        assert!(address("https://example.org/").is_err());
        assert!(address("file:///etc/passwd").is_err());
    }

    #[test]
    fn a_download_never_replaces_a_file_or_leaves_the_folder() {
        let folder = std::env::temp_dir().join(format!("mitaii-downloads-{}", std::process::id()));
        std::fs::create_dir_all(&folder).unwrap();
        assert_eq!(free_name(&folder, "../../x.zip"), folder.join(".._.._x.zip"));
        for (name, second) in [("a.apkg", "a (2).apkg"), ("README", "README (2)"), (".hidden", ".hidden (2)")] {
            std::fs::write(folder.join(name), "").unwrap();
            assert_eq!(free_name(&folder, name), folder.join(second));
        }
        std::fs::remove_dir_all(folder).unwrap();
    }

    #[test]
    fn labels_and_numbers_agree() {
        assert_eq!(id_of(&label(12)), Some(12));
        assert_eq!(id_of("site-12"), None);
        assert_eq!(id_of(BACKGROUND), None);
    }
}
