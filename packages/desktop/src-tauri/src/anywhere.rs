//! mitaii from inside any other program (DICT-15): a small window with what the selected text means,
//! called by a key. The key is the desktop's: asked for through its GlobalShortcuts portal, or set by
//! the learner to run `mitaii --lookup`, which hands over to the running app. A second key takes a
//! picture of the screen and shows it with its text readable (`mitaii --read-screen`; OCR-06, OCR-07).

use std::path::PathBuf;
use std::sync::Mutex;
use std::sync::atomic::{AtomicBool, Ordering};

use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Manager, State};

use crate::guard::write_file;
use crate::portal::{Portal, Refused, Shortcut};
use crate::windows::{self, Wanted};

/// The small window.
const SIZE: (f64, f64) = (440.0, 520.0);

/// What a start of the program asks for.
#[derive(Clone, Debug, PartialEq)]
pub enum Asked {
    Open,
    /// Look up this text, or what is selected.
    Lookup(Option<String>),
    /// Read what the screen shows now.
    Screen,
}

impl Asked {
    pub fn from_args<S: AsRef<str>>(args: &[S]) -> Self {
        let mut args = args.iter().map(AsRef::as_ref).skip(1);
        match args.next() {
            Some("--lookup") => {
                let text = args.collect::<Vec<_>>().join(" ");
                Self::Lookup(crate::selection::tidy(&text))
            }
            Some("--read-screen") => Self::Screen,
            _ => Self::Open,
        }
    }
}

#[derive(Default, Deserialize, Serialize)]
struct Kept {
    /// The learner switched the global key on.
    keys: bool,
}

pub struct Anywhere {
    file: PathBuf,
    kept: Mutex<Kept>,
    /// While the desktop calls us: how it says the keys are pressed.
    bound: Mutex<Option<(Portal, crate::portal::Keys)>>,
    text: Mutex<Option<String>>,
    window: Mutex<Option<u32>>,
    /// The window with the picture of the screen, and the picture for as long as it is open.
    screen: Mutex<Option<u32>>,
    picture: Mutex<Option<Vec<u8>>>,
    taking: AtomicBool,
}

/// What the shortcuts do, in the learner's words, for the desktop's own list.
#[derive(Clone, Deserialize)]
pub struct Texts {
    lookup: String,
    screen: String,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct About {
    /// The desktop has the portal.
    portal: bool,
    /// The desktop gives pictures of the screen.
    pictures: bool,
    on: bool,
    /// How the desktop says the keys are pressed: empty when it does not say.
    lookup_key: String,
    screen_key: String,
    /// What to run instead.
    lookup: String,
    screen: String,
}

impl Anywhere {
    pub fn load(data: &std::path::Path) -> Self {
        let file = data.join("anywhere.json");
        let kept = std::fs::read(&file).ok().and_then(|b| serde_json::from_slice(&b).ok()).unwrap_or_default();
        Self { file, kept: Mutex::new(kept), bound: Mutex::default(), text: Mutex::default(), window: Mutex::default(), screen: Mutex::default(), picture: Mutex::default(), taking: AtomicBool::new(false) }
    }

    /// The app goes on without a window: the key must find it running.
    pub fn stays(&self) -> bool {
        self.bound.lock().unwrap().is_some()
    }

    fn keep(&self, on: bool) {
        let mut kept = self.kept.lock().unwrap();
        kept.keys = on;
        if let Ok(bytes) = serde_json::to_vec(&*kept) {
            let _ = write_file(&self.file, &bytes);
        }
    }
}

/// How the program is called from outside, for a key the learner sets themselves.
fn command(what: &str) -> String {
    // An AppImage runs from a folder that is new at every start.
    let path = std::env::var_os("APPIMAGE").map(PathBuf::from).or_else(|| std::env::current_exe().ok()).unwrap_or_else(|| "mitaii".into());
    let on_path = std::env::var_os("PATH").is_some_and(|all| std::env::split_paths(&all).any(|dir| dir.join("mitaii") == path));
    let path = if on_path { "mitaii".into() } else { path.to_string_lossy().into_owned() };
    if path.contains(' ') { format!("\"{path}\" {what}") } else { format!("{path} {what}") }
}

/// Shows the window with this text, or with what is selected. Waits for other programs: not on GTK's thread.
fn look_up(app: &AppHandle, text: Option<String>) -> Result<(), String> {
    let state = app.state::<Anywhere>();
    let text = text.or_else(|| crate::selection::read(app));
    *state.text.lock().unwrap() = text;
    let there = *state.window.lock().unwrap();
    if let Some(id) = there.filter(|id| windows::rows(app).iter().any(|r| r.id() == *id)) {
        tell(app, id);
        return windows::focus(app, id);
    }
    let id = windows::open(app, "lookup.html", Wanted { width: Some(SIZE.0), height: Some(SIZE.1), full: false })?;
    *state.window.lock().unwrap() = Some(id);
    windows::to_pointer(app, id, SIZE);
    Ok(())
}

/// Lets the window take the text there is now.
fn tell(app: &AppHandle, id: u32) {
    windows::eval(app, id, "dispatchEvent(new Event('mitaii:lookup'))");
}

/// A picture of the screen in a window over all of it. The key pressed again puts it away.
fn read_screen(app: &AppHandle) -> Result<(), String> {
    let state = app.state::<Anywhere>();
    // (No lock is held while a window opens or closes: GTK's thread takes it as well.)
    let there = *state.screen.lock().unwrap();
    if let Some(id) = there {
        return windows::close(app, id);
    }
    // Pressed twice: the first press is still waiting for its picture.
    if state.taking.swap(true, Ordering::AcqRel) {
        return Ok(());
    }
    let done = take_picture(app);
    state.taking.store(false, Ordering::Release);
    done
}

fn take_picture(app: &AppHandle) -> Result<(), String> {
    let state = app.state::<Anywhere>();
    let picture = match Portal::new(&app.config().identifier).and_then(|p| p.picture()) {
        Ok(picture) => Some(picture),
        // The learner said no to the desktop.
        Err(Refused::Cancelled) => return Ok(()),
        // The window says that it did not work.
        Err(error) => {
            eprintln!("mitaii: no picture of the screen: {error:?}");
            None
        }
    };
    *state.picture.lock().unwrap() = picture;
    let id = windows::open(app, "screen.html", Wanted { full: true, ..Wanted::default() })?;
    *state.screen.lock().unwrap() = Some(id);
    Ok(())
}

pub fn run(app: &AppHandle, asked: Asked) {
    let app = app.clone();
    std::thread::spawn(move || {
        let done = match asked {
            Asked::Open => Ok(()),
            Asked::Lookup(text) => look_up(&app, text),
            Asked::Screen => read_screen(&app),
        };
        if let Err(error) = done {
            eprintln!("mitaii: {error}");
        }
    });
}

fn bind(app: &AppHandle, texts: Texts) -> Result<(), Refused> {
    let state = app.state::<Anywhere>();
    if state.stays() {
        return Ok(());
    }
    let portal = Portal::new(&app.config().identifier)?;
    let handle = app.clone();
    let mut wanted = vec![Shortcut { id: "lookup", text: texts.lookup, key: "LOGO+SHIFT+d" }];
    if portal.has_pictures() {
        wanted.push(Shortcut { id: "read-screen", text: texts.screen, key: "LOGO+SHIFT+r" });
    }
    let keys = portal.shortcuts(&wanted, move |id| match id {
        "lookup" => run(&handle, Asked::Lookup(None)),
        "read-screen" => run(&handle, Asked::Screen),
        _ => {}
    })?;
    *state.bound.lock().unwrap() = Some((portal, keys));
    Ok(())
}

/// The keys again after a start, when they were on.
#[tauri::command]
pub async fn anywhere_start(app: AppHandle, texts: Texts) {
    if !app.state::<Anywhere>().kept.lock().unwrap().keys {
        return;
    }
    let _ = tauri::async_runtime::spawn_blocking(move || {
        if let Err(error) = bind(&app, texts) {
            eprintln!("mitaii: no global key: {error:?}");
        }
    })
    .await;
}

#[tauri::command]
pub async fn anywhere_state(app: AppHandle) -> Result<About, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let state = app.state::<Anywhere>();
        let bound = state.bound.lock().unwrap();
        let key = |of: &str| bound.as_ref().and_then(|(_, keys)| keys.iter().find(|(id, _)| id == of)).map(|(_, key)| key.clone()).unwrap_or_default();
        let (on, lookup_key, screen_key) = (bound.is_some(), key("lookup"), key("read-screen"));
        drop(bound);
        let portal = Portal::new(&app.config().identifier).ok();
        About {
            portal: on || portal.as_ref().is_some_and(Portal::has_shortcuts),
            pictures: portal.as_ref().is_some_and(Portal::has_pictures),
            on,
            lookup_key,
            screen_key,
            lookup: command("--lookup"),
            screen: command("--read-screen"),
        }
    })
    .await
    .map_err(|e| e.to_string())
}

/// Switches the key on or off. Says `cancelled` when the learner said no to the desktop.
#[tauri::command]
pub async fn anywhere_set(app: AppHandle, on: bool, texts: Texts) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || {
        let state = app.state::<Anywhere>();
        if on {
            bind(&app, texts).map_err(|e| match e {
                Refused::Missing => "missing".to_string(),
                Refused::Cancelled => "cancelled".into(),
                Refused::Failed(why) => why,
            })?;
        } else if let Some((portal, _)) = state.bound.lock().unwrap().take() {
            portal.end_shortcuts();
        }
        state.keep(on);
        Ok(())
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
pub fn lookup_text(state: State<'_, Anywhere>) -> Option<String> {
    state.text.lock().unwrap().clone()
}

/// The picture of the screen, for the window that shows it.
#[tauri::command]
pub fn screen_picture(state: State<'_, Anywhere>) -> Result<tauri::ipc::Response, String> {
    state.picture.lock().unwrap().clone().map(tauri::ipc::Response::new).ok_or_else(|| "no picture".into())
}

/// Where the pointer is in the window that asks, if it is in it. A page only hears of the pointer when it
/// moves, and it rests on the word the learner wants to know.
#[tauri::command]
pub async fn pointer(window: tauri::WebviewWindow) -> Option<(f64, f64)> {
    use gtk::prelude::*;
    let (send, wait) = std::sync::mpsc::channel();
    let gtk = window.clone();
    window
        .run_on_main_thread(move || {
            let at = gtk.gtk_window().ok().and_then(|w| {
                let pointer = w.display().default_seat()?.pointer()?;
                let (_, x, y, _) = w.window()?.device_position_double(&pointer);
                let inside = x >= 0.0 && y >= 0.0 && x < f64::from(w.allocated_width()) && y < f64::from(w.allocated_height());
                // Zero is what a desktop says that keeps the pointer's place to itself.
                (inside && (x, y) != (0.0, 0.0)).then_some((x, y))
            });
            let _ = send.send(at);
        })
        .ok()?;
    wait.recv_timeout(std::time::Duration::from_secs(2)).ok().flatten()
}

/// The lookup window's switch: what is copied from now on shows there. Says whether it works.
#[tauri::command]
pub async fn follow_clipboard(app: AppHandle, on: bool) -> bool {
    crate::selection::follow(&app, on, |app, text| {
        let state = app.state::<Anywhere>();
        *state.text.lock().unwrap() = Some(text);
        // The window stays where it is: the learner is in another program.
        let there = *state.window.lock().unwrap();
        if let Some(id) = there {
            tell(app, id);
        }
    })
}

/// A window was closed: with the lookup window, following the clipboard ends; with the picture's, the picture goes.
pub fn closed(app: &AppHandle, id: u32) {
    let state = app.state::<Anywhere>();
    let mut window = state.window.lock().unwrap();
    if *window == Some(id) {
        *window = None;
        crate::selection::follow(app, false, |_, _| {});
    }
    let mut screen = state.screen.lock().unwrap();
    if *screen == Some(id) {
        *screen = None;
        *state.picture.lock().unwrap() = None;
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn what_a_start_asks_for() {
        assert_eq!(Asked::from_args(&["mitaii"]), Asked::Open);
        assert_eq!(Asked::from_args(&["mitaii", "--other"]), Asked::Open);
        assert_eq!(Asked::from_args(&["mitaii", "--read-screen"]), Asked::Screen);
        assert_eq!(Asked::from_args(&["mitaii", "--lookup"]), Asked::Lookup(None));
        assert_eq!(Asked::from_args(&["mitaii", "--lookup", "einen", "Fehler"]), Asked::Lookup(Some("einen Fehler".into())));
    }
}
