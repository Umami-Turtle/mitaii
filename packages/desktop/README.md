# mitaii as a desktop app

The browser extension's own pages in windows of the system's web view (Tauri 2), with a stand-in for what a browser
gives an extension. How it is put together and why: [docs/architecture.md](../../docs/architecture.md), "The desktop app".

| Folder | What it is |
|---|---|
| `src-tauri/src` | the program: windows, menus, requests, other sites' windows, dropped files, global keys, the screen's picture, the bridge |
| `web/browser` | the stand-in for `browser.*`, put into each page before its first script |
| `web/start`, `lookup`, `anywhere`, `screen` | the app's own pages: start, small lookup window, its settings, the picture of the screen |
| `web/desktop` | the hidden background page, which runs the extension's background script |
| `scripts` | `build-web.ts` puts the pages together, `package.ts` makes the Linux package |
| `test` | checks that drive the built app on a hidden display |

## Building

Needed on Linux: WebKitGTK 4.1 with its development files, Rust, bun, and the engine (`bun run engine` in the root).

```sh
cd packages/desktop
bun scripts/build-web.ts --packs      # target/desktop-app: the pages, here with the language packs inside
./cargo.sh build                      # target/desktop/debug/mitaii
MITAII_APP_DIR=../../target/desktop-app ../../target/desktop/debug/mitaii
```

`cargo.sh` keeps to `target/desktop` and three jobs. Leave `--packs` out for what a learner gets: packs are then downloaded
on first use.

**Videos and sound** come from GStreamer. Without `gst-plugins-good` (Debian: `gstreamer1.0-plugins-good`) nothing plays and the
start page says so; `gst-libav` adds more kinds of video. Learners need not know: the packages for Arch, Debian/Ubuntu and
Fedora ask for the plugins, so they are installed along with mitaii, and the AppImage has them inside. Only the plain archive
and a program built by hand leave it to you.

## Packages

```sh
bun scripts/package.ts                # target/desktop-package: mitaii-<version>-linux-x86_64.tar.zst and a PKGBUILD
cd ../../target/desktop-package && makepkg -si      # Arch Linux and its relatives
```

Anywhere else, unpack the archive and start `usr/bin/mitaii`: it finds its pages beside itself. The version is in `package.json`,
`src-tauri/Cargo.toml` and nowhere else; the script stops when the two differ. The GitHub workflow "Desktop app" builds
the same for Linux, Windows and macOS, started by hand; nothing is signed or published.

## Looking things up from other programs

The app can ask the desktop for two keys (the menu "mitaii" → "In other programs…"). Where the desktop has no such portal, or for another key,
give a key one of these commands:

```sh
mitaii --lookup            # the selected text; or  mitaii --lookup "some text"
mitaii --read-screen       # a picture of the screen, with its text readable
```

In Hyprland's `hyprland.lua` (0.57), for example: `hl.bind("SUPER + SHIFT + D", hl.dsp.exec_cmd("mitaii --lookup"))`.

## The browser and the app together

Chosen by the learner on both sides, under Settings → Your data → "Sync with your other devices". The app then writes one small
file for each browser it finds, which tells that browser how to start `mitaii` for the extension, and deletes them when it is
switched off. The app need not be running. **Before Chromium browsers can do this**, the extension's id in the Chrome Web Store (and
Edge Add-ons) must be put into `CHROMIUM_IDS` in `src-tauri/src/bridge.rs`: those browsers want to be told exactly which extension
may call. Firefox's id is fixed and there already. On Windows this is not built (it needs the registry).

## Tests

```sh
bunx vitest run && bunx tsc --noEmit
./cargo.sh test --features driver
./cargo.sh build --features driver    # the program the checks below drive; never what is packed
node test/app.mjs                     # starting, windows, storage, requests, one at a time
node test/sites.mjs                   # websites in windows of their own, and that they cannot reach the app
node test/anywhere.mjs                # selected text from other programs
node test/screen.mjs                  # reading the screen (downloads the 23 MB reader once)
node test/formats.mjs                 # which video files this computer plays
```

They need a hidden X display (`target/wave15/xvfb/root/usr/bin/Xvfb`, or `Xvfb` from the system) and start their own D-Bus session
with a portal of their own, so nothing appears on, or asks at, the real screen. Each takes `--only <step>`. The bridge is checked in
real browsers: `packages/e2e/slot.sh wave14-bridge <chromium|firefox>`.
