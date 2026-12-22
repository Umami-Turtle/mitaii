//! Only in builds with the `driver` feature: the way in for packages/desktop/test. One JSON object per
//! line on a Unix socket (`MITAII_DRIVER`), one line back. It presses real keys and moves the real
//! pointer of the X display it runs on, which is a hidden one, so nothing here ever ships.

use std::io::{BufRead, BufReader, Write};
use std::os::unix::net::UnixListener;
use std::sync::Mutex;
use std::sync::mpsc;
use std::time::Duration;

use serde_json::{Value, json};
use tauri::{AppHandle, Manager};
use x11rb::connection::Connection;
use x11rb::protocol::xproto::{AtomEnum, ConnectionExt as _, PropMode};
use x11rb::protocol::xtest::ConnectionExt as _;
use x11rb::wrapper::ConnectionExt as _;

static OUTSIDE: Mutex<Vec<String>> = Mutex::new(Vec::new());

/// Addresses that would have opened in the browser are written down instead.
pub fn caught_outside(url: &str) -> bool {
    OUTSIDE.lock().unwrap().push(url.to_string());
    true
}

fn eval(app: &AppHandle, label: &str, js: &str) -> Result<Value, String> {
    let window = app.get_webview_window(label).ok_or("no such window")?;
    let (send, wait) = mpsc::channel();
    window.eval_with_callback(js, move |text| drop(send.send(text))).map_err(|e| e.to_string())?;
    let text = wait.recv_timeout(Duration::from_secs(20)).map_err(|_| "the page did not answer")?;
    Ok(serde_json::from_str(&text).unwrap_or(Value::String(text)))
}

fn fake(events: &[(u8, u8, i16, i16)]) -> Result<(), String> {
    let (x, screen) = x11rb::connect(None).map_err(|e| e.to_string())?;
    let root = x.setup().roots[screen].root;
    for (kind, detail, px, py) in events {
        x.xtest_fake_input(*kind, *detail, 0, root, *px, *py, 0).map_err(|e| e.to_string())?;
        x.sync().map_err(|e| e.to_string())?;
        std::thread::sleep(Duration::from_millis(30));
    }
    Ok(())
}

/// Marks the windows on this display as a window manager would, which it has none of: a drag from
/// another program looks for that mark to find what it is over.
fn as_if_managed() -> Result<(), String> {
    let (x, screen) = x11rb::connect(None).map_err(|e| e.to_string())?;
    let atom = |name: &str| Ok::<_, String>(x.intern_atom(false, name.as_bytes()).map_err(|e| e.to_string())?.reply().map_err(|e| e.to_string())?.atom);
    let (state, takes) = (atom("WM_STATE")?, atom("XdndAware")?);
    for window in x.query_tree(x.setup().roots[screen].root).map_err(|e| e.to_string())?.reply().map_err(|e| e.to_string())?.children {
        let aware = x.get_property(false, window, takes, AtomEnum::ANY, 0, 1).map_err(|e| e.to_string())?.reply().is_ok_and(|p| p.value_len > 0);
        if aware {
            x.change_property32(PropMode::REPLACE, window, state, state, &[1, 0]).map_err(|e| e.to_string())?;
        }
    }
    x.sync().map_err(|e| e.to_string())
}

/// The key code of a keysym on this display.
fn code(sym: u32) -> Result<u8, String> {
    let (x, _) = x11rb::connect(None).map_err(|e| e.to_string())?;
    let (low, high) = (x.setup().min_keycode, x.setup().max_keycode);
    let map = x.get_keyboard_mapping(low, high - low + 1).map_err(|e| e.to_string())?.reply().map_err(|e| e.to_string())?;
    let per = usize::from(map.keysyms_per_keycode);
    let at = map.keysyms.chunks(per).position(|c| c.contains(&sym)).ok_or("no such key")?;
    Ok(low + at as u8)
}

const KEY_DOWN: u8 = 2;
const KEY_UP: u8 = 3;
const BUTTON_DOWN: u8 = 4;
const BUTTON_UP: u8 = 5;
const MOVE: u8 = 6;

fn answer(app: &AppHandle, ask: &Value) -> Result<Value, String> {
    let text = |name: &str| ask[name].as_str().unwrap_or("").to_string();
    let at = |name: &str| ask[name].as_i64().unwrap_or(0) as i16;
    match text("op").as_str() {
        "windows" => Ok(json!(crate::windows::rows(app))),
        "eval" => eval(app, &text("window"), &text("js")),
        "outside" => Ok(json!(OUTSIDE.lock().unwrap().clone())),
        "menu" => {
            crate::menu::chosen(app, &text("item"));
            Ok(Value::Null)
        }
        // The selection or the clipboard, as another program would set them.
        "select" => {
            let (what, primary) = (text("text"), ask["primary"].as_bool().unwrap_or(false));
            app.run_on_main_thread(move || gtk::Clipboard::get(if primary { &gtk::gdk::SELECTION_PRIMARY } else { &gtk::gdk::SELECTION_CLIPBOARD }).set_text(&what)).map_err(|e| e.to_string())?;
            Ok(Value::Null)
        }
        // A copied picture, as a screenshot tool leaves it.
        "copy-picture" => {
            let picture = gtk::gdk_pixbuf::Pixbuf::from_file(text("file")).map_err(|e| e.to_string())?;
            let bytes = picture.save_to_bufferv("png", &[]).map_err(|e| e.to_string())?;
            app.run_on_main_thread(move || {
                if let Ok(picture) = gtk::gdk_pixbuf::Pixbuf::from_read(std::io::Cursor::new(bytes)) {
                    gtk::Clipboard::get(&gtk::gdk::SELECTION_CLIPBOARD).set_image(&picture);
                }
            })
            .map_err(|e| e.to_string())?;
            Ok(Value::Null)
        }
        "site-eval" => {
            let id = ask["window"].as_u64().unwrap_or(0) as u32;
            let said = crate::sites::evaluate(app, id, text("world"), text("js"))?;
            Ok(serde_json::from_str(&said).unwrap_or(Value::String(said)))
        }
        "site-place" => crate::sites::place(app, ask["window"].as_u64().unwrap_or(0) as u32).map(|p| json!(p)),
        "place" => {
            // Where the window's inside is on the screen, and how high: the menu is above the page.
            let window = app.get_webview_window(&text("window")).ok_or("no such window")?;
            let p = window.inner_position().map_err(|e| e.to_string())?;
            Ok(json!([p.x, p.y, window.inner_size().map_err(|e| e.to_string())?.height]))
        }
        "move" => fake(&[(MOVE, 0, at("x"), at("y"))]).map(|()| Value::Null),
        "click" => fake(&[(MOVE, 0, at("x"), at("y")), (BUTTON_DOWN, 1, 0, 0), (BUTTON_UP, 1, 0, 0)]).map(|()| Value::Null),
        "drag" => {
            // From `from` to `to`, in steps, as a hand does.
            let point = |name: &str| (ask[name][0].as_i64().unwrap_or(0) as i16, ask[name][1].as_i64().unwrap_or(0) as i16);
            let ((ax, ay), (bx, by)) = (point("from"), point("to"));
            let mut events = vec![(MOVE, 0, ax, ay), (BUTTON_DOWN, 1, 0, 0)];
            events.extend((1..=6).map(|i| (MOVE, 0, ax + (bx - ax) / 6 * i, ay + (by - ay) / 6 * i)));
            // Another program's drag needs the time to ask the app what it takes.
            events.extend([(MOVE, 0, bx + 1, by), (MOVE, 0, bx, by), (BUTTON_UP, 1, 0, 0)]);
            as_if_managed()?;
            fake(&events).map(|()| Value::Null)
        }
        "key" => {
            // Keysyms, held down in order: Alt+Shift+r is [0xffe9, 0xffe1, 0x72].
            let codes = ask["keys"].as_array().ok_or("no keys")?.iter().map(|k| code(k.as_u64().unwrap_or(0) as u32)).collect::<Result<Vec<_>, _>>()?;
            let down = codes.iter().map(|c| (KEY_DOWN, *c, 0, 0));
            let up = codes.iter().rev().map(|c| (KEY_UP, *c, 0, 0));
            fake(&down.chain(up).collect::<Vec<_>>()).map(|()| Value::Null)
        }
        "quit" => {
            app.exit(0);
            Ok(Value::Null)
        }
        other => Err(format!("no such op: {other}")),
    }
}

pub fn start(app: &AppHandle) {
    let Ok(path) = std::env::var("MITAII_DRIVER") else { return };
    let _ = std::fs::remove_file(&path);
    let socket = UnixListener::bind(&path).expect("the driver's socket");
    let app = app.clone();
    std::thread::spawn(move || {
        for stream in socket.incoming().flatten() {
            let app = app.clone();
            std::thread::spawn(move || {
                let mut out = stream.try_clone().expect("the driver's socket");
                for line in BufReader::new(stream).lines().map_while(Result::ok) {
                    let ask: Value = serde_json::from_str(&line).unwrap_or(Value::Null);
                    let reply = match answer(&app, &ask) {
                        Ok(value) => json!({ "id": ask["id"], "value": value }),
                        Err(error) => json!({ "id": ask["id"], "error": error }),
                    };
                    if writeln!(out, "{reply}").is_err() {
                        break;
                    }
                }
            });
        }
    });
}
