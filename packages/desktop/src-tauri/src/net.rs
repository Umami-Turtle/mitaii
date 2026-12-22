//! Requests to other sites for mitaii's pages: no CORS here, no cookies, and the addresses `guard.rs`
//! allows. The answer goes back in pieces as it arrives.

use std::collections::HashMap;
use std::sync::Mutex;
use std::time::Duration;

use futures_util::StreamExt;
use reqwest::header::{HeaderMap, HeaderName, HeaderValue};
use reqwest::redirect::Policy;
use reqwest::{Client, Method, Url};
use serde::{Deserialize, Serialize};
use tauri::ipc::{Channel, InvokeBody, InvokeResponseBody, JavaScriptChannelId, Request};
use tauri::{State, Webview};

use crate::guard::{Grants, Resolver, check_url};

const MAX_REDIRECTS: usize = 10;
/// Pieces smaller than this wait for the next one: each is a message to the page.
const PIECE: usize = 256 * 1024;

#[derive(Clone, Copy, Debug, Deserialize, PartialEq)]
#[serde(rename_all = "lowercase")]
pub enum Redirect {
    Follow,
    Error,
    Manual,
}

#[derive(Debug, Deserialize)]
pub struct NetRequest {
    pub id: String,
    pub url: String,
    pub method: String,
    pub headers: Vec<(String, String)>,
    pub redirect: Redirect,
    channel: String,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Head {
    pub status: u16,
    pub status_text: String,
    pub headers: Vec<(String, String)>,
    pub url: String,
    pub redirected: bool,
}

#[derive(Serialize)]
#[serde(rename_all = "lowercase")]
enum Part {
    Head(Head),
    End(bool),
    Error(String),
}

pub struct Net {
    grants: Grants,
    /// Follows redirects, or hands them back; through the system's proxy, or straight to a machine of the learner's.
    follow: [Client; 2],
    stay: [Client; 2],
    running: Mutex<HashMap<String, tauri::async_runtime::JoinHandle<()>>>,
}

fn client(grants: &Grants, redirect: Policy, direct: bool) -> Client {
    let builder = Client::builder()
        .dns_resolver(std::sync::Arc::new(Resolver(grants.clone())))
        .redirect(redirect)
        .connect_timeout(Duration::from_secs(20))
        .read_timeout(Duration::from_secs(120))
        .user_agent(concat!("mitaii/", env!("CARGO_PKG_VERSION")));
    let builder = if direct { builder.no_proxy() } else { builder };
    builder.build().expect("the network client")
}

/// The error in words, without the address: it may carry a key.
fn say(error: reqwest::Error) -> String {
    let error = error.without_url();
    let mut text = error.to_string();
    let mut source = std::error::Error::source(&error);
    while let Some(inner) = source {
        text = inner.to_string();
        source = inner.source();
    }
    text
}

/// Headers the connection itself decides.
fn is_ours_to_set(name: &HeaderName) -> bool {
    !matches!(name.as_str(), "host" | "content-length" | "connection" | "transfer-encoding" | "origin" | "referer" | "cookie" | "upgrade" | "te" | "accept-encoding")
        && !name.as_str().starts_with("sec-")
        && !name.as_str().starts_with("proxy-")
}

impl Net {
    pub fn new(grants: Grants) -> Self {
        let follow = || {
            let grants = grants.clone();
            Policy::custom(move |attempt| {
                if attempt.previous().len() > MAX_REDIRECTS {
                    return attempt.error("too many redirects");
                }
                match check_url(attempt.url(), &grants) {
                    Ok(()) => attempt.follow(),
                    Err(why) => attempt.error(why),
                }
            })
        };
        Self {
            follow: [client(&grants, follow(), false), client(&grants, follow(), true)],
            stay: [client(&grants, Policy::none(), false), client(&grants, Policy::none(), true)],
            grants,
            running: Mutex::default(),
        }
    }

    /// Sends a request and hands on the head, the body's pieces and nothing after an error.
    pub async fn run(&self, request: NetRequest, body: Vec<u8>, mut head: impl FnMut(Head), mut piece: impl FnMut(Vec<u8>)) -> Result<(), String> {
        let url = Url::parse(&request.url).map_err(|e| e.to_string())?;
        check_url(&url, &self.grants)?;
        let method = Method::from_bytes(request.method.as_bytes()).map_err(|e| e.to_string())?;
        let mut headers = HeaderMap::new();
        for (name, value) in &request.headers {
            let (Ok(name), Ok(value)) = (HeaderName::from_bytes(name.as_bytes()), HeaderValue::from_str(value)) else {
                return Err("a header cannot be sent".into());
            };
            if is_ours_to_set(&name) {
                headers.append(name, value);
            }
        }
        let own = usize::from(self.grants.has(url.host_str().unwrap_or("")));
        let client = &if request.redirect == Redirect::Follow { &self.follow } else { &self.stay }[own];
        let mut sent = client.request(method, url.clone()).headers(headers);
        if !body.is_empty() {
            sent = sent.body(body);
        }
        let answer = sent.send().await.map_err(say)?;
        if request.redirect == Redirect::Error && answer.status().is_redirection() {
            return Err("the address leads to another one".into());
        }
        head(Head {
            status: answer.status().as_u16(),
            status_text: answer.status().canonical_reason().unwrap_or("").into(),
            headers: answer
                .headers()
                .iter()
                .filter(|(n, _)| n.as_str() != "set-cookie")
                .filter_map(|(n, v)| Some((n.as_str().to_string(), v.to_str().ok()?.to_string())))
                .collect(),
            redirected: answer.url() != &url,
            url: answer.url().to_string(),
        });
        let mut stream = answer.bytes_stream();
        let mut kept: Vec<u8> = Vec::new();
        while let Some(next) = stream.next().await {
            kept.extend_from_slice(&next.map_err(say)?);
            if kept.len() >= PIECE {
                piece(std::mem::take(&mut kept));
            }
        }
        if !kept.is_empty() {
            piece(kept);
        }
        Ok(())
    }

    pub fn stop(&self, id: &str) {
        if let Some(task) = self.running.lock().unwrap().remove(id) {
            task.abort();
        }
    }
}

/// `net_fetch`: the request in the `mitaii-request` header, its body as the message's bytes.
#[tauri::command]
pub async fn net_fetch(webview: Webview, net: State<'_, std::sync::Arc<Net>>, request: Request<'_>) -> Result<(), String> {
    let text = request.headers().get("mitaii-request").and_then(|h| h.to_str().ok()).ok_or("no request")?;
    let text = percent_encoding::percent_decode_str(text).decode_utf8().map_err(|e| e.to_string())?;
    let wanted: NetRequest = serde_json::from_str(&text).map_err(|e| e.to_string())?;
    let body = match request.body() {
        InvokeBody::Raw(bytes) => bytes.clone(),
        InvokeBody::Json(_) => Vec::new(),
    };
    let channel: Channel<InvokeResponseBody> = wanted.channel.parse::<JavaScriptChannelId>().map_err(|_| "no channel")?.channel_on(webview);
    let id = wanted.id.clone();
    let net = net.inner().clone();
    // Registered before it can finish: a request that ends at once must not stay in the list.
    let mut running = net.running.lock().unwrap();
    let task = tauri::async_runtime::spawn({
        let (net, id) = (net.clone(), id.clone());
        async move {
            let say = |part: Part| drop(channel.send(InvokeResponseBody::Json(serde_json::to_string(&part).unwrap_or_default())));
            let result = net
                .run(wanted, body, |head| say(Part::Head(head)), |piece| drop(channel.send(InvokeResponseBody::Raw(piece))))
                .await;
            say(match result {
                Ok(()) => Part::End(true),
                Err(why) => Part::Error(why),
            });
            net.running.lock().unwrap().remove(&id);
        }
    });
    running.insert(id, task);
    Ok(())
}

#[tauri::command]
pub fn net_stop(net: State<'_, std::sync::Arc<Net>>, id: String) {
    net.stop(&id);
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::{Read, Write};
    use std::net::TcpListener;

    /// Answers every request with what `reply` makes of its text.
    fn server(reply: impl Fn(&str) -> String + Send + 'static) -> u16 {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let port = listener.local_addr().unwrap().port();
        std::thread::spawn(move || {
            for stream in listener.incoming() {
                let mut stream = stream.unwrap();
                let mut bytes = [0; 8192];
                let n = stream.read(&mut bytes).unwrap_or(0);
                let _ = stream.write_all(reply(&String::from_utf8_lossy(&bytes[..n])).as_bytes());
            }
        });
        port
    }

    fn ok(body: &str) -> String {
        format!("HTTP/1.1 200 OK\r\nContent-Length: {}\r\nX-Any: yes\r\nSet-Cookie: a=b\r\nConnection: close\r\n\r\n{body}", body.len())
    }

    fn ask(url: String, headers: &[(&str, &str)]) -> NetRequest {
        NetRequest {
            id: "1".into(),
            url,
            method: "POST".into(),
            headers: headers.iter().map(|(a, b)| (a.to_string(), b.to_string())).collect(),
            redirect: Redirect::Follow,
            channel: String::new(),
        }
    }

    fn run(net: &Net, request: NetRequest) -> Result<(Head, Vec<u8>), String> {
        let (mut head, mut body) = (None, Vec::new());
        tauri::async_runtime::block_on(net.run(request, b"hello".to_vec(), |h| head = Some(h), |mut p| body.append(&mut p)))?;
        Ok((head.unwrap(), body))
    }

    #[test]
    fn a_request_goes_out_as_asked_and_comes_back_without_cookies() {
        let port = server(ok);
        let net = Net::new(Grants::of(&["127.0.0.1"]));
        let (head, body) = run(&net, ask(format!("http://127.0.0.1:{port}/a"), &[("user-agent", "mitaii test"), ("x-key", "k"), ("cookie", "no"), ("origin", "no")])).unwrap();
        let echoed = String::from_utf8(body).unwrap().to_lowercase();
        assert_eq!((head.status, head.redirected), (200, false));
        assert!(head.headers.iter().any(|(n, _)| n == "x-any") && !head.headers.iter().any(|(n, _)| n == "set-cookie"));
        assert!(echoed.starts_with("post /a") && echoed.contains("user-agent: mitaii test") && echoed.contains("x-key: k") && echoed.ends_with("hello"));
        assert!(!echoed.contains("cookie") && !echoed.contains("origin"));
    }

    #[test]
    fn this_computer_is_closed_until_set_up_by_number_name_or_redirect() {
        let port = server(ok);
        let none = Net::new(Grants::of(&[]));
        assert!(run(&none, ask(format!("http://127.0.0.1:{port}/"), &[])).unwrap_err().contains("private network"));
        assert!(run(&none, ask(format!("http://localhost:{port}/"), &[])).unwrap_err().contains("private network"));
        // A host that is allowed sends on to one that is not.
        let from = server(move |_| format!("HTTP/1.1 302 Found\r\nLocation: http://127.0.0.1:{port}/\r\nContent-Length: 0\r\nConnection: close\r\n\r\n"));
        let named = Net::new(Grants::of(&["localhost"]));
        assert!(run(&named, ask(format!("http://localhost:{from}/"), &[])).unwrap_err().contains("private network"));
        let both = Net::new(Grants::of(&["localhost", "127.0.0.1"]));
        let (head, _) = run(&both, ask(format!("http://localhost:{from}/"), &[])).unwrap();
        assert!(head.redirected && head.url.starts_with("http://127.0.0.1"));
    }

    #[test]
    fn an_error_does_not_repeat_the_address() {
        let net = Net::new(Grants::of(&["127.0.0.1"]));
        let port = { TcpListener::bind("127.0.0.1:0").unwrap().local_addr().unwrap().port() };
        let error = run(&net, ask(format!("http://127.0.0.1:{port}/?key=secret"), &[])).unwrap_err();
        assert!(!error.contains("secret"), "{error}");
    }
}
