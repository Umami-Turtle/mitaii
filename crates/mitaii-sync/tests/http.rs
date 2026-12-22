//! The server over real connections, as a browser speaks to it.

use std::io::{Read, Write};
use std::net::{SocketAddr, TcpStream};
use std::path::PathBuf;

use mitaii_sync::{server, store::Store};

fn folder(name: &str) -> PathBuf {
    let dir = std::env::temp_dir().join(format!("mitaii-sync-http-{name}-{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&dir);
    dir
}

/// One request on a connection of its own: the status and the body.
fn ask(at: SocketAddr, method: &str, path: &str, token: &str, more: &str, body: &[u8]) -> (u16, Vec<u8>) {
    let mut c = TcpStream::connect(at).unwrap();
    write!(c, "{method} {path} HTTP/1.1\r\nHost: x\r\nConnection: close\r\nAuthorization: Bearer {token}\r\n{more}Content-Length: {}\r\n\r\n", body.len()).unwrap();
    c.write_all(body).unwrap();
    let mut all = Vec::new();
    c.read_to_end(&mut all).unwrap();
    let end = all.windows(4).position(|w| w == b"\r\n\r\n").unwrap();
    let head = String::from_utf8_lossy(&all[..end]).into_owned();
    (head.split(' ').nth(1).unwrap().parse().unwrap(), all[end + 4..].to_vec())
}

#[test]
fn keeps_files_for_who_has_the_token() {
    let dir = folder("files");
    let token = Store::open(&dir).unwrap().add_user("ada").unwrap();
    let s = server::start(dir.clone(), "127.0.0.1:0", Some(2_000_000)).unwrap();
    let at = s.address;
    assert!(at.ip().is_loopback());
    let bytes: Vec<u8> = (0..=255u8).cycle().take(1_000_000).collect();

    assert_eq!(ask(at, "GET", "/v1/list/ops", "wrong", "", b"").0, 401);
    assert_eq!(ask(at, "PUT", "/v1/file/ops/a.mts", "", "", b"x").0, 401);
    assert_eq!(ask(at, "GET", "/v1/file/ops/a.mts", &token, "", b"").0, 404);
    assert_eq!(ask(at, "PUT", "/v1/file/ops/a.mts", &token, "If-None-Match: *\r\n", &bytes).0, 201);
    assert_eq!(ask(at, "PUT", "/v1/file/ops/a.mts", &token, "If-None-Match: *\r\n", b"other").0, 412);
    let (status, back) = ask(at, "GET", "/v1/file/ops/a.mts", &token, "", b"");
    assert!(status == 200 && back == bytes, "{status}, {} bytes", back.len());
    let (status, list) = ask(at, "GET", "/v1/list/ops", &token, "", b"");
    assert_eq!((status, String::from_utf8(list).unwrap().as_str()), (200, r#"{"files":[{"name":"ops/a.mts","size":1000000}]}"#));
    assert_eq!(ask(at, "PUT", "/v1/file/ops/b.mts", &token, "", &vec![0; 1_500_000]).0, 507);
    assert_eq!(ask(at, "GET", "/v1/file/../users", &token, "", b"").0, 400);
    assert_eq!(ask(at, "POST", "/v1/file/ops/a.mts", &token, "", b"").0, 405);
    assert_eq!(ask(at, "DELETE", "/v1/file/ops/a.mts", &token, "", b"").0, 204);
    assert_eq!(ask(at, "DELETE", "/v1/file/ops/a.mts", &token, "", b"").0, 404);
    s.stop();
    let _ = std::fs::remove_dir_all(dir);
}

#[test]
fn a_file_that_does_not_come_whole_is_not_kept() {
    let dir = folder("cut");
    let token = Store::open(&dir).unwrap().add_user("ada").unwrap();
    let s = server::start(dir.clone(), "127.0.0.1:0", None).unwrap();
    let mut c = TcpStream::connect(s.address).unwrap();
    write!(c, "PUT /v1/file/ops/a.mts HTTP/1.1\r\nHost: x\r\nAuthorization: Bearer {token}\r\nContent-Length: 1000\r\n\r\nhalf of it").unwrap();
    c.shutdown(std::net::Shutdown::Write).unwrap();
    let mut answer = Vec::new();
    let _ = c.read_to_end(&mut answer);
    assert_eq!(ask(s.address, "GET", "/v1/file/ops/a.mts", &token, "", b"").0, 404);
    s.stop();
    let _ = std::fs::remove_dir_all(dir);
}

#[test]
fn of_many_that_make_the_same_file_one_does() {
    let dir = folder("race");
    let token = Store::open(&dir).unwrap().add_user("ada").unwrap();
    let s = server::start(dir.clone(), "127.0.0.1:0", None).unwrap();
    let at = s.address;
    let made: Vec<u16> = std::thread::scope(|scope| {
        let all: Vec<_> = (0..12u8).map(|n| { let token = &token; scope.spawn(move || ask(at, "PUT", "/v1/file/mitaii-sync.json", token, "If-None-Match: *\r\n", &[n; 100]).0) }).collect();
        all.into_iter().map(|t| t.join().unwrap()).collect()
    });
    assert_eq!(made.iter().filter(|s| **s == 201).count(), 1);
    assert_eq!(made.iter().filter(|s| **s == 412).count(), 11);
    s.stop();
    let _ = std::fs::remove_dir_all(dir);
}
