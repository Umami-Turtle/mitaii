//! The text the learner selected in another program: the selection itself (what a middle click would
//! paste), else what they copied last. Read when they ask for it and at no other time, unless they
//! switch on following the clipboard in the lookup window, which ends with that window.

use std::io::Read;
use std::process::{Child, Command, Stdio};
use std::sync::Mutex;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::mpsc;
use std::time::{Duration, Instant};

use tauri::AppHandle;

/// Longer texts are for the reader, not for a small window.
pub const MOST: usize = 4000;

pub fn on_wayland() -> bool {
    std::env::var_os("WAYLAND_DISPLAY").is_some() && std::env::var("GDK_BACKEND").map_or(true, |b| !b.starts_with("x11"))
}

pub fn tidy(text: &str) -> Option<String> {
    let text = text.replace('\0', "");
    let text = text.trim();
    (!text.is_empty()).then(|| text.chars().take(MOST).collect())
}

/// On Wayland only the program in front may read the selection, except through this tool, which uses
/// the protocol made for clipboard programs.
fn wl_paste(primary: bool) -> Option<String> {
    let mut command = Command::new("wl-paste");
    command.args(["--no-newline", "--type", "text"]);
    if primary {
        command.arg("--primary");
    }
    let mut child = command.stdin(Stdio::null()).stdout(Stdio::piped()).stderr(Stdio::null()).spawn().ok()?;
    let mut out = child.stdout.take()?;
    let (send, wait) = mpsc::channel();
    std::thread::spawn(move || {
        let mut text = Vec::new();
        let _ = out.by_ref().take(64 * 1024).read_to_end(&mut text);
        let _ = send.send(text);
    });
    // The program that holds the selection may not answer.
    let text = wait.recv_timeout(Duration::from_millis(800));
    let _ = child.kill();
    let _ = child.wait();
    tidy(&String::from_utf8_lossy(&text.ok()?))
}

fn gtk_text(app: &AppHandle, primary: bool) -> Option<String> {
    let (send, wait) = mpsc::channel();
    app.run_on_main_thread(move || {
        let which = if primary { &gtk::gdk::SELECTION_PRIMARY } else { &gtk::gdk::SELECTION_CLIPBOARD };
        gtk::Clipboard::get(which).request_text(move |_, text| {
            let _ = send.send(text.map(String::from));
        });
    })
    .ok()?;
    tidy(&wait.recv_timeout(Duration::from_millis(800)).ok()??)
}

/// What is selected, else what was copied. Not on GTK's thread: it waits for other programs.
pub fn read(app: &AppHandle) -> Option<String> {
    if on_wayland() && let Some(text) = wl_paste(true).or_else(|| wl_paste(false)) {
        return Some(text);
    }
    gtk_text(app, true).or_else(|| gtk_text(app, false))
}

static FOLLOWING: AtomicBool = AtomicBool::new(false);
static WATCHER: Mutex<Option<Child>> = Mutex::new(None);

/// Copied text is passed on, ended by a zero byte; what a password manager marks as secret is not.
const PASS_ON: &str = r#"[ "$CLIPBOARD_STATE" = sensitive ] || head -c 65536; printf '\0'"#;

/// Whether what is copied from now on is brought to `heard`. Says whether it works here.
pub fn follow(app: &AppHandle, on: bool, heard: impl Fn(&AppHandle, String) + Send + Clone + 'static) -> bool {
    if FOLLOWING.swap(on, Ordering::SeqCst) == on {
        return on;
    }
    if let Some(mut child) = WATCHER.lock().unwrap().take() {
        let _ = child.kill();
        let _ = child.wait();
    }
    if !on {
        return false;
    }
    if on_wayland() {
        let spawned = Command::new("wl-paste").args(["--no-newline", "--type", "text", "--watch", "sh", "-c", PASS_ON]).stdin(Stdio::null()).stdout(Stdio::piped()).stderr(Stdio::null()).spawn();
        let Ok(mut child) = spawned else {
            FOLLOWING.store(false, Ordering::SeqCst);
            return false;
        };
        let out = child.stdout.take();
        *WATCHER.lock().unwrap() = Some(child);
        let (app, began) = (app.clone(), Instant::now());
        std::thread::spawn(move || {
            use std::io::{BufRead, BufReader};
            let Some(out) = out else { return };
            let mut first = true;
            for text in BufReader::new(out).split(0).map_while(Result::ok) {
                // The tool starts by telling what was there already.
                let old = std::mem::take(&mut first) && began.elapsed() < Duration::from_millis(500);
                if let (false, Some(text)) = (old, tidy(&String::from_utf8_lossy(&text))) {
                    heard(&app, text);
                }
            }
        });
        return true;
    }
    // Listens once and for good; what it hears counts only while following is on.
    static LISTENS: AtomicBool = AtomicBool::new(false);
    if LISTENS.swap(true, Ordering::SeqCst) {
        return true;
    }
    let handle = app.clone();
    app.run_on_main_thread(move || {
        let clipboard = gtk::Clipboard::get(&gtk::gdk::SELECTION_CLIPBOARD);
        clipboard.connect_owner_change(move |clipboard, _| {
            if !FOLLOWING.load(Ordering::SeqCst) {
                return;
            }
            let (app, heard) = (handle.clone(), heard.clone());
            clipboard.request_text(move |_, text| {
                if let Some(text) = text.and_then(tidy) {
                    heard(&app, text);
                }
            });
        });
    })
    .is_ok()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn text_is_tidied_and_kept_short() {
        assert_eq!(tidy("  Fehler\n"), Some("Fehler".into()));
        assert_eq!(tidy(" \n\0 "), None);
        assert_eq!(tidy(&"語".repeat(MOST + 5)).unwrap().chars().count(), MOST);
    }
}
