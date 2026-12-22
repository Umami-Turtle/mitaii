//! Serves mitaii's own pages at `mitaii://localhost/…` (`http://mitaii.localhost/…` on Windows) from
//! the folder the web build wrote (scripts/build-web.ts).

use std::path::{Component, Path, PathBuf};

use tauri::http::{Response, StatusCode, header};

pub const SCHEME: &str = "mitaii";

/// The pages' address, without a slash at the end.
pub const BASE: &str = if cfg!(windows) { "http://mitaii.localhost" } else { "mitaii://localhost" };

/// Scripts only from the app itself: no inline ones, none from elsewhere. Requests to other sites do not
/// go out from the page at all but through `net.rs`; pictures and sound may load from the web, as in the
/// extension's pages (a book's pictures, a dictionary's recordings).
pub const CSP: &str = "default-src 'none'; \
    script-src 'self' 'wasm-unsafe-eval'; \
    worker-src 'self' blob:; \
    style-src 'self' 'unsafe-inline'; \
    font-src 'self' data: blob:; \
    img-src 'self' data: blob: https: http:; \
    media-src 'self' data: blob: https: http:; \
    connect-src 'self' data: blob: ipc: http://ipc.localhost; \
    frame-src 'none'; frame-ancestors 'none'; object-src 'none'; base-uri 'self'; form-action 'none'";

/// Without the system's media plugins nothing may be played: the page would crash (media.rs).
fn csp(plays: bool) -> String {
    if plays { CSP.into() } else { CSP.replace("media-src 'self' data: blob: https: http:", "media-src 'none'") }
}

/// Whether an address is one of mitaii's own pages.
pub fn is_own(url: &str) -> bool {
    url.strip_prefix(BASE).is_some_and(|rest| rest.is_empty() || rest.starts_with(['/', '?', '#']))
}

/// Windows that show mitaii's pages. Every other one shows somebody else's site.
pub fn is_own_window(label: &str) -> bool {
    label == "background" || label.starts_with("page-")
}

fn mime(path: &Path) -> &'static str {
    match path.extension().and_then(|e| e.to_str()).unwrap_or("") {
        "html" => "text/html; charset=utf-8",
        "js" | "mjs" => "text/javascript; charset=utf-8",
        "css" => "text/css; charset=utf-8",
        "json" => "application/json; charset=utf-8",
        "wasm" => "application/wasm",
        "png" => "image/png",
        "svg" => "image/svg+xml",
        "woff2" => "font/woff2",
        _ => "application/octet-stream",
    }
}

/// The file an address stands for: always below `root`.
pub fn file_of(root: &Path, path: &str) -> Option<PathBuf> {
    let path = percent_encoding::percent_decode_str(path).decode_utf8().ok()?;
    let path = Path::new(path.trim_start_matches('/'));
    let plain = path.components().all(|c| matches!(c, Component::Normal(_)));
    (plain && path.components().next().is_some()).then(|| root.join(path))
}

pub fn respond(root: &Path, window: &str, path: &str) -> Response<Vec<u8>> {
    let empty = |status: StatusCode| Response::builder().status(status).body(Vec::new()).unwrap();
    if !is_own_window(window) {
        return empty(StatusCode::FORBIDDEN);
    }
    let Some(file) = file_of(root, path) else { return empty(StatusCode::NOT_FOUND) };
    match std::fs::read(&file) {
        Ok(body) => Response::builder()
            .header(header::CONTENT_TYPE, mime(&file))
            .header(header::CONTENT_SECURITY_POLICY, csp(crate::media::missing().is_none()))
            .header(header::X_CONTENT_TYPE_OPTIONS, "nosniff")
            .header(header::CACHE_CONTROL, "no-cache")
            .body(body)
            .unwrap(),
        Err(_) => empty(StatusCode::NOT_FOUND),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_path_never_leaves_the_folder() {
        let root = Path::new("/app");
        assert_eq!(file_of(root, "/packs/de/x%20y.bin"), Some(PathBuf::from("/app/packs/de/x y.bin")));
        for path in ["/", "", "/../etc/passwd", "/a/../../b", "/%2e%2e/etc/passwd", "/a/%2e%2e%2f%2e%2e/b", "/%ff"] {
            assert_eq!(file_of(root, path), None, "{path}");
        }
        // Slashes in front do not make it a path of the system's.
        assert_eq!(file_of(root, "//etc/passwd"), Some(PathBuf::from("/app/etc/passwd")));
    }

    #[test]
    fn only_our_own_address_is_ours() {
        assert!(is_own(&format!("{BASE}/reader.html?x#y")) && is_own(BASE));
        for url in ["https://example.org/", &format!("{BASE}.evil.example/"), "about:blank", "mitaii.localhost"] {
            assert!(!is_own(url), "{url}");
        }
    }

    #[test]
    fn nothing_plays_where_playing_would_crash() {
        assert!(csp(true).contains("media-src 'self'") && !csp(true).contains("media-src 'none'"));
        assert!(csp(false).contains("media-src 'none'") && !csp(false).contains("media-src 'self'"));
    }

    #[test]
    fn a_window_with_another_site_gets_nothing() {
        let root = std::env::temp_dir().join(format!("mitaii-pages-{}", std::process::id()));
        std::fs::create_dir_all(&root).unwrap();
        std::fs::write(root.join("a.js"), "1").unwrap();
        assert_eq!(respond(&root, "site-3", "/a.js").status(), 403);
        assert_eq!(respond(&root, "page-3", "/b.js").status(), 404);
        let ok = respond(&root, "page-3", "/a.js");
        assert_eq!((ok.status().as_u16(), ok.body().as_slice()), (200, b"1".as_slice()));
        assert!(ok.headers()[header::CONTENT_SECURITY_POLICY].to_str().unwrap().contains("script-src 'self'"));
        std::fs::remove_dir_all(root).unwrap();
    }
}
