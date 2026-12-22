//! mitaii as a desktop app: the browser extension's own pages in windows of the system's web view,
//! with what a browser gives an extension supplied by packages/desktop/web and this program.
//! See docs/architecture.md, "The desktop app".
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod address;
#[cfg(target_os = "linux")]
mod anywhere;
mod bridge;
#[cfg(feature = "driver")]
mod driver;
#[cfg(target_os = "linux")]
mod drops;
mod guard;
#[cfg(target_os = "linux")]
mod linux;
mod media;
mod menu;
mod net;
mod pages;
#[cfg(target_os = "linux")]
mod portal;
#[cfg(target_os = "linux")]
mod selection;
#[cfg(target_os = "linux")]
mod sites;
mod windows;

use std::path::PathBuf;
use std::sync::Arc;

use tauri::{App, AppHandle, Manager};

use crate::guard::Grants;
use crate::net::Net;
use crate::windows::{START, Wanted, Windows};

/// Where the pages are: beside the program, in the system's place for it, or where Tauri's bundles put them.
fn app_dir(app: &App) -> Option<PathBuf> {
    let beside = std::env::current_exe().ok().and_then(|p| p.canonicalize().ok()).and_then(|p| p.parent().map(PathBuf::from));
    // A build for development or tests may be told; a released one only looks in its own places.
    let told = if cfg!(any(debug_assertions, feature = "driver")) { std::env::var_os("MITAII_APP_DIR").map(PathBuf::from) } else { None };
    [
        told,
        beside.as_ref().map(|d| d.join("app")),
        beside.as_ref().map(|d| d.join("../lib/mitaii/app")),
        app.path().resource_dir().ok().map(|d| d.join("app")),
    ]
    .into_iter()
    .flatten()
    .find(|d| d.join("desktop/install.js").is_file())
}

/// Whether the start was for something other than opening the app (`mitaii --lookup`), which is then done.
fn asked(app: &AppHandle, args: &[String]) -> bool {
    #[cfg(target_os = "linux")]
    {
        let asked = anywhere::Asked::from_args(args);
        if asked != anywhere::Asked::Open {
            anywhere::run(app, asked);
            return true;
        }
    }
    let _ = (app, args);
    false
}

/// Started again while it runs: the window there is comes to the front.
fn started_again(app: &AppHandle, args: &[String]) {
    if asked(app, args) {
        return;
    }
    let rows = windows::rows(app);
    let _ = match rows.iter().map(windows::Row::id).max() {
        Some(id) => windows::focus(app, id),
        None => windows::open(app, START, Wanted::default()).map(|_| ()),
    };
}

fn set_up(app: &mut App) -> Result<(), Box<dyn std::error::Error>> {
    let folder = app_dir(app).ok_or("mitaii's pages are missing. Install it again.")?;
    let data = app.path().app_data_dir()?;
    std::fs::create_dir_all(&data)?;
    let grants = Grants::load(data.join("private-hosts.json"));
    app.manage(Arc::new(Net::new(grants.clone())));
    app.manage(grants);
    app.manage(Windows::new(&folder, &data)?);
    app.manage(AppFolder(folder));
    #[cfg(target_os = "linux")]
    {
        app.manage(sites::Sites::default());
        app.manage(anywhere::Anywhere::load(&data));
    }
    app.on_menu_event(|app, event| menu::chosen(app, event.id().as_ref()));
    windows::open_background(app.handle())?;
    if !asked(app.handle(), &std::env::args().collect::<Vec<_>>()) {
        windows::open(app.handle(), START, Wanted::default())?;
    }
    #[cfg(feature = "driver")]
    driver::start(app.handle());
    Ok(())
}

/// The folder with the pages.
pub(crate) struct AppFolder(pub PathBuf);

fn main() {
    let context = tauri::generate_context!();
    // Started by a browser for the extension: no window, no app, only the talk.
    if bridge::called_by_browser(&std::env::args().collect::<Vec<_>>()) {
        return bridge::serve(&context.config().identifier);
    }
    let built = tauri::Builder::default()
        // First: a second start hands over and ends before anything else happens.
        .plugin(tauri_plugin_single_instance::init(|app, args, _| started_again(app, &args)))
        .register_asynchronous_uri_scheme_protocol(pages::SCHEME, |context, request, responder| {
            let folder = context.app_handle().try_state::<AppFolder>().map(|f| f.0.clone()).unwrap_or_default();
            let window = context.webview_label().to_string();
            tauri::async_runtime::spawn_blocking(move || responder.respond(pages::respond(&folder, &window, request.uri().path())));
        })
        .invoke_handler(tauri::generate_handler![
            windows::windows,
            windows::open_window,
            windows::open_external,
            windows::open_site,
            windows::navigate,
            windows::focus_window,
            windows::close_window,
            windows::grants,
            windows::grant,
            windows::revoke,
            net::net_fetch,
            net::net_stop,
            menu::menu_texts,
            bridge::bridge,
            bridge::bridge_set,
            #[cfg(target_os = "linux")]
            sites::site_answer,
            #[cfg(target_os = "linux")]
            sites::site_tell,
            #[cfg(target_os = "linux")]
            anywhere::anywhere_start,
            #[cfg(target_os = "linux")]
            anywhere::anywhere_state,
            #[cfg(target_os = "linux")]
            anywhere::anywhere_set,
            #[cfg(target_os = "linux")]
            anywhere::lookup_text,
            #[cfg(target_os = "linux")]
            anywhere::follow_clipboard,
            #[cfg(target_os = "linux")]
            anywhere::screen_picture,
            #[cfg(target_os = "linux")]
            anywhere::pointer,
            #[cfg(target_os = "linux")]
            drops::take_drop,
        ])
        .setup(set_up)
        .run(context);
    if let Err(error) = built {
        eprintln!("mitaii: {error}");
        std::process::exit(1);
    }
}
