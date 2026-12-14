// Widevine for the test browsers. Copy-protected video (DRM) plays only when the browser has Google's
// Widevine module, which neither a fresh Chromium profile nor a fresh Firefox profile has: Chromium's
// component updater fetches it some minutes after start, Firefox downloads it once DRM is turned on.
// To make DRM checks quick and repeatable, a copy already on this machine (left by the learner's own
// Chromium, Firefox, or another Chromium-based app) is placed into the test profile. Without one,
// Firefox is still told to download it, and Chromium is left to its component updater.
//
// The module is not redistributed: it is copied from this machine into a throwaway profile.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const HOME = os.homedir();
const UID = process.getuid?.() ?? 1000;

/** Directories that may hold Widevine, newest layouts first. `WIDEVINE_DIR` (a version folder) wins. */
function candidates() {
  const dirs = [];
  const glob = (parent, sub) => {
    try { for (const name of fs.readdirSync(parent)) dirs.push(path.join(parent, name, sub)); } catch { /* absent */ }
  };
  // Chromium layout: WidevineCdm/<version>/{manifest.json,_platform_specific/linux_x64/libwidevinecdm.so}
  dirs.push(path.join(HOME, '.config/chromium/WidevineCdm'), path.join(HOME, '.config/google-chrome/WidevineCdm'));
  glob(`/run/user/${UID}/psd`, 'WidevineCdm'); // profile-sync-daemon keeps the real profile in RAM
  glob(path.join(HOME, '.config'), 'WidevineCdm');
  // Firefox layout: <profile>/gmp-widevinecdm/<version>/{manifest.json,libwidevinecdm.so}
  glob(path.join(HOME, '.mozilla/firefox'), 'gmp-widevinecdm');
  glob(path.join(HOME, '.config/mozilla/firefox'), 'gmp-widevinecdm');
  return dirs;
}

/** The Widevine module on this machine: `{ version, so, manifest }`, or undefined. */
export function findWidevine() {
  const fromEnv = process.env.WIDEVINE_DIR;
  const tryVersionDir = (dir) => {
    const manifest = path.join(dir, 'manifest.json');
    const so = [path.join(dir, '_platform_specific/linux_x64/libwidevinecdm.so'), path.join(dir, 'libwidevinecdm.so')].find((f) => fs.existsSync(f));
    if (!so || !fs.existsSync(manifest)) return undefined;
    try {
      const { version } = JSON.parse(fs.readFileSync(manifest, 'utf8'));
      return version ? { version, so, manifest } : undefined;
    } catch { return undefined; }
  };
  if (fromEnv) return tryVersionDir(fromEnv);
  const found = [];
  for (const parent of candidates()) {
    let names = [];
    try { names = fs.readdirSync(parent); } catch { continue; }
    for (const name of names) {
      const hit = /^\d+(\.\d+)+$/.test(name) && tryVersionDir(path.join(parent, name));
      if (hit) found.push(hit);
    }
  }
  const newer = (a, b) => { const x = a.split('.').map(Number), y = b.split('.').map(Number); for (let i = 0; i < Math.max(x.length, y.length); i++) if ((x[i] ?? 0) !== (y[i] ?? 0)) return (x[i] ?? 0) - (y[i] ?? 0); return 0; };
  return found.sort((a, b) => newer(b.version, a.version))[0];
}

/** Puts Widevine into a fresh Chromium user-data dir, as its component updater would. */
export function seedChromium(profile, cdm = findWidevine()) {
  if (!cdm) return undefined;
  const dir = path.join(profile, 'WidevineCdm', cdm.version);
  fs.mkdirSync(path.join(dir, '_platform_specific/linux_x64'), { recursive: true });
  fs.copyFileSync(cdm.manifest, path.join(dir, 'manifest.json'));
  fs.copyFileSync(cdm.so, path.join(dir, '_platform_specific/linux_x64/libwidevinecdm.so'));
  // Chromium reads this hint at start-up to find a component-updated module (Linux only).
  fs.writeFileSync(path.join(profile, 'WidevineCdm', 'latest-component-updated-widevine-cdm'), JSON.stringify({ Path: dir }));
  return cdm.version;
}

/**
 * Turns DRM on in a fresh Firefox profile and, when a copy is found, installs Widevine into it as
 * Firefox's plugin manager would. Returns the prefs to add to `user.js` and the version placed.
 */
export function seedFirefox(profile, cdm = findWidevine()) {
  const prefs = {
    // DRM on, without the "play DRM-controlled content?" bar.
    'media.eme.enabled': true,
    'media.gmp-widevinecdm.visible': true,
    'media.gmp-widevinecdm.enabled': true,
    'media.gmp-manager.updateEnabled': true,
    'browser.eme.ui.enabled': true,
  };
  if (!cdm) return { prefs, version: undefined };
  const dir = path.join(profile, 'gmp-widevinecdm', cdm.version);
  fs.mkdirSync(dir, { recursive: true });
  fs.copyFileSync(cdm.manifest, path.join(dir, 'manifest.json'));
  fs.copyFileSync(cdm.so, path.join(dir, 'libwidevinecdm.so'));
  const now = Math.floor(Date.now() / 1000);
  Object.assign(prefs, {
    'media.gmp-widevinecdm.version': cdm.version,
    'media.gmp-widevinecdm.abi': 'x86_64-gcc3',
    'media.gmp-widevinecdm.lastUpdate': now,
    'media.gmp-widevinecdm.lastInstallStart': now,
    // Not every start-up: the copy placed here is what the test uses.
    'media.gmp-manager.lastCheck': now,
  });
  return { prefs, version: cdm.version };
}
