// Starts a real browser with the extension, optionally out of sight, and
// returns a driver with the same few operations for both browsers.
import { execFileSync, spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { connect as connectRdp } from './rdp.mjs';
import { seedChromium, seedFirefox } from './widevine.mjs';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const EXTENSION = fileURLToPath(new URL('../../extension/.output/', import.meta.url));
/** The built extension: `.output/`, or the regression run's copy (lib/build.mjs). */
const built = (name) => (process.env.E2E_EXTENSION_DIR ? path.join(process.env.E2E_EXTENSION_DIR, name) : `${EXTENSION}${name}`);
const has = (cmd) => { try { execFileSync('sh', ['-c', `command -v ${cmd}`], { stdio: 'ignore' }); return true; } catch { return false; } };

/**
 * Runs a command line. With `hidden`, on Hyprland, the window opens on a
 * special workspace that is never shown, so a test does not take over the
 * screen. It floats at a fixed size there: tiled, the page would get smaller
 * with every other hidden browser. Elsewhere the window is simply visible.
 */
function start(dir, command, { hidden, env = {} }) {
  if (hidden && has('hyprctl')) {
    const script = path.join(dir, 'launch.sh');
    const exports = Object.entries(env).map(([k, v]) => `export ${k}=${v}`).join('\n');
    fs.writeFileSync(script, `#!/bin/sh\n${exports}\nexec ${command}\n`, { mode: 0o755 });
    execFileSync('hyprctl', ['dispatch', `hl.dsp.exec_cmd("${script}", { workspace = "special:mitaiitest silent", float = true, size = {1280, 900} })`], { stdio: 'ignore' });
  } else {
    spawn('sh', ['-c', command], { detached: true, stdio: 'ignore', env: { ...process.env, ...env } }).unref();
  }
}

/** Stops every browser started on this profile. The bracket keeps `pkill -f` from matching itself. */
function stop(profile) {
  try { execFileSync('pkill', ['-f', `[${profile[0]}]${profile.slice(1)}`], { stdio: 'ignore' }); } catch { /* none running */ }
}

async function until(check, what, seconds = 30) {
  for (let i = 0; i < seconds * 2; i++) {
    const value = await check().catch(() => undefined);
    if (value) return value;
    await sleep(500);
  }
  throw new Error(`${what} did not start within ${seconds} s`);
}

const body = (fn, arg) => `(${fn.toString()})(${JSON.stringify(arg ?? null)})`;

/** A browser left over from an interrupted run would answer instead of the new one. */
async function portFree(port) {
  const busy = await fetch(`http://127.0.0.1:${port}/json/version`).then(() => true, () => false);
  if (busy) throw new Error(`something already listens on port ${port}: a test browser left over from an interrupted run? Close it first.`);
}

/**
 * Options of both launchers: `drm` puts Widevine into the fresh profile (lib/widevine.mjs) so
 * copy-protected video can play; `extensions` are further unpacked extensions to load next to
 * mitaii (e.g. the DRM spy in `drm-spy/`); `args` are further Chromium switches (voices.mjs);
 * `profile` is an existing profile folder to use and keep (netflix.mjs: one the owner logged in
 * to by hand) instead of a throwaway one.
 */
export async function launchChromium({ hidden = true, port = Number(process.env.E2E_CDP_PORT || 9333), drm = false, extensions = [], args = [], profile: kept } = {}) {
  await portFree(port);
  const { default: puppeteer } = await import('puppeteer-core');
  const profile = kept ?? fs.mkdtempSync(path.join(os.tmpdir(), 'mitaii-e2e-chromium-'));
  if (kept) fs.mkdirSync(kept, { recursive: true });
  const widevine = drm ? seedChromium(profile) : undefined;
  const bin = process.env.CHROMIUM ?? 'chromium';
  const load = [built('chrome-mv3'), ...extensions].join(',');
  // E2E_NO_GPU=1: hardware acceleration off, as a learner would switch it off in the settings.
  start(profile, `${bin} --user-data-dir=${profile} --remote-debugging-port=${port} --no-first-run --no-default-browser-check ${process.env.E2E_SPEAKERS ? '' : '--mute-audio '}${process.env.E2E_NO_GPU ? '--disable-gpu ' : ''}--autoplay-policy=no-user-gesture-required --lang=en-US --window-size=1280,800 --load-extension=${load} --disable-features=DisableLoadExtensionCommandLineSwitch ${args.join(' ')} about:blank`, { hidden });
  const browser = await until(() => puppeteer.connect({ browserURL: `http://127.0.0.1:${port}`, defaultViewport: null }), 'Chromium');
  const prepared = new WeakSet();
  const focused = new WeakMap(); // W63: the session that told the page it has focus, to take it back
  const find = async (urlPart) => {
    const page = (await browser.pages()).find((p) => p.url().includes(urlPart));
    if (!page) throw new Error(`no tab matching ${urlPart}`);
    if (!prepared.has(page)) {
      prepared.add(page);
      // A window that is not on screen gets no animation frames unless told it has focus.
      const session = await page.createCDPSession();
      await session.send('Emulation.setFocusEmulationEnabled', { enabled: true });
      focused.set(page, session);
    }
    return page;
  };
  let first = (await browser.pages())[0] ?? (await browser.newPage());
  // Lead (wave 10): right after start, Chromium sometimes swaps out its first tab's frame ("Attempted to
  // use detached Frame"); go again in a fresh tab instead of failing the whole run at its first step.
  const goto = async (url) => {
    for (let attempt = 0; ; attempt++) {
      try {
        return await first.goto(url, { waitUntil: 'domcontentloaded', timeout: 60_000 });
      } catch (error) {
        if (attempt >= 3 || !/detached Frame|context was destroyed|Target closed|Session closed/i.test(String(error?.message))) throw error;
        await sleep(500);
        first = await browser.newPage();
      }
    }
  };
  return {
    name: 'chromium',
    version: await browser.version(),
    widevine,
    browser,
    goto,
    evaluate: async (urlPart, fn, arg) => (await find(urlPart)).evaluate(body(fn, arg)),
    tabs: async () => (await browser.pages()).map((p) => p.url()),
    /** W63: false: the page learns for real whether its tab is in front (told it has focus, it never counts as hidden). */
    async pretendFocus(urlPart, enabled) { const page = await find(urlPart); await focused.get(page).send('Emulation.setFocusEmulationEnabled', { enabled }); },
    /** A real mouse click at page coordinates: unlike a click from script it counts as the user's (user activation). */
    async clickAt(urlPart, x, y) { const page = await find(urlPart); await page.bringToFront(); await page.mouse.click(x, y); },
    async screenshot(urlPart, file) {
      const page = await find(urlPart);
      await page.bringToFront();
      // Capturing a window that is not on screen sometimes never returns.
      await Promise.race([page.screenshot({ path: file }), sleep(8000).then(() => { throw new Error('screenshot timed out'); })]);
    },
    async close() { await browser.disconnect(); stop(profile); await sleep(500); if (!kept) fs.rmSync(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 }); },
  };
}

const FIREFOX_PREFS = {
  'devtools.debugger.remote-enabled': true,
  'devtools.chrome.enabled': true,
  'devtools.debugger.prompt-connection': false,
  'media.autoplay.default': 0,
  'media.autoplay.blocking_policy': 0,
  'media.volume_scale': '0.0',
  'focusmanager.testmode': true,
  'browser.shell.checkDefaultBrowser': false,
  'browser.aboutwelcome.enabled': false,
  'datareporting.policy.dataSubmissionEnabled': false,
  'toolkit.telemetry.reportingpolicy.firstRun': false,
  'browser.startup.homepage_override.mstone': 'ignore',
  'intl.accept_languages': 'en-US, en',
  // Fullscreen asked for by a page without a click (media.mjs): a debugging-port evaluation is no user gesture.
  'full-screen-api.allow-trusted-requests-only': false,
  'full-screen-api.warning.timeout': 0,
  'full-screen-api.transition-duration.enter': '0 0',
  'full-screen-api.transition-duration.leave': '0 0',
  // Element fullscreen inside the window, without asking the window manager, which never answers for
  // a window kept out of sight.
  'full-screen-api.ignore-widgets': true,
  // Short of memory, Firefox unloads background tabs: the checks' helper page would vanish.
  'browser.tabs.unloadOnLowMemory': false,
};

/**
 * Firefox is driven over its developer-tools debugging port, the way Mozilla's
 * web-ext does it. The automation protocol (WebDriver BiDi) is no use here:
 * it marks the browser as automated, and YouTube then refuses to play.
 */
export async function launchFirefox({ hidden = true, port = Number(process.env.E2E_RDP_PORT || 6080), drm = false, extensions = [], profile: kept, prefs = {} } = {}) {
  const profile = kept ?? fs.mkdtempSync(path.join(os.tmpdir(), 'mitaii-e2e-firefox-'));
  if (kept) fs.mkdirSync(kept, { recursive: true });
  const seeded = drm ? seedFirefox(profile) : { prefs: {}, version: undefined };
  // E2E_NO_GPU=1: "Use hardware acceleration when available" off, and no hardware video decoding.
  const noGpu = process.env.E2E_NO_GPU ? { 'layers.acceleration.disabled': true, 'gfx.webrender.software': true, 'media.hardware-video-decoding.enabled': false, 'media.ffmpeg.vaapi.enabled': false } : {};
  fs.writeFileSync(path.join(profile, 'user.js'), Object.entries({ ...FIREFOX_PREFS, ...seeded.prefs, ...noGpu, ...prefs }).map(([k, v]) => `user_pref(${JSON.stringify(k)}, ${JSON.stringify(v)});`).join('\n'));
  const bin = process.env.FIREFOX ?? 'firefox';
  // On a hidden Wayland workspace Firefox reports the page as not visible and never starts playback; under XWayland it does.
  const env = hidden && has('hyprctl') ? { MOZ_ENABLE_WAYLAND: '0', GDK_BACKEND: 'x11' } : {};
  start(profile, `${bin} --no-remote --profile ${profile} --start-debugger-server ${port} --width 1280 --height 800 about:blank`, { hidden, env });
  const rdp = await until(() => connectRdp(port), 'Firefox');
  await rdp.installAddon(built('firefox-mv3'));
  for (const extra of extensions) await rdp.installAddon(extra);
  const tab = async (urlPart) => {
    const found = (await rdp.tabs()).find((t) => t.url.includes(urlPart));
    if (!found) throw new Error(`no tab matching ${urlPart}`);
    return found;
  };
  return {
    name: 'firefox',
    widevine: seeded.version,
    rdp,
    version: `Firefox ${(await rdp.evaluate('navigator.userAgent')).split('Firefox/')[1]}`,
    // A web page may not send itself to an extension page, so those go through the target actor.
    goto: (url) => (url.startsWith('moz-extension:') ? rdp.navigate(url) : rdp.evaluate(`(location.href = ${JSON.stringify(url)}, 1)`)).catch(() => {}),
    // `options.timeout`: how long to wait for the page's answer (ms, default 20 s).
    evaluate: async (urlPart, fn, arg, options = {}) => rdp.evaluate(body(fn, arg), { url: (await tab(urlPart)).url, ...(options.timeout && { timeout: options.timeout }) }),
    tabs: async () => (await rdp.tabs()).map((t) => t.url),
    async screenshot(urlPart, file) {
      const { browsingContextID } = await tab(urlPart);
      const reply = await rdp.request({ to: rdp.root.screenshotActor, type: 'capture', args: { browsingContextID, fullpage: false, dpr: 1, snapshotScale: 1 } });
      const data = reply.value?.data ?? reply.data;
      if (!data) throw new Error('Firefox returned no screenshot');
      fs.writeFileSync(file, Buffer.from(data.split(',')[1], 'base64'));
    },
    async close() { rdp.close(); stop(profile); if (!kept) fs.rmSync(profile, { recursive: true, force: true }); },
  };
}
