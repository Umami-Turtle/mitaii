// The live sites, as a learner without an account meets them, and what broke since the last look (ENG-03, ENG-14; W71).
//
// Each site is opened once in a real browser with mitaii on: a cookie banner is declined, the video is started, and the
// report says what the page gives (a video, copy protection, a message in place of the video), which names of the site
// profile (lib/adapters/profiles/sites.json) still find something, which subtitle tracks mitaii lists, and the line it
// shows. Against `EXPECT` below that is “as before” or “changed”, with what changed; the exit code is the number changed.
//
// Gentle on purpose: one page (two where the address of something watchable has to be found first), normal pace, no
// account, and nothing to get around a block: a site that does not play here is written down as that.
// Run by hand or from a machine of one's own. No scheduled GitHub job: see docs/architecture.md (W71) for its price.
//
//   packages/e2e/slot.sh live-sites <chromium|firefox> [--only youtube,arte] [--look <address>] [--shots dir] [--json file]
// Chromium also takes --record <dir>: for repairs, the site's answers that mention subtitles, and the names around its video.
import fs from 'node:fs';
import path from 'node:path';
import { setUp, sleep } from './lib/harness.mjs';

/** What a visitor without an account got when this was last looked at by hand; from Austria, 2026-12. */
const SITES = {
  youtube: { url: 'https://www.youtube.com/watch?v=ftLlGV4tGVc&t=120s', prepare: 'https://www.youtube.com/robots.txt', expect: 'line', lang: 'de' },
  ard: { url: 'https://www.ardmediathek.de/video/Y3JpZDovL25kci5kZS9wcm9wbGFuXzE5NjI0MjkwN19nYW56ZVNlbmR1bmc', expect: 'line', lang: 'de', start: ['.ardplayer-button-posterframe, [aria-label^="Wiedergabe"]'] },
  zdf: { from: 'https://www.zdf.de/', link: '^/(?:video|play)/[^?]+/[^?]+/', expect: 'line', lang: 'de', start: ['a[aria-label*="bspielen"], button[aria-label*="bspielen"]'] },
  arte: { from: 'https://www.arte.tv/de/videos/wissenschaft/', // the first page can lead with a film kept back until 22:00
    link: '^/de/videos/\\d{6}-\\d{3}-A/[^?]', expect: 'line', lang: 'de', start: ['[data-testid*="play" i], button[aria-label*="bspielen"], a[href*="autoplay"]'] },
  commons: { url: 'https://commons.wikimedia.org/wiki/File:ADA-Video_Mach_mit_bei_Wikipedia.webm', expect: 'line', lang: 'de', start: ['.mw-tmh-play'] },
  bilibili: { url: 'https://www.bilibili.com/video/BV1uPCvzzEGC', expect: 'line', lang: 'zh' },
  ytmusic: { url: 'https://music.youtube.com/watch?v=Fpu5a0Bl8eY', prepare: 'https://www.youtube.com/robots.txt', expect: 'line', lang: 'de', seconds: 130 }, // adverts first
  // A song without captions: its words come from LRCLIB.
  ytsong: { url: 'https://music.youtube.com/watch?v=ad8ukI7Z-b8', prepare: 'https://www.youtube.com/robots.txt', expect: 'line', lang: 'de', offer: true },
  spotify: { url: 'https://open.spotify.com/track/4cOdK2wGLETKBW3PvgPWqT', expect: 'none', lang: 'en' },
  iqiyi: { url: 'https://www.iq.com/play/yunchu-s-vengeance-episode-1-ehe3xb1cnk?lang=en_us', expect: 'line', lang: 'en', seconds: 260 }, // adverts first; the file of the language chosen in its menu: English for this address
  wetv: { from: 'https://wetv.vip/zh-cn', link: '^/zh-cn/play/[^/?]+', expect: 'line', lang: 'zh', seconds: 150 },
  youku: { url: 'https://www.youku.tv/', expect: 'none', lang: 'zh', start: ['.g-col a.aplus_clk'] },
};

const args = process.argv.slice(2);
const flag = (name) => { const i = args.indexOf(`--${name}`); return i < 0 ? undefined : args[i + 1]; };
const h = await setUp('live-sites.mjs', { env: { WXT_E2E_ALL_SITES: '1' } });
const { b } = h;
const look = flag('look');
const sites = look ? { look: { url: look, expect: undefined, lang: flag('lang') ?? 'de' } } : Object.fromEntries(Object.entries(SITES).filter(([name]) => h.wants(name)));

/** Page-side: declines a cookie banner (open shadow roots too), never accepts one. */
const DECLINE = () => {
  const NO = /^(?:alle(?:s)? )?(?:ablehnen|optionale .*ablehnen)$|^(?:reject|decline|refuse)(?: all| (?:all )?optional cookies)?$|^do not consent$|^nur (?:notwendige|erforderliche|technisch notwendige).*$|^(?:ohne|continue without) .*$|^only necessary.*$|^tout refuser$/i;
  const walk = (root) => [...root.querySelectorAll('button, a[role="button"], [role="button"]')].concat([...root.querySelectorAll('*')].flatMap((el) => (el.shadowRoot ? walk(el.shadowRoot) : [])));
  const button = walk(document).find((x) => NO.test((x.textContent || x.getAttribute('aria-label') || '').trim()) && x.getBoundingClientRect().height > 0);
  button?.click();
  return button ? button.textContent.trim().slice(0, 40) : null;
};
/** Page-side: presses the first of a control's names that is there. */
const PRESS = (selector) => { const el = [...document.querySelectorAll(selector)].find((x) => x.getBoundingClientRect().height > 0); el?.click(); return el ? 1 : null; };
/** Page-side: takes the subtitles mitaii found online, as the learner's click would. */
const OFFER = () => { const el = [...(document.querySelector('[data-mitaii="overlay"]')?.shadowRoot.querySelectorAll('.toast.open button') ?? [])].find((x) => /^Use it/.test(x.textContent.trim())); el?.click(); return el ? 1 : null; };
/** Page-side: everything the report needs. */
const SEE = (parts) => {
  const videos = [];
  const walk = (root) => root.querySelectorAll('*').forEach((el) => { if (el.tagName === 'VIDEO') videos.push(el); if (el.shadowRoot) walk(el.shadowRoot); });
  walk(document);
  const v = videos.sort((x, y) => y.clientWidth * y.clientHeight - x.clientWidth * x.clientHeight)[0];
  if (v && v.paused && !v.ended) { v.muted = true; v.play().catch(() => {}); }
  const r = document.querySelector('[data-mitaii="overlay"]')?.shadowRoot;
  let picture;
  try {
    const c = document.createElement('canvas'); c.width = 16; c.height = 9;
    const x = c.getContext('2d'); x.drawImage(v, 0, 0, 16, 9);
    picture = x.getImageData(0, 0, 16, 9).data.some((n, i) => i % 4 < 3 && n > 24) ? 'readable' : 'black';
  } catch (e) { picture = v ? 'not readable (another origin)' : undefined; }
  const requests = performance.getEntriesByType('resource').map((e) => e.name.split('?')[0]); // without what sites put behind: the visitor's address and marks
  return {
    address: location.href.slice(0, 160), title: document.title.slice(0, 90),
    video: v ? { size: `${v.clientWidth}×${v.clientHeight}`, t: Math.round(v.currentTime * 10) / 10, length: Math.round(v.duration || 0), protected: Boolean(v.mediaKeys), picture, tracks: [...v.textTracks].map((t) => `${t.kind}:${t.language}:${t.label}`).slice(0, 12), src: (v.currentSrc || '').slice(0, 80) } : null,
    frames: [...document.querySelectorAll('iframe')].filter((f) => f.clientWidth > 300).map((f) => (f.src || '').slice(0, 100)),
    overlay: Boolean(r), aside: r?.host.style.display === 'none', line: (r?.host.style.display !== 'none' && r?.querySelector('.line')?.textContent.slice(0, 90)) || '', message: r?.querySelector('.message:not([hidden])')?.textContent.slice(0, 120) ?? '',
    subtitleRequests: requests.filter((u) => /\.vtt|\.srt|\.ass\b|ttml|subtitle|timedtext|lyric|\.xml\b/i.test(u)).map((u) => u.slice(0, 140)).slice(0, 8),
    streams: requests.filter((u) => /\.m3u8|\.mpd|licen[sc]e|widevine/i.test(u)).map((u) => u.slice(0, 120)).slice(0, 5),
    notice: [...document.querySelectorAll('[class*="error" i], [class*="geo" i], [class*="blocked" i], [role="alert"], [class*="notice" i], [class*="vip" i], [class*="login" i]')].filter((e) => e.getBoundingClientRect().height > 0).map((e) => e.textContent.trim().replace(/\s+/g, ' ').slice(0, 120)).filter(Boolean).slice(0, 4),
    blocked: /nur in Deutschland|not available in your (?:country|region|location)|in Ihrem Land nicht|所在地区|geoblock/i.exec(document.body.innerText)?.[0],
    names: Object.fromEntries(Object.entries(parts).map(([part, names]) => [part, names.some((n) => { try { return document.querySelector(n); } catch { return false; } })])),
  };
};

const PROFILES = JSON.parse(fs.readFileSync(new URL('../extension/lib/adapters/profiles/sites.json', import.meta.url), 'utf8'));
const partsOf = (host) => {
  const [site = {}] = PROFILES.sites.map((s) => [s, Math.max(0, ...s.hosts.filter((x) => host === x || host.endsWith(`.${x}`)).map((x) => x.length))]).filter(([, n]) => n).sort((x, y) => y[1] - x[1])[0] ?? [];
  return Object.fromEntries(['player', 'video', 'captions', 'controls', 'bar'].filter((p) => site[p]).map((p) => [p, site[p]]));
};
const store = (values) => h.inExtension(async (values) => { const s = (globalThis.browser ?? chrome).storage.local; const { settings } = await s.get('settings'); await s.set({ settings: { ...settings, ...values } }); return 1; }, values);
/** The sources of every session there is now; a page left behind has none any more. */
const sources = () => h.inExtension(async () => {
  const kept = await (globalThis.browser ?? chrome).storage.session.get(null);
  return Object.entries(kept).filter(([key]) => key.startsWith('sessions:')).flatMap(([, list]) => list).flatMap((f) => (f.state?.sources ?? []).map((s) => `${s.origin} ${s.lang ?? '?'} “${s.label}”${s.error ? ` (${s.error})` : ''}${f.state.subtitles === s.id ? ' ← shown' : ''}`));
}).catch(() => []);

/** Keeps the answers of every tab that mention subtitles, until the returned function is called. */
async function startRecording(dir) {
  fs.mkdirSync(dir, { recursive: true });
  let n = 0;
  const list = [];
  const onAnswer = async (res) => {
    if (/timedtext/.test(res.url())) list.push(`timedtext ${res.status()} ${(await res.text().catch(() => '')).length} characters, token: ${/[?&]pot=/.test(res.url())}`);
    if (!/json|javascript|text\/plain|mpegurl|xml/.test(res.headers()['content-type'] ?? '') || /\.js(?:\?|$)/.test(res.url())) return;
    const text = await res.text().catch(() => '');
    if (!/subtitle|caption|<sub|\.vtt|\.srt|\.ass\b|untertitel|"sfl"|"stl"|#EXT-X-MEDIA:TYPE=SUB/i.test(text) || text.length > 3e6) return;
    const file = `${++n}.txt`;
    fs.writeFileSync(path.join(dir, file), text);
    list.push(`${file} ${res.request().method()} ${res.url().slice(0, 400)}`);
  };
  const pages = await b.browser.pages();
  for (const p of pages) p.on('response', onAnswer);
  return async (tab) => {
    for (const p of pages) p.off('response', onAnswer);
    fs.writeFileSync(path.join(dir, 'list.txt'), list.join('\n'));
    if (!tab) return;
    const around = await b.evaluate(tab, () => {
      const v = [...document.querySelectorAll('video')].sort((x, y) => y.clientWidth - x.clientWidth)[0];
      let top = v;
      for (let i = 0; i < 6 && top?.parentElement && top.parentElement !== document.body; i++) top = top.parentElement;
      const lines = [];
      const walk = (el, depth) => {
        const box = el.getBoundingClientRect();
        lines.push(`${' '.repeat(depth)}${el.tagName.toLowerCase()}${el.id ? `#${el.id}` : ''}${typeof el.className === 'string' && el.className ? `.${el.className.trim().split(/\s+/).join('.')}` : ''} ${['data-testid', 'aria-label', 'role'].map((a) => el.getAttribute(a) && `[${a}="${el.getAttribute(a)}"]`).filter(Boolean).join('')} ${Math.round(box.left)},${Math.round(box.top)} ${Math.round(box.width)}×${Math.round(box.height)} ${el.children.length ? '' : (el.textContent ?? '').trim().slice(0, 60)}`);
        if (depth < 14 && el.tagName !== 'svg') for (const c of el.children) if (lines.length < 700) walk(c, depth + 1);
      };
      if (top) walk(top, 0);
      return lines.join('\n') || 'no video';
    }).catch((e) => e.message);
    fs.writeFileSync(path.join(dir, 'names.txt'), around);
  };
}

const LEVELS = ['none', 'blocked', 'video', 'tracks', 'line'];
const report = {};
let changed = 0;
try {
  await h.extensionOrigin();
  await h.closeWelcome();
  // YouTube Music asks before a page that plays is left.
  if (b.name === 'chromium') for (const p of await b.browser.pages()) p.on('dialog', (d) => void d.accept().catch(() => {}));
  const record = b.name === 'chromium' ? flag('record') : undefined;
  for (const [name, site] of Object.entries(sites)) {
    h.step = name;
    const stopRecording = record ? await startRecording(path.join(record, name)) : async () => {};
    try {
      await store({ targetLang: site.lang, nativeLang: 'en' });
      if (site.prepare) {
        // The answer “reject all” to YouTube's question before the first page.
        await b.goto(site.prepare);
        await h.until(() => b.evaluate('youtube.com', () => { document.cookie = 'SOCS=CAISEwgDEgk2NzM5OTg2ODUaAmVuIAEaBgiA_LyaBg; domain=.youtube.com; path=/; secure; max-age=31536000'; return 1; }), 'no answer', 20);
      }
      let url = site.url;
      const at = (address) => new URL(address).hostname.replace(/^www\./, '');
      if (site.from) {
        await b.goto(site.from);
        const found = await h.until(() => b.evaluate(at(site.from), (pattern) => { const re = new RegExp(pattern); return [...document.querySelectorAll('a[href]')].find((a) => re.test(a.getAttribute('href')))?.href ?? null; }, site.link), 'nothing to watch linked on the first page', 25);
        url = found;
        await sleep(1500);
      }
      await b.goto(url);
      const tab = at(url);
      let declined;
      const pressed = new Set();
      const there = new Set();
      let steppedAside = false; // no line over an advert
      let seen;
      let listed = [];
      let named;
      const parts = partsOf(new URL(url).hostname);
      for (let i = 0; i < (Number(flag('seconds')) || site.seconds || 40) / 2; i++) {
        await sleep(2000);
        declined ??= await b.evaluate(tab, DECLINE).catch(() => null) ?? undefined;
        for (const [n, selector] of (site.start ?? []).entries()) if (!pressed.has(n) && (n === 0 || pressed.has(n - 1)) && (await b.evaluate(tab, PRESS, selector).catch(() => null))) pressed.add(n);
        if (site.offer) await b.evaluate(tab, OFFER).catch(() => null);
        seen = (await b.evaluate(tab, SEE, parts).catch((e) => ({ error: e.message }))) ?? seen;
        if (seen?.aside) steppedAside = true;
        for (const part of Object.keys(parts)) if (seen?.names?.[part]) there.add(part); // controls can be gone during an advert
        listed = await sources();
        named = await b.evaluate(tab, () => 1).then(() => h.inExtension(async () => Object.entries(await (globalThis.browser ?? chrome).storage.session.get(null)).filter(([k]) => k.startsWith('sessions:')).flatMap(([, l]) => l).map((f) => f.state?.title).find(Boolean) ?? null)).catch(() => null);
        if (seen?.line && i > 4) break;
      }
      const level = seen?.line ? 'line' : listed.length ? 'tracks' : seen?.blocked ? 'blocked' : seen?.video?.t > 0 ? 'video' : 'none';
      const gone = seen?.names ? Object.keys(parts).filter((part) => !there.has(part) && !(site.offer && part === 'captions')) : [];
      const worse = site.expect && LEVELS.indexOf(level) < LEVELS.indexOf(site.expect);
      const verdict = !site.expect ? level : worse || gone.length ? `CHANGED (${[worse && `was “${site.expect}”, now “${level}”`, gone.length && `nothing found for ${gone.join(', ')}`].filter(Boolean).join('; ')})` : LEVELS.indexOf(level) > LEVELS.indexOf(site.expect) ? `better than before (“${level}”, was “${site.expect}”)` : `as before (“${level}”)`;
      if (verdict.startsWith('CHANGED')) changed++;
      report[name] = { verdict, named, declined, steppedAside, sources: listed, ...seen };
      console.log(`\n${verdict.startsWith('CHANGED') ? '✗' : '✓'} ${name}: ${verdict}\n  ${JSON.stringify({ named, declined, steppedAside, sources: listed.slice(0, 14), ...seen })}`);
      await h.shot(tab, name);
      await stopRecording(tab);
    } catch (error) {
      if (site.from) await h.shot(new URL(site.from).hostname.replace(/^www\./, ''), name);
      await stopRecording();
      changed++;
      report[name] = { verdict: `CHANGED (${error.message.slice(0, 200)})` };
      console.log(`\n✗ ${name}: ${error.message.slice(0, 300)}`);
    }
  }
  if (flag('json')) fs.writeFileSync(flag('json'), JSON.stringify({ at: new Date().toISOString(), browser: b.version, sites: report }, null, 1));
  console.log(`\n${Object.keys(report).length} sites looked at, ${changed} changed`);
  process.exitCode = Math.min(changed, 100);
} finally {
  await b.close();
  h.site.close();
}
