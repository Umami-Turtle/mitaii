//! The bridge between mitaii in the browser and this app (PLAT-05, PLAT-07): the place both sync through
//! (docs/sync-format.md) is a folder among the app's data. The app reads and writes it directly; the
//! extension through its browser's native messaging, which starts this program for the talk and lets no
//! other extension call it. Both say the same messages, answered here. The browsers are told of the
//! program only while the learner has the bridge switched on.

use std::io::{Read, Write};
use std::path::{Path, PathBuf};

use base64::Engine as _;
use base64::engine::general_purpose::STANDARD as BASE64;
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use tauri::{AppHandle, Manager};

/// The name the extension calls (`lib/sync/app.ts`).
pub const HOST: &str = "io.github.umami_turtle.mitaii";
const PROTOCOL: u32 = 1;
const FIREFOX_ID: &str = "mitaii@umami-turtle.github.io";
/// The extension's ids in the Chrome Web Store and Edge Add-ons. Empty until it is there: the browsers
/// want to be told exactly which extension may call, so without an id there is nothing to write for them.
const CHROMIUM_IDS: &[&str] = &[];
/// A browser takes messages of at most 1 MB: this much of a file, which base64 makes a third longer.
const PIECE: usize = 512 * 1024;
/// More than any message of ours: a piece with its frame.
const LONGEST: usize = 4 * 1024 * 1024;

#[derive(Deserialize)]
#[serde(tag = "op", rename_all = "lowercase")]
enum Ask {
    Hello,
    List { dir: String },
    /// A piece of a file, from this byte on.
    Get { name: String, from: u64 },
    /// A piece of a file, which is there once the last one came. `part` names the unfinished one.
    Put { name: String, part: String, from: u64, size: u64, bytes: String, #[serde(default)] create: bool },
    Remove { name: String },
}

#[derive(Serialize)]
struct Entry {
    name: String,
    size: u64,
}

/// What went wrong, as the extension names it.
struct Problem(&'static str, String);

impl From<std::io::Error> for Problem {
    fn from(error: std::io::Error) -> Self {
        Self(if error.kind() == std::io::ErrorKind::StorageFull { "full" } else { "server" }, error.to_string())
    }
}

pub struct Store {
    root: PathBuf,
}

/// One part of a name: what the sync writes, and never a way out of the folder or a hidden file.
fn is_plain(part: &str) -> bool {
    !part.is_empty() && part.len() <= 200 && !part.starts_with('.') && part.bytes().all(|b| b.is_ascii_alphanumeric() || matches!(b, b'-' | b'_' | b'.'))
}

/// `None` where a file is simply not there.
fn there<T>(result: std::io::Result<T>) -> Result<Option<T>, Problem> {
    match result {
        Ok(value) => Ok(Some(value)),
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => Ok(None),
        Err(error) => Err(error.into()),
    }
}

impl Store {
    pub fn new(data: &Path) -> Self {
        Self { root: data.join("browser").join("mitaii-sync") }
    }

    fn path(&self, name: &str) -> Result<PathBuf, Problem> {
        let parts: Vec<_> = name.split('/').collect();
        if parts.len() > 4 || !parts.iter().all(|p| is_plain(p)) {
            return Err(Problem("server", "not a name".into()));
        }
        Ok(parts.iter().fold(self.root.clone(), |path, part| path.join(part)))
    }

    /// Files somebody began a day ago and never finished.
    fn tidy(&self) {
        for entry in std::fs::read_dir(&self.root).into_iter().flatten().flatten() {
            let old = entry.metadata().and_then(|m| m.modified()).is_ok_and(|at| at.elapsed().is_ok_and(|age| age.as_secs() > 86_400));
            if old && entry.file_name().to_string_lossy().starts_with(".part-") {
                let _ = std::fs::remove_file(entry.path());
            }
        }
    }

    /// Answers one message.
    pub fn answer(&self, ask: &Value) -> Value {
        let done = serde_json::from_value(ask.clone()).map_err(|e| Problem("server", e.to_string())).and_then(|ask| self.act(ask));
        match done {
            Ok(value) => json!({ "ok": value }),
            Err(Problem(kind, message)) => json!({ "error": kind, "message": message }),
        }
    }

    fn act(&self, ask: Ask) -> Result<Value, Problem> {
        match ask {
            Ask::Hello => {
                self.tidy();
                Ok(json!({ "protocol": PROTOCOL }))
            }
            Ask::List { dir } => {
                let mut all = Vec::new();
                for entry in there(std::fs::read_dir(self.path(&dir)?))?.into_iter().flatten() {
                    let entry = entry?;
                    let Some(file) = entry.file_name().to_str().filter(|f| is_plain(f)).map(String::from) else { continue };
                    // One that goes while the folder is read is simply not in the list.
                    if let Ok(about) = entry.metadata()
                        && about.is_file()
                    {
                        all.push(Entry { name: format!("{dir}/{file}"), size: about.len() });
                    }
                }
                Ok(json!(all))
            }
            Ask::Get { name, from } => {
                let Some(mut file) = there(std::fs::File::open(self.path(&name)?))? else { return Ok(Value::Null) };
                let size = file.metadata()?.len();
                std::io::Seek::seek(&mut file, std::io::SeekFrom::Start(from))?;
                let mut bytes = Vec::new();
                file.take(PIECE as u64).read_to_end(&mut bytes)?;
                Ok(json!({ "size": size, "bytes": BASE64.encode(bytes) }))
            }
            Ask::Put { name, part, from, size, bytes, create } => {
                let target = self.path(&name)?;
                if !is_plain(&part) {
                    return Err(Problem("server", "not a name".into()));
                }
                let bytes = BASE64.decode(bytes).map_err(|e| Problem("server", e.to_string()))?;
                if from + bytes.len() as u64 > size {
                    return Err(Problem("server", "longer than it says".into()));
                }
                let unfinished = self.root.join(format!(".part-{part}"));
                std::fs::create_dir_all(target.parent().unwrap_or(&self.root))?;
                let mut file = if from == 0 { std::fs::File::create(&unfinished)? } else { std::fs::OpenOptions::new().append(true).open(&unfinished)? };
                if file.metadata()?.len() != from {
                    return Err(Problem("server", "a piece is missing".into()));
                }
                let written = file.write_all(&bytes).and_then(|()| if from + bytes.len() as u64 == size { file.sync_all() } else { Ok(()) });
                if let Err(error) = written {
                    let _ = std::fs::remove_file(&unfinished);
                    return Err(error.into());
                }
                if from + (bytes.len() as u64) < size {
                    return Ok(json!(true));
                }
                // Whole or not at all, and with `create` never over another's.
                let put = if create { std::fs::hard_link(&unfinished, &target) } else { std::fs::rename(&unfinished, &target) };
                if create {
                    let _ = std::fs::remove_file(&unfinished);
                }
                match put {
                    Err(error) if create && error.kind() == std::io::ErrorKind::AlreadyExists => Ok(json!(false)),
                    other => Ok(json!(other.map(|()| true)?)),
                }
            }
            Ask::Remove { name } => {
                there(std::fs::remove_file(self.path(&name)?))?;
                Ok(Value::Null)
            }
        }
    }
}

// ------------------------------------------------------------------ the browsers' side

/// Whether a browser started this program to talk to the extension: Firefox gives the host's file and the
/// extension's id, Chromium the extension's address.
pub fn called_by_browser(args: &[String]) -> bool {
    match args.get(1..) {
        Some([first, ..]) if first.starts_with("chrome-extension://") => true,
        Some([file, id, ..]) => file.ends_with(&format!("{HOST}.json")) && id == FIREFOX_ID,
        _ => false,
    }
}

/// Talks until the browser closes the pipe: a length in the computer's own byte order, then JSON.
pub fn talk(store: &Store, mut from: impl Read, mut to: impl Write) -> std::io::Result<()> {
    loop {
        let mut length = [0; 4];
        if let Err(error) = from.read_exact(&mut length) {
            return if error.kind() == std::io::ErrorKind::UnexpectedEof { Ok(()) } else { Err(error) };
        }
        let length = u32::from_ne_bytes(length) as usize;
        if length > LONGEST {
            return Err(std::io::Error::other("a message that is too long"));
        }
        let mut message = vec![0; length];
        from.read_exact(&mut message)?;
        let ask: Value = serde_json::from_slice(&message).unwrap_or(Value::Null);
        let mut answer = store.answer(&ask);
        answer["id"] = ask["id"].clone();
        let answer = serde_json::to_vec(&answer)?;
        to.write_all(&(answer.len() as u32).to_ne_bytes())?;
        to.write_all(&answer)?;
        to.flush()?;
    }
}

/// The program as the browsers start it.
pub fn serve(identifier: &str) {
    let Some(data) = dirs::data_dir() else { return };
    let _ = talk(&Store::new(&data.join(identifier)), std::io::stdin().lock(), std::io::stdout().lock());
}

/// The folders where browsers look for such programs, each with whether it is a Firefox: only of browsers that are there.
fn browsers(home: &Path, config: &Path) -> Vec<(PathBuf, bool)> {
    let mut found = Vec::new();
    if cfg!(target_os = "macos") {
        let support = home.join("Library/Application Support");
        found.push((support.join("Mozilla"), "NativeMessagingHosts", true, support.join("Firefox")));
        for name in ["Google/Chrome", "Chromium", "BraveSoftware/Brave-Browser", "Vivaldi", "Microsoft Edge"] {
            found.push((support.join(name), "NativeMessagingHosts", false, support.join(name)));
        }
    } else {
        // Firefox keeps its profiles in either place, and looks for programs in the old one (162).
        for there in [home.join(".mozilla/firefox"), config.join("mozilla/firefox")] {
            found.push((home.join(".mozilla"), "native-messaging-hosts", true, there));
        }
        for name in ["google-chrome", "chromium", "BraveSoftware/Brave-Browser", "vivaldi", "microsoft-edge"] {
            found.push((config.join(name), "NativeMessagingHosts", false, config.join(name)));
        }
    }
    let mut folders: Vec<_> = found.into_iter().filter(|(.., sign)| sign.is_dir()).map(|(base, name, firefox, _)| (base.join(name), firefox)).collect();
    folders.dedup();
    folders
}

fn chromium_ids() -> Vec<String> {
    #[cfg(feature = "driver")]
    if let Ok(ids) = std::env::var("MITAII_CHROMIUM_IDS") {
        return ids.split(',').map(String::from).collect();
    }
    CHROMIUM_IDS.iter().map(|id| (*id).to_string()).collect()
}

fn manifest(program: &Path, firefox: bool, ids: &[String]) -> Value {
    let mut about = json!({ "name": HOST, "description": "mitaii on this computer", "path": program, "type": "stdio" });
    if firefox {
        about["allowed_extensions"] = json!([FIREFOX_ID]);
    } else {
        about["allowed_origins"] = json!(ids.iter().map(|id| format!("chrome-extension://{id}/")).collect::<Vec<_>>());
    }
    about
}

/// Tells the browsers of this program, or takes that back. Says how many were told.
fn tell_browsers(on: bool, home: &Path, config: &Path, program: &Path, ids: &[String]) -> std::io::Result<usize> {
    let mut told = 0;
    for (folder, firefox) in browsers(home, config) {
        let file = folder.join(format!("{HOST}.json"));
        if !on {
            match std::fs::remove_file(&file) {
                Err(error) if error.kind() != std::io::ErrorKind::NotFound => return Err(error),
                _ => continue,
            }
        }
        if firefox || !ids.is_empty() {
            crate::guard::write_file(&file, &serde_json::to_vec_pretty(&manifest(program, firefox, ids))?)?;
            told += 1;
        }
    }
    Ok(told)
}

/// The bridge on or off, from the learner's click. Says how many browsers know the app now.
#[tauri::command]
pub async fn bridge_set(on: bool) -> Result<usize, String> {
    if cfg!(windows) {
        return Err("not on Windows yet".into());
    }
    let (Some(home), Some(config)) = (dirs::home_dir(), dirs::config_dir()) else { return Err("no home folder".into()) };
    // An AppImage runs from a folder that is new at every start.
    let program = match std::env::var_os("APPIMAGE") {
        Some(image) => PathBuf::from(image),
        None => std::env::current_exe().map_err(|e| e.to_string())?,
    };
    tell_browsers(on, &home, &config, &program, &chromium_ids()).map_err(|e| e.to_string())
}

/// The app's own talk with the place: the same messages.
#[tauri::command]
pub async fn bridge(app: AppHandle, ask: Value) -> Result<Value, String> {
    let data = app.path().app_data_dir().map_err(|e| e.to_string())?;
    tauri::async_runtime::spawn_blocking(move || Store::new(&data).answer(&ask)).await.map_err(|e| e.to_string())
}

#[cfg(test)]
mod tests {
    use super::*;

    struct Folder(PathBuf);
    impl Folder {
        fn new(name: &str) -> Self {
            let path = std::env::temp_dir().join(format!("mitaii-bridge-{name}-{}", std::process::id()));
            let _ = std::fs::remove_dir_all(&path);
            std::fs::create_dir_all(&path).unwrap();
            Self(path)
        }
    }
    impl Drop for Folder {
        fn drop(&mut self) {
            let _ = std::fs::remove_dir_all(&self.0);
        }
    }

    fn put(store: &Store, name: &str, text: &str, create: bool) -> Value {
        store.answer(&json!({ "op": "put", "name": name, "part": "p1", "from": 0, "size": text.len(), "bytes": BASE64.encode(text), "create": create }))
    }

    #[test]
    fn files_are_written_whole_listed_read_and_removed() {
        let folder = Folder::new("files");
        let store = Store::new(&folder.0);
        assert_eq!(store.answer(&json!({ "op": "list", "dir": "ops" })), json!({ "ok": [] }));
        assert_eq!(store.answer(&json!({ "op": "get", "name": "ops/a.mts", "from": 0 })), json!({ "ok": null }));
        // In two pieces: not there before the second.
        let piece = |from: usize, bytes: &str| store.answer(&json!({ "op": "put", "name": "ops/a.mts", "part": "x", "from": from, "size": 6, "bytes": BASE64.encode(bytes) }));
        assert_eq!(piece(0, "abc"), json!({ "ok": true }));
        assert_eq!(store.answer(&json!({ "op": "list", "dir": "ops" })), json!({ "ok": [] }));
        assert_eq!(piece(3, "def"), json!({ "ok": true }));
        assert_eq!(store.answer(&json!({ "op": "list", "dir": "ops" })), json!({ "ok": [{ "name": "ops/a.mts", "size": 6 }] }));
        assert_eq!(store.answer(&json!({ "op": "get", "name": "ops/a.mts", "from": 2 })), json!({ "ok": { "size": 6, "bytes": BASE64.encode("cdef") } }));
        assert_eq!(store.answer(&json!({ "op": "remove", "name": "ops/a.mts" })), json!({ "ok": null }));
        assert_eq!(store.answer(&json!({ "op": "remove", "name": "ops/a.mts" })), json!({ "ok": null }));
        assert_eq!(piece(3, "def")["error"], "server", "a piece without the one before");
    }

    #[test]
    fn create_never_writes_over_another() {
        let folder = Folder::new("create");
        let store = Store::new(&folder.0);
        assert_eq!(put(&store, "mitaii-sync.json", "one", true), json!({ "ok": true }));
        assert_eq!(put(&store, "mitaii-sync.json", "two", true), json!({ "ok": false }));
        assert_eq!(store.answer(&json!({ "op": "get", "name": "mitaii-sync.json", "from": 0 }))["ok"]["bytes"], BASE64.encode("one"));
        assert_eq!(put(&store, "mitaii-sync.json", "two", false), json!({ "ok": true }));
        assert_eq!(std::fs::read_dir(&store.root).unwrap().count(), 1, "nothing unfinished is left");
    }

    #[test]
    fn a_name_never_leaves_the_folder() {
        let folder = Folder::new("names");
        let store = Store::new(&folder.0);
        for name in ["../x", "/etc/passwd", "ops/../../x", "", "ops//x", ".part-a", "ops/.x", "a\\b", "a/b/c/d/e", "ü"] {
            assert_eq!(store.answer(&json!({ "op": "get", "name": name, "from": 0 }))["error"], "server", "{name}");
            assert_eq!(put(&store, name, "x", false)["error"], "server", "{name}");
        }
        assert_eq!(store.answer(&json!({ "op": "put", "name": "a", "part": "../p", "from": 0, "size": 1, "bytes": "YQ==" }))["error"], "server");
        assert_eq!(store.answer(&json!({ "op": "run", "name": "a" }))["error"], "server");
        assert!(!store.root.exists());
    }

    #[test]
    fn talks_as_browsers_do() {
        let folder = Folder::new("talk");
        let frame = |v: Value| {
            let text = v.to_string();
            [(text.len() as u32).to_ne_bytes().as_slice(), text.as_bytes()].concat()
        };
        let mut said = Vec::new();
        let asked = [frame(json!({ "id": 7, "op": "hello" })), frame(json!("nonsense"))].concat();
        talk(&Store::new(&folder.0), asked.as_slice(), &mut said).unwrap();
        let first = u32::from_ne_bytes(said[..4].try_into().unwrap()) as usize;
        assert_eq!(serde_json::from_slice::<Value>(&said[4..4 + first]).unwrap(), json!({ "id": 7, "ok": { "protocol": 1 } }));
        assert!(said.len() > 4 + first, "nonsense has an answer too");
        assert!(talk(&Store::new(&folder.0), u32::MAX.to_ne_bytes().as_slice(), &mut said).is_err());
    }

    #[test]
    fn known_by_how_it_is_started() {
        let called = |args: &[&str]| called_by_browser(&args.iter().map(ToString::to_string).collect::<Vec<_>>());
        assert!(called(&["mitaii", "/home/a/.mozilla/native-messaging-hosts/io.github.umami_turtle.mitaii.json", FIREFOX_ID]));
        assert!(called(&["mitaii", "chrome-extension://abcdefghijklmnopabcdefghijklmnop/"]));
        for args in [&["mitaii"][..], &["mitaii", "--lookup", "Haus"], &["mitaii", "/a/other.json", FIREFOX_ID], &["mitaii", "/a/io.github.umami_turtle.mitaii.json", "other@example.org"]] {
            assert!(!called(args), "{args:?}");
        }
    }

    #[test]
    fn only_browsers_that_are_there_are_told_and_it_can_be_taken_back() {
        let folder = Folder::new("browsers");
        let (home, config) = (folder.0.clone(), folder.0.join(".config"));
        let program = Path::new("/usr/bin/mitaii");
        assert_eq!(tell_browsers(true, &home, &config, program, &[]).unwrap(), 0);
        let (firefox, chromium) = if cfg!(target_os = "macos") { ("Library/Application Support/Firefox", "Library/Application Support/Chromium") } else { (".config/mozilla/firefox", ".config/chromium") };
        std::fs::create_dir_all(home.join(firefox)).unwrap();
        std::fs::create_dir_all(home.join(chromium)).unwrap();
        assert_eq!(tell_browsers(true, &home, &config, program, &[]).unwrap(), 1, "no Chromium id is known");
        assert_eq!(tell_browsers(true, &home, &config, program, &["abc".into()]).unwrap(), 2);
        let files: Vec<_> = browsers(&home, &config).into_iter().map(|(f, firefox)| (f.join(format!("{HOST}.json")), firefox)).collect();
        for (file, firefox) in &files {
            let about: Value = serde_json::from_slice(&std::fs::read(file).unwrap()).unwrap();
            assert_eq!((&about["name"], &about["path"], &about["type"]), (&json!(HOST), &json!("/usr/bin/mitaii"), &json!("stdio")));
            assert_eq!(about[if *firefox { "allowed_extensions" } else { "allowed_origins" }], if *firefox { json!([FIREFOX_ID]) } else { json!(["chrome-extension://abc/"]) });
        }
        tell_browsers(false, &home, &config, program, &[]).unwrap();
        assert!(files.iter().all(|(file, _)| !file.exists()));
    }
}
