//! The menu bar: the way between mitaii's pages, which have none of their own (in a browser they are
//! tabs). Its words come from the background page, in the interface language, and follow it.

use serde::Deserialize;
use tauri::menu::{Menu, MenuBuilder, MenuItemBuilder, PredefinedMenuItem, SubmenuBuilder};
use tauri::{AppHandle, Manager, WebviewWindow};

use crate::windows::{START, Wanted, open, show_page};

#[derive(Clone, Deserialize)]
pub struct Place {
    path: String,
    name: String,
}

#[derive(Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Texts {
    start: String,
    back: String,
    review: String,
    settings: String,
    /// Keys that work in other programs (anywhere.rs).
    anywhere: String,
    close: String,
    quit: String,
    pages: String,
    edit: String,
    places: Vec<Place>,
    /// The bar above another site's page (sites.rs).
    #[cfg(target_os = "linux")]
    site: crate::sites::Texts,
}

fn build(app: &AppHandle, t: &Texts) -> tauri::Result<Menu<tauri::Wry>> {
    let item = |id: &str, text: &str, keys: &str| {
        let item = MenuItemBuilder::with_id(id, text);
        if keys.is_empty() { item } else { item.accelerator(keys) }.build(app)
    };
    let main = SubmenuBuilder::new(app, "mitaii")
        .items(&[&item("start", &t.start, "Alt+Home")?, &item("back", &t.back, "Alt+Left")?])
        .separator()
        .items(&[&item("page:review.html", &t.review, "")?, &item("page:options.html", &t.settings, "CmdOrCtrl+,")?]);
    // Only Linux has it so far.
    let main = if cfg!(target_os = "linux") { main.item(&item("page:anywhere.html", &t.anywhere, "")?) } else { main }
        .separator()
        .items(&[&item("close", &t.close, "CmdOrCtrl+W")?, &item("quit", &t.quit, "CmdOrCtrl+Q")?])
        .build()?;
    let mut pages = SubmenuBuilder::new(app, &t.pages);
    for place in &t.places {
        pages = pages.item(&item(&format!("page:{}", place.path), &place.name, "")?);
    }
    let mut menu = MenuBuilder::new(app).items(&[&main, &pages.build()?]);
    // On a Mac, copying and pasting work through the menu.
    if cfg!(target_os = "macos") {
        let edit = SubmenuBuilder::new(app, &t.edit)
            .items(&[
                &PredefinedMenuItem::undo(app, None)?,
                &PredefinedMenuItem::redo(app, None)?,
                &PredefinedMenuItem::separator(app)?,
                &PredefinedMenuItem::cut(app, None)?,
                &PredefinedMenuItem::copy(app, None)?,
                &PredefinedMenuItem::paste(app, None)?,
                &PredefinedMenuItem::select_all(app, None)?,
            ])
            .build()?;
        menu = menu.item(&edit);
    }
    menu.build()
}

fn front(app: &AppHandle) -> Option<WebviewWindow> {
    app.webview_windows().into_values().find(|w| w.label().starts_with("page-") && w.is_focused().unwrap_or(false))
}

pub fn chosen(app: &AppHandle, id: &str) {
    let done = match id {
        "start" => match front(app) {
            Some(window) => window.navigate(format!("{}/{START}", crate::pages::BASE).parse().unwrap()).map_err(|e| e.to_string()),
            None => open(app, START, Wanted::default()).map(|_| ()),
        },
        "back" => front(app).map_or(Ok(()), |w| w.eval("history.back()").map_err(|e| e.to_string())),
        "close" => front(app).map_or(Ok(()), |w| w.close().map_err(|e| e.to_string())),
        // Closed one by one, so each remembers what it should; the last one ends the app.
        "quit" => {
            for window in app.webview_windows().into_values().filter(|w| w.label() != crate::windows::BACKGROUND) {
                let _ = window.close();
            }
            #[cfg(target_os = "linux")]
            for row in app.state::<crate::sites::Sites>().rows() {
                let (app, id) = (app.clone(), row.id());
                tauri::async_runtime::spawn_blocking(move || crate::sites::close(&app, id));
            }
            Ok(())
        }
        other => match other.strip_prefix("page:") {
            Some(path) => show_page(app, path),
            None => Ok(()),
        },
    };
    if let Err(error) = done {
        eprintln!("mitaii: {error}");
    }
}

#[tauri::command]
pub async fn menu_texts(app: AppHandle, texts: Texts) -> Result<(), String> {
    #[cfg(target_os = "linux")]
    {
        *app.state::<crate::sites::Sites>().texts.lock().unwrap() = texts.site.clone();
    }
    let handle = app.clone();
    app.run_on_main_thread(move || {
        if let Err(error) = build(&handle, &texts).and_then(|menu| handle.set_menu(menu)) {
            eprintln!("mitaii: no menu: {error}");
        }
        crate::windows::hide_small_menus(&handle);
    })
    .map_err(|e| e.to_string())
}
