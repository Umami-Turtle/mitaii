//! What the learner types or pastes to watch something on a website.

use tauri::Url;

/// Schemes a window with another site may show.
pub fn is_web(url: &str) -> bool {
    ["https://", "http://"].iter().any(|s| url.get(..s.len()).is_some_and(|start| start.eq_ignore_ascii_case(s)))
}

/// A link as it is, a bare address with `https://`, anything else as a search on YouTube.
pub fn site_address(typed: &str) -> Option<Url> {
    let typed = typed.trim();
    if typed.is_empty() {
        return None;
    }
    if is_web(typed) {
        return Url::parse(typed).ok();
    }
    let host = typed.split(['/', '?', '#']).next().unwrap_or("");
    let looks_like_one = !typed.contains(char::is_whitespace)
        && host.rsplit_once('.').is_some_and(|(name, end)| !name.is_empty() && end.len() >= 2 && end.chars().all(|c| c.is_ascii_alphabetic()));
    if looks_like_one {
        return Url::parse(&format!("https://{typed}")).ok();
    }
    Url::parse_with_params("https://www.youtube.com/results", [("search_query", typed)]).ok()
}

/// Links to a video that open in the app, wherever in mitaii they are.
#[cfg(any(target_os = "linux", test))]
pub fn is_video_link(url: &str) -> bool {
    let Ok(url) = Url::parse(url) else { return false };
    if !is_web(url.as_str()) {
        return false;
    }
    let host = url.host_str().unwrap_or("").trim_start_matches("www.").trim_start_matches("m.");
    match host {
        "youtu.be" => url.path().len() > 1,
        "youtube.com" => ["/watch", "/shorts/", "/results", "/playlist", "/@", "/channel/", "/live/"].iter().any(|p| url.path().starts_with(p)),
        _ => false,
    }
}

/// Sites whose videos are copy-protected throughout. The system's web view cannot play those; the
/// learner's browser can, with the extension in it.
#[cfg(any(target_os = "linux", test))]
const PROTECTED: &[&str] =
    &["netflix.com", "disneyplus.com", "primevideo.com", "hbomax.com", "max.com", "hulu.com", "paramountplus.com", "peacocktv.com", "crunchyroll.com", "tv.apple.com", "wowtv.de"];

/// Whether a site only plays in the learner's browser.
#[cfg(any(target_os = "linux", test))]
pub fn needs_browser(url: &Url) -> bool {
    let host = url.host_str().unwrap_or("");
    PROTECTED.iter().any(|site| host.strip_suffix(site).is_some_and(|before| before.is_empty() || before.ends_with('.')))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_link_a_name_or_a_search() {
        let at = |typed| site_address(typed).map(|u| u.to_string());
        assert_eq!(at(" https://a.example/x?y#z ").as_deref(), Some("https://a.example/x?y#z"));
        assert_eq!(at("HTTPS://a.example").as_deref(), Some("https://a.example/"));
        assert_eq!(at("www.ardmediathek.de/video/1").as_deref(), Some("https://www.ardmediathek.de/video/1"));
        assert_eq!(at("easy german").as_deref(), Some("https://www.youtube.com/results?search_query=easy+german"));
        assert_eq!(at("日本語 vlog").as_deref(), Some("https://www.youtube.com/results?search_query=%E6%97%A5%E6%9C%AC%E8%AA%9E+vlog"));
        assert_eq!(at("  "), None);
        // Not addresses, whatever they look like: they are searched for.
        for odd in ["file:///etc/passwd", "javascript:alert(1)", "mitaii://localhost/start.html", "3.5", "etc."] {
            assert!(at(odd).unwrap().starts_with("https://www.youtube.com/results?"), "{odd}");
        }
    }

    #[test]
    fn only_videos_open_here() {
        for yes in ["https://www.youtube.com/watch?v=x", "https://youtu.be/x", "https://m.youtube.com/shorts/x"] {
            assert!(is_video_link(yes), "{yes}");
        }
        for no in ["https://youtu.be/", "https://www.youtube.com/t/terms", "https://youtube.com.evil.example/watch?v=x", "javascript:youtube.com/watch", "https://de.wikipedia.org/"] {
            assert!(!is_video_link(no), "{no}");
        }
    }

    #[test]
    fn protected_sites_go_to_the_browser() {
        let needs = |url| needs_browser(&Url::parse(url).unwrap());
        assert!(needs("https://www.netflix.com/watch/1") && needs("https://netflix.com/") && needs("https://tv.apple.com/de"));
        assert!(!needs("https://notnetflix.com/") && !needs("https://netflix.com.example/") && !needs("https://www.youtube.com/watch?v=x"));
    }
}
