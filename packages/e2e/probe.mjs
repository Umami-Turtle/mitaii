// Open a real page with every host granted and report what mitaii sees in each frame:
// videos, the overlay, the session's tracks and message. For diagnosing sites that do not work.
//
//   node probe.mjs <url> [--browser chromium|firefox] [--seconds 25] [--click "<css selector>"] [--tap x,y] [--tap-text regex] [--visible] [--shot file.png]
//
// Every run also loads the DRM spy (drm-spy/), which reports per frame which copy-protection key
// systems the page asked for and got, whether a licence arrived, the videos and their text tracks,
// subtitle-like requests, and whether a frame reads back through a canvas (protected video is often
// black). Widevine is put into the test profile (lib/widevine.mjs) unless `--no-drm`.
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { launchChromium, launchFirefox } from './lib/browsers.mjs';

const args = process.argv.slice(2);
const flag = (name, fallback) => { const i = args.indexOf(`--${name}`); return i < 0 ? fallback : args[i + 1]; };
const url = args[0];
const browserName = flag('browser', 'chromium');
if (!url?.startsWith('http') || !['chromium', 'firefox'].includes(browserName)) { console.error('usage: node probe.mjs <url> [--browser chromium|firefox] [--seconds n] [--click selector] [--visible] [--shot file] [--no-drm]'); process.exit(2); }
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const EXTENSION = fileURLToPath(new URL('../extension/', import.meta.url));
const SPY = fileURLToPath(new URL('./drm-spy/', import.meta.url));
if (!args.includes('--no-build')) {
  execFileSync('bunx', ['wxt', 'build', ...(browserName === 'firefox' ? ['-b', 'firefox'] : [])], { cwd: EXTENSION, stdio: 'ignore', env: { ...process.env, WXT_DEFAULT_TARGET: flag('lang', 'ja'), ...(args.includes('--no-grant') ? {} : { WXT_E2E_ALL_SITES: '1' }) } });
}
const launchOptions = { hidden: !args.includes('--visible'), drm: !args.includes('--no-drm'), extensions: [SPY] };

/** Prints the DRM spy's report: one block per frame that has a video, asked for a key system, or fetched subtitles. */
function printSpy(spy) {
  if (!spy?.frames) { console.log('\nDRM spy: no report (the helper extension did not run in the top frame)'); return; }
  for (const f of Object.values(spy.frames)) {
    if (!f.videos.length && !f.keySystems.length && !f.subtitles.length && !f.overlay) continue;
    console.log(`\nspy ${f.url}`);
    if (f.keySystems.length) console.log(`  key systems: ${f.keySystems.map((k) => `${k.keySystem}${k.robustness.length ? ` [${k.robustness.join(',')}]` : ''} → ${k.result}`).join('; ')}`);
    if (f.events.length) console.log(`  events: ${f.events.slice(0, 12).join(' | ')}`);
    for (const v of f.videos) console.log(`  video ${v.w}x${v.h} t=${v.t} ${v.paused ? 'paused' : 'playing'} ready=${v.readyState} protected=${v.protected} error=${v.error} poster=${v.poster} frame: ${v.frame} tracks=[${v.tracks.join(', ')}] ${v.src}`);
    if (f.subtitles.length) console.log(`  subtitle requests:\n    ${f.subtitles.join('\n    ')}`);
    if (f.manifests.length) console.log(`  manifests:\n    ${f.manifests.slice(0, 6).join('\n    ')}`);
    console.log(`  mitaii overlay: ${f.overlay ? JSON.stringify(f.overlay) : 'none'}`);
  }
}

if (browserName === 'firefox') {
  // Firefox is driven over its debugging port (see lib/browsers.mjs): the top frame is reachable, and
  // the spy collects what every frame saw there. No real clicks: players are nudged from script.
  const b = await launchFirefox(launchOptions);
  try {
    console.log(`${b.version}, Widevine ${b.widevine ?? 'not on this machine: Firefox downloads it'}`);
    await sleep(3000);
    await b.goto(url);
    await sleep(8000);
    const page = new URL(url).hostname;
    const click = flag('click');
    if (click) for (const sel of click.split('||')) {
      console.log(`click ${sel}:`, await b.evaluate(page, (s) => { const el = document.querySelector(s); el?.click(); return !!el; }, sel).catch((e) => e.message));
      await sleep(2500);
    }
    const startScript = flag('start');
    if (startScript) await b.evaluate(page, (s) => { (0, eval)(s); return 1; }, startScript).catch((e) => console.log('start:', e.message));
    const seconds = Number(flag('seconds', 25));
    for (let t = 0; t < seconds; t += 5) {
      await sleep(5000);
      await b.evaluate(page, () => { document.querySelectorAll('video').forEach((v) => { v.muted = true; v.play?.().catch(() => {}); }); return 1; }).catch(() => {});
    }
    const run = flag('eval');
    if (run) console.log('eval:', await b.evaluate(page, (s) => (0, eval)(s), run).then((v) => JSON.stringify(v)?.slice(0, 2000)).catch((e) => `error ${e.message.slice(0, 80)}`));
    console.log('tabs:', (await b.tabs()).join(' | '));
    printSpy(await b.evaluate(page, () => window.__e2eDrm ?? null).catch((e) => ({ error: e.message })));
    const shot = flag('shot');
    if (shot) await b.screenshot(page, shot).catch((e) => console.log('shot:', e.message));
  } finally {
    await b.close();
  }
  process.exit(0);
}

const b = await launchChromium(launchOptions);
const browser = b.browser;
try {
console.log(`${b.version}, Widevine ${b.widevine ?? 'not on this machine: the component updater may fetch it later'}`);
const page = (await browser.pages())[0];
// --sites a.com,b.org: turn on only these sites (every host stays granted), as a learner would.
const only = flag('sites');
// An unpacked extension's id is derived from its folder: SHA-256 of the path, hex digits as a–p.
const { createHash } = await import('node:crypto');
const id = [...createHash('sha256').update(`${EXTENSION}.output/chrome-mv3`).digest('hex').slice(0, 32)].map((c) => String.fromCharCode(97 + parseInt(c, 16))).join('');
if (only !== undefined) {
  await new Promise((r) => setTimeout(r, 1500)); // after the install-time migration
  // An extension page can write the extension's storage.
  const ext = await browser.newPage();
  await ext.goto(`chrome-extension://${id}/popup.html`);
  await ext.evaluate((hosts) => chrome.storage.local.set({ sites: { hosts, all: false } }), only.split(',').filter(Boolean));
  await ext.close();
  await page.bringToFront();
  console.log(`sites turned on: ${only || '(none)'}`);
}
await (await page.createCDPSession()).send('Emulation.setFocusEmulationEnabled', { enabled: true });
const logs = [];
const net = [];
page.on('response', (r) => { const u = r.url(); if (/m3u8|\.mpd|\.vtt|\.webvtt|\.srt|\.ass|\.ttml|subtitle|caption|license|widevine|\/api\//i.test(u)) net.push(`${r.status()} ${r.request().resourceType()} ${u.slice(0, 140)}`); });
page.on('requestfailed', (r) => { if (!/doubleclick|googlesyndication|analytics/.test(r.url())) net.push(`FAILED ${r.failure()?.errorText} ${r.url().slice(0, 120)}`); });
page.on('console', (m) => { if (/mitaii/i.test(m.text()) || /error|warn/.test(m.type())) logs.push(`[${m.type()}] ${m.text().slice(0, 200)} @ ${m.location()?.url?.slice(0, 60) ?? ''}`); });
  await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 60_000 }).catch((e) => console.log('goto:', e.message));
  const click = flag('click');
  if (click) {
    await sleep(4000);
    for (const sel of click.split('||')) {
      const ok = await page.evaluate((s) => { const el = document.querySelector(s); el?.click(); return !!el; }, sel).catch(() => false);
      console.log(`click ${sel}: ${ok}`);
      await sleep(2500);
    }
  }
  // Real clicks in the middle of the player (largest iframe or video): players start on a gesture, and the
  // first click often only opens an advert tab, which is closed again.
  for (let i = 0; i < Number(flag('play-clicks', 0)); i++) {
    await sleep(3000);
    // The middle of the largest video, in whichever frame (or shadow root) it is.
    let box;
    for (const f of page.frames()) {
      const r = await f.evaluate(() => {
        const vids = [];
        const walk = (root) => root.querySelectorAll('*').forEach((el) => { if (el.tagName === 'VIDEO') vids.push(el.getBoundingClientRect()); if (el.shadowRoot) walk(el.shadowRoot); });
        walk(document);
        vids.sort((a, b) => b.width * b.height - a.width * a.height);
        const v = vids[0];
        return v && v.width > 200 ? { x: v.left + v.width / 2, y: v.top + v.height / 2, area: v.width * v.height } : undefined;
      }).catch(() => undefined);
      if (!r) continue;
      const frameBox = f === page.mainFrame() ? { x: 0, y: 0 } : await (await f.frameElement())?.boundingBox();
      if (frameBox && (!box || r.area > box.area)) box = { x: frameBox.x + r.x, y: frameBox.y + r.y, area: r.area };
    }
    if (box) { await page.mouse.click(box.x, box.y); console.log(`play click ${i + 1} at ${Math.round(box.x)},${Math.round(box.y)}`); }
    await sleep(1500);
    for (const p of await browser.pages()) if (p !== page) await p.close().catch(() => {});
    await page.bringToFront().catch(() => {});
  }
  // --tap "x,y;x,y": real clicks at viewport positions (read off a --shot), for buttons scripts cannot reach
  // (closed shadow roots, consent banners in their own frames).
  for (const point of (flag('tap') ?? '').split(';').filter(Boolean)) {
    await sleep(6000);
    const [x, y] = point.split(',').map(Number);
    await page.mouse.click(x, y);
    console.log(`tap at ${x},${y}`);
  }
  // --tap-text "regex;regex": a real click on the element whose text matches, found through the DevTools
  // DOM (which reaches closed shadow roots and frames, unlike page scripts), e.g. a consent banner's button.
  for (const pattern of (flag('tap-text') ?? '').split(';').filter(Boolean)) {
    const re = new RegExp(pattern, 'i');
    let clicked = false;
    for (let attempt = 0; attempt < 8 && !clicked; attempt++) {
      await sleep(3000);
      const cdp = await page.createCDPSession();
      try {
        const { root } = await cdp.send('DOM.getDocument', { depth: -1, pierce: true });
        const hits = [];
        const walk = (node, parent) => {
          if (node.nodeType === 3 && re.test(node.nodeValue.trim())) hits.push(parent);
          for (const child of [...(node.children ?? []), ...(node.shadowRoots ?? []), ...(node.contentDocument ? [node.contentDocument] : [])]) walk(child, node);
        };
        walk(root);
        for (const node of hits) {
          // Scrolled into view first; content quads are in viewport coordinates (frames included).
          await cdp.send('DOM.scrollIntoViewIfNeeded', { nodeId: node.nodeId }).catch(() => {});
          const quads = await cdp.send('DOM.getContentQuads', { nodeId: node.nodeId }).catch(() => null);
          const q = quads?.quads?.[0];
          if (!q) continue;
          const x = (q[0] + q[4]) / 2, y = (q[1] + q[5]) / 2;
          await page.mouse.click(x, y);
          console.log(`tap-text /${pattern}/ at ${Math.round(x)},${Math.round(y)}`);
          clicked = true;
          break;
        }
      } finally { await cdp.detach().catch(() => {}); }
    }
    if (!clicked) console.log(`tap-text /${pattern}/: not found`);
  }
  // Script to start playback in every frame's page world, e.g. "jwplayer().play()".
  const startScript = flag('start');
  if (startScript) {
    await sleep(8000);
    // In every frame at once: a script that waits (e.g. for a consent dialog) must not hold up the others.
    // Repeated (`--start-repeat`, default 2), for frames that appear later or pages that moved on.
    for (let i = 0; i < Number(flag('start-repeat', 2)); i++) {
      if (i) await sleep(5000);
      console.log('start:', JSON.stringify(await Promise.all(page.frames().map((f) => f.evaluate(startScript).catch(() => null)))).slice(0, 400));
    }
  }
  const seconds = Number(flag('seconds', 25));
  for (let t = 0; t < seconds; t += 5) {
    await sleep(5000);
    // Nudge players that wait for a gesture.
    for (const f of page.frames()) await f.evaluate(() => document.querySelectorAll('video').forEach((v) => { v.muted = true; v.play?.().catch(() => {}); })).catch(() => {});
  }
  // Script to run in every frame's page world (e.g. "jwplayer().play()").
  const run = flag('eval');
  if (run) for (const f of page.frames()) console.log(`eval in ${f.url().slice(0, 60)}:`, await f.evaluate(run).then((v) => JSON.stringify(v)?.slice(0, 2000)).catch((e) => `error ${e.message.slice(0, 80)}`));
  for (const f of page.frames()) {
    const info = await f.evaluate(() => {
      const deep = [];
      const walk = (root) => { root.querySelectorAll('*').forEach((el) => { if (el.tagName === 'VIDEO') deep.push(el); if (el.shadowRoot) walk(el.shadowRoot); }); };
      walk(document);
      const r = document.querySelector('[data-mitaii="overlay"]')?.shadowRoot;
      return {
        videos: deep.map((v) => { const b = v.getBoundingClientRect(); return { src: (v.currentSrc || v.src || '').slice(0, 80), w: Math.round(b.width), h: Math.round(b.height), t: Math.round(v.currentTime), paused: v.paused, tracks: v.textTracks.length, inShadow: !document.contains(v) }; }),
        overlay: !!r, line: r?.querySelector('.line')?.textContent?.slice(0, 80) ?? '', message: r?.querySelector('.message:not([hidden])')?.textContent ?? '',
        iframes: [...document.querySelectorAll('iframe')].map((i) => { const b = i.getBoundingClientRect(); return `${(i.src || '(no src)').slice(0, 90)} ${Math.round(b.width)}x${Math.round(b.height)}`; }),
      };
    }).catch((e) => ({ error: e.message.slice(0, 100) }));
    console.log(`\nframe ${f.url().slice(0, 120)}\n  ${JSON.stringify(info)}`);
  }
  printSpy(await page.evaluate(() => window.__e2eDrm ?? null).catch(() => null));
  if (logs.length) console.log('\nconsole:\n' + logs.slice(-30).join('\n'));
  if (net.length) console.log('\nnetwork:\n' + net.slice(-40).join('\n'));
  if (id) {
    // What each frame's session announced (tracks, choices, message), as the manager sees it.
    const ext = await browser.newPage();
    await ext.goto(`chrome-extension://${id}/popup.html`);
    const state = await ext.evaluate(() => chrome.storage.session.get(null));
    console.log('\nsites:', JSON.stringify(await ext.evaluate(() => chrome.storage.local.get('sites'))), 'granted:', JSON.stringify(await ext.evaluate(() => chrome.permissions.getAll())));
    await ext.close();
    for (const [key, frames] of Object.entries(state)) {
      if (!Array.isArray(frames)) continue;
      for (const f of frames) console.log(`\nsession ${key} frame ${f.frameId}: subtitles=${f.state.subtitles} translation=${f.state.translation} message=${JSON.stringify(f.state.message ?? '')}\n  ` + f.state.sources.map((s) => `${s.id} ${s.origin} ${s.lang ?? '?'} "${s.label}"${s.lines != null ? ` ${s.lines} lines` : ''}${s.error ? ` ERROR ${s.error}` : ''}`).join('\n  '));
    }
  }
  const shot = flag('shot');
  if (shot) await Promise.race([page.screenshot({ path: shot }), sleep(8000)]).catch(() => {});
} finally {
  await b.close();
}
