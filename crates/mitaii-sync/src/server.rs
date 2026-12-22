//! The requests: `GET /v1/list/<folder>`, and `GET`, `PUT` and `DELETE /v1/file/<name>`, each with
//! `Authorization: Bearer <token>`.

use std::io::Read;
use std::net::SocketAddr;
use std::path::PathBuf;
use std::sync::Arc;
use std::thread::JoinHandle;

use tiny_http::{Header, Method, Request, Response, Server};

use crate::store::{Put, Store};

/// One file at most: the browser sends none larger than 100 MiB, and encryption and gzip add a little.
pub const MAX_FILE: u64 = 110 * 1024 * 1024;
const WORKERS: usize = 4;

pub struct Running {
    pub address: SocketAddr,
    server: Arc<Server>,
    workers: Vec<JoinHandle<()>>,
}

impl Running {
    /// Waits for as long as the server runs.
    pub fn wait(self) {
        for worker in self.workers {
            let _ = worker.join();
        }
    }

    pub fn stop(self) {
        for _ in &self.workers {
            self.server.unblock();
        }
        self.wait();
    }
}

/// Starts answering at an address. Every worker has a connection to the database of its own.
pub fn start(dir: PathBuf, listen: &str, quota: Option<u64>) -> Result<Running, String> {
    let stores = (0..WORKERS).map(|_| Store::open(&dir)).collect::<Result<Vec<_>, _>>().map_err(|e| e.to_string())?;
    let server = Arc::new(Server::http(listen).map_err(|e| format!("cannot listen at {listen}: {e}"))?);
    let address = server.server_addr().to_ip().ok_or("not an internet address")?;
    let workers = stores
        .into_iter()
        .map(|mut store| {
            let server = Arc::clone(&server);
            std::thread::spawn(move || {
                while let Ok(mut request) = server.recv() {
                    let answer = answer(&mut store, &mut request, quota);
                    let _ = request.respond(answer);
                }
            })
        })
        .collect();
    Ok(Running { address, server, workers })
}

type Answer = Response<std::io::Cursor<Vec<u8>>>;

fn with(status: u16, kind: &str, body: Vec<u8>) -> Answer {
    // Always with its length, however long: a browser then notices an answer that was cut short.
    let mut response = Response::from_data(body).with_status_code(status).with_chunked_threshold(usize::MAX);
    for (name, value) in [("Content-Type", kind), ("Cache-Control", "no-store"), ("X-Content-Type-Options", "nosniff")] {
        if let Ok(header) = Header::from_bytes(name, value) {
            response.add_header(header);
        }
    }
    response
}

fn say(status: u16, text: &str) -> Answer {
    with(status, "text/plain; charset=utf-8", text.as_bytes().to_vec())
}

/// A name of at most three parts of plain characters; none starts with a dot.
pub fn is_name(name: &str) -> bool {
    let parts: Vec<&str> = name.split('/').collect();
    parts.len() <= 3 && parts.iter().all(|p| !p.is_empty() && p.len() <= 128 && !p.starts_with('.') && p.bytes().all(|b| b.is_ascii_alphanumeric() || matches!(b, b'.' | b'-' | b'_')))
}

fn header<'a>(request: &'a Request, name: &str) -> Option<&'a str> {
    request.headers().iter().find(|h| h.field.as_str().as_str().eq_ignore_ascii_case(name)).map(|h| h.value.as_str())
}

fn answer(store: &mut Store, request: &mut Request, quota: Option<u64>) -> Answer {
    match handle(store, request, quota) {
        Ok(answer) => answer,
        Err(error) => {
            eprintln!("mitaii-sync: {error}");
            say(500, "The server could not do that; it said why where it runs.")
        }
    }
}

fn handle(store: &mut Store, request: &mut Request, quota: Option<u64>) -> crate::store::Result<Answer> {
    let url = request.url().split(['?', '#']).next().unwrap_or("").to_owned();
    if url == "/" && *request.method() == Method::Get {
        return Ok(say(200, "mitaii-sync is running. Type this address and your token into mitaii: Settings, Your data."));
    }
    let Some(path) = url.strip_prefix("/v1/") else { return Ok(say(404, "Not here.")) };
    let token = header(request, "Authorization").and_then(|v| v.strip_prefix("Bearer ")).map(str::trim);
    let user = match token {
        Some(token) if !token.is_empty() => store.user_of(token)?,
        _ => None,
    };
    let Some(user) = user else { return Ok(say(401, "The token is missing or wrong.")) };
    let Some((what, name)) = path.split_once('/') else { return Ok(say(404, "Not here.")) };
    if !is_name(name) {
        return Ok(say(400, "Not a name for a file here."));
    }
    Ok(match (what, request.method()) {
        ("list", Method::Get) => {
            let files: Vec<_> = store.list(user, name)?.into_iter().map(|f| serde_json::json!({ "name": f.name, "size": f.size })).collect();
            with(200, "application/json", serde_json::json!({ "files": files }).to_string().into_bytes())
        }
        ("file", Method::Get) => match store.get(user, name)? {
            Some(body) => with(200, "application/octet-stream", body),
            None => say(404, "No such file."),
        },
        ("file", Method::Put) => {
            let Some(length) = request.body_length().map(|n| n as u64) else { return Ok(say(411, "How long is it?")) };
            if length > MAX_FILE {
                return Ok(say(413, "Too large."));
            }
            let create = header(request, "If-None-Match") == Some("*");
            let mut body = Vec::new();
            let read = request.as_reader().take(MAX_FILE + 1).read_to_end(&mut body);
            // A connection lost in the middle: what came is not the file.
            if read.is_err() || body.len() as u64 != length {
                return Ok(say(400, "The file did not come whole."));
            }
            match store.put(user, name, &body, create, quota)? {
                Put::Written => say(201, ""),
                Put::Exists => say(412, "There is one already."),
                Put::Full => say(507, "No space left for this user."),
            }
        }
        ("file", Method::Delete) => match store.remove(user, name)? {
            true => with(204, "text/plain", Vec::new()),
            false => say(404, "No such file."),
        },
        ("list" | "file", _) => say(405, "Not like that."),
        _ => say(404, "Not here."),
    })
}

#[cfg(test)]
mod tests {
    use super::is_name;

    #[test]
    fn names_stay_inside() {
        for good in ["mitaii-sync.json", "ops/abcdefgh-00000001-00000002.mts", "media/ab/abcdef", "ops"] {
            assert!(is_name(good), "{good}");
        }
        for bad in ["", "/", "../x", "ops/../x", "ops//x", "a/b/c/d", ".hidden", "ops/%2e%2e", "ops/ä", "ops/a b", "ops/a\\b"] {
            assert!(!is_name(bad), "{bad}");
        }
    }
}
