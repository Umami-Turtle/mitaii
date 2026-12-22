//! Files dropped on a page from another program. WebKitGTK (tested: 2.54.4) shows a page such a drag as
//! an address list and gives it no files, since a page could otherwise write a list of its own, have it
//! dropped and read a local file (webkit.org/b/323277). So GTK is asked here what was dragged: only a
//! drag that began outside mitaii counts, and its files go to the page the way chosen ones do, through a
//! file field (web/browser/drops.ts). The page never names a file.

use std::cell::RefCell;
use std::collections::HashMap;
use std::path::PathBuf;

use gtk::prelude::*;
use tauri::WebviewWindow;
use webkit2gtk::{FileChooserRequestExt, WebView, WebViewExt, glib};

#[derive(Default)]
struct Drag {
    /// What the drag over the window holds.
    over: Vec<PathBuf>,
    /// What was dropped, until the page's file field asks for it.
    dropped: Vec<PathBuf>,
}

thread_local! {
    static DRAGS: RefCell<HashMap<String, Drag>> = RefCell::default();
}

/// The files of an address list. Folders are not among them: a file field does not take them.
fn files(uris: &[impl AsRef<str>]) -> Vec<PathBuf> {
    uris.iter().filter_map(|uri| glib::filename_from_uri(uri.as_ref()).ok()).filter(|(_, host)| host.is_none()).map(|(path, _)| path).filter(|path| path.is_file()).collect()
}

pub fn prepare(view: &WebView, label: &str) {
    let window = label.to_string();
    view.connect_drag_data_received(move |_, context, _, _, data, _, _| {
        if data.data_type().name() != "text/uri-list" {
            return;
        }
        let over = if context.drag_get_source_widget().is_some() { Vec::new() } else { files(&data.uris()) };
        DRAGS.with_borrow_mut(|drags| drags.entry(window.clone()).or_default().over = over);
    });
    let window = label.to_string();
    view.connect_run_file_chooser(move |_, request| {
        let dropped = DRAGS.with_borrow_mut(|drags| drags.get_mut(&window).map(|drag| std::mem::take(&mut drag.dropped)).unwrap_or_default());
        let names: Vec<&str> = dropped.iter().filter_map(|path| path.to_str()).collect();
        // Nothing was dropped: the learner pressed a button, and chooses themselves.
        if names.is_empty() {
            return false;
        }
        request.select_files(&names);
        true
    });
    let window = label.to_string();
    view.connect_destroy(move |_| {
        DRAGS.with_borrow_mut(|drags| drags.remove(&window));
    });
}

/// A drop on the page that asks: whether it held files. They come through the file field that
/// `mitaiiDesktop.dropped` opens, which a page may only do from a gesture, as this call counts for.
#[tauri::command]
pub async fn take_drop(window: WebviewWindow) -> bool {
    let (send, wait) = std::sync::mpsc::channel();
    let label = window.label().to_string();
    let page = window.clone();
    let asked = window.with_webview(move |webview| {
        let some = DRAGS.with_borrow_mut(|drags| {
            let Some(drag) = drags.get_mut(&label) else { return false };
            drag.dropped = std::mem::take(&mut drag.over);
            !drag.dropped.is_empty()
        });
        let _ = (send.send(some), webview, &page);
        if some {
            let _ = page.eval("mitaiiDesktop.dropped()");
        }
    });
    asked.is_ok() && wait.recv_timeout(std::time::Duration::from_secs(5)).unwrap_or(false)
}

#[cfg(test)]
mod tests {
    use super::files;

    #[test]
    fn only_files_of_this_computer() {
        let folder = std::env::temp_dir().join(format!("mitaii-drops-{}", std::process::id()));
        std::fs::create_dir_all(&folder).unwrap();
        let file = folder.join("Folge 1 ä.mkv");
        std::fs::write(&file, b"x").unwrap();
        let uri = webkit2gtk::glib::filename_to_uri(&file, None).unwrap().to_string();
        let list = [uri.clone(), uri.replace("file://", "file://elsewhere"), "https://example.org/a.mkv".into(), format!("file://{}", folder.display()), "file:///nowhere/at all".into()];
        assert_eq!(files(&list), [file]);
        std::fs::remove_dir_all(&folder).unwrap();
    }
}
