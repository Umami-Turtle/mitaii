/// Every command is refused unless a capability allows it for the window that calls
/// (capabilities/pages.json allows them for mitaii's own pages only).
const COMMANDS: &[&str] = &[
    "windows",
    "open_window",
    "open_external",
    "navigate",
    "focus_window",
    "close_window",
    "grants",
    "grant",
    "revoke",
    "net_fetch",
    "net_stop",
    "menu_texts",
    "open_site",
    "site_answer",
    "site_tell",
    "anywhere_start",
    "anywhere_state",
    "anywhere_set",
    "lookup_text",
    "follow_clipboard",
    "screen_picture",
    "pointer",
    "take_drop",
    "bridge",
    "bridge_set",
];

fn main() {
    tauri_build::try_build(
        tauri_build::Attributes::new().app_manifest(tauri_build::AppManifest::new().commands(COMMANDS)),
    )
    .expect("tauri-build");
}
