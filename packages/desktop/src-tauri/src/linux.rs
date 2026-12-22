//! What WebKitGTK needs beyond Tauri's own set-up.

use tauri::{Manager, WebviewWindow};
use webkit2gtk::glib::prelude::*;
use webkit2gtk::{PermissionRequestExt, SettingsExt, UserMediaPermissionRequest, UserMediaPermissionRequestExt, WebViewExt};

pub fn prepare(window: &WebviewWindow, background: bool) {
    let shown = window.clone();
    let result = window.with_webview(move |webview| {
        let view = webview.inner();
        if let Some(settings) = WebViewExt::settings(&view) {
            // A page kept for "back" would still count as open (its lock is held) and answer nothing.
            settings.set_enable_page_cache(false);
        }
        // The browser engine died: the page starts again, as it does in a browser when reloaded.
        // Not for ever: what crashed it may be in the page.
        let last = std::cell::Cell::new((std::time::Instant::now(), 0));
        view.connect_web_process_terminated(move |view, reason| {
            let (since, times) = last.get();
            let (since, times) = if since.elapsed().as_secs() > 60 { (std::time::Instant::now(), 0) } else { (since, times) };
            last.set((since, times + 1));
            eprintln!("mitaii: a page stopped ({reason:?})");
            if times < 3 {
                view.reload();
            }
        });
        if background {
            return;
        }
        crate::drops::prepare(&view, shown.label());
        // Recording one's own voice (shadowing, tones). Never the camera or the screen.
        view.connect_permission_request(|_, request| match request.downcast_ref::<UserMediaPermissionRequest>() {
            Some(media) if media.is_for_audio_device() && !media.is_for_video_device() => {
                request.allow();
                true
            }
            _ => {
                request.deny();
                true
            }
        });
        // A full-screen video fills the screen: the menu goes, and comes back afterwards.
        let menu = shown.clone();
        view.connect_enter_fullscreen(move |_| {
            let _ = menu.hide_menu();
            false
        });
        view.connect_leave_fullscreen(move |_| {
            let _ = shown.show_menu();
            crate::windows::hide_small_menus(shown.app_handle());
            false
        });
    });
    if let Err(error) = result {
        eprintln!("mitaii: could not set the web view up: {error}");
    }
}
