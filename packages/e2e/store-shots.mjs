// Store screenshots (Chrome Web Store, Edge, AMO): 1280 × 800 PNGs without alpha, each a real
// screenshot of mitaii in Chromium inside a frame with a headline.
//
// The videos are made here from CC0 photographs on Wikimedia Commons (downloaded once into
// <out>/photos), so no one else's video or name is in a store picture:
// - German: a Berlin tram (Bombardier Flexity next to the U-Bahn viaduct), with a German and an
//   English subtitle track. Most words of the line are marked known first, so the few new ones are
//   underlined, and a new word's popup is open. The translation is set to show unblurred (a setting).
// - Japanese: a lane of small restaurants in Tokyo with paper lanterns, in study mode (readings over the words), a word's popup open.
// - Chinese: a restaurant at night in Shanghai, its line burned into the picture (Noto Sans CJK with
//   an outline, as hard subs are) and read from the picture by mitaii, readings on.
// A card is saved (E) from each, then the review page and the toolbar popup are captured too.
//
//   node store-shots.mjs chromium [--out dir] [--visible] [--no-build] [--frames]
//
// Raw captures go to <out>/raw (device scale 2), the framed pictures to <out>/framed.
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { setUp, sleep } from './lib/harness.mjs';
import { ass, fontFile, LINE_MS } from './lib/ocr-fixtures.mjs';
import { cueStart } from './lib/site.mjs';

// Software drawing: a hidden window with the GPU on has been seen to never deliver a screenshot (ui-shots.mjs).
process.env.E2E_NO_GPU ??= '1';

const ROOT = fileURLToPath(new URL('../../', import.meta.url));
const args = process.argv.slice(2);
const OUT = path.resolve(args.includes('--out') ? args[args.indexOf('--out') + 1] : path.join(ROOT, 'target', 'store-shots'));
const RAW = path.join(OUT, 'raw');
const FRAMED = path.join(OUT, 'framed');
for (const dir of [RAW, FRAMED, path.join(OUT, 'photos')]) fs.mkdirSync(dir, { recursive: true });

/** CC0 photographs on Wikimedia Commons, one per language. */
const PHOTOS = {
  de: 'Bombardier Flexity Berlin next to the U-Bahn viaduct.jpg',
  ja: 'Exploring the city. (Unsplash).jpg',
  zh: 'Night in Shanghai 01.jpg',
};

/** The lines of each video, with English for the translation line; the first is the one shown. */
const SCENES = {
  de: {
    lines: ['Die Straßenbahn kommt gleich, wir müssen uns beeilen.', 'Wo steigen wir aus?', 'Am Hauptbahnhof, glaube ich.'],
    english: ['The tram is coming any second, we have to hurry.', 'Where do we get off?', 'At the main station, I think.'],
    fresh: ['Straßenbahn', 'beeilen'],
    look: 'Straßenbahn',
  },
  ja: {
    lines: ['この店の焼き鳥は、昔から地元の人に人気がある。', 'じゃあ、ここで食べよう。', '席、空いてるかな？'],
    english: ['The yakitori here has always been popular with the locals.', 'Then let’s eat here.', 'I wonder if there are seats.'],
    fresh: ['焼き鳥', '地元', '人気'],
    look: '人気',
  },
  zh: {
    lines: ['这家店的火锅特别好吃', '人好多啊，要等多久？', '没关系，我们慢慢等。'],
    fresh: ['火锅', '特别'],
    look: '火锅',
  },
};

// ------------------------------------------------------------------ photos and videos

async function photo(lang) {
  const file = path.join(OUT, 'photos', `${lang}.jpg`);
  if (fs.existsSync(file)) return file;
  const url = `https://commons.wikimedia.org/wiki/Special:FilePath/${encodeURIComponent(PHOTOS[lang])}?width=1920`;
  const reply = await fetch(url, { headers: { 'user-agent': 'mitaii-store-shots/1.0' } });
  if (!reply.ok) throw new Error(`could not download ${PHOTOS[lang]}: HTTP ${reply.status}`);
  fs.writeFileSync(file, Buffer.from(await reply.arrayBuffer()));
  return file;
}

const stamp = (ms) => new Date(ms).toISOString().slice(11, 23);
const vtt = (lines) => `WEBVTT\n\n${lines.map((text, i) => `${stamp(cueStart(i))} --> ${stamp(cueStart(i) + LINE_MS)}\n${text}\n`).join('\n')}`;

/** A 20-second 1280 × 720 video of the still photo; `burned` lines drawn into the picture. */
function video(image, out, burned) {
  let filter = 'scale=1280:720:force_original_aspect_ratio=increase,crop=1280:720,format=yuv420p';
  if (burned) {
    const font = fontFile();
    if (!/NotoSansCJK/i.test(font)) throw new Error(`Noto Sans CJK is needed to draw the lines (fc-match gave "${font}")`);
    const sub = out.replace(/\.mp4$/, '.ass');
    fs.writeFileSync(sub, ass(burned));
    filter += `,subtitles=${sub}:fontsdir=${path.dirname(font)}`;
  }
  execFileSync('ffmpeg', ['-y', '-loglevel', 'error', '-loop', '1', '-framerate', '25', '-i', image, '-f', 'lavfi', '-i', 'anullsrc=r=48000:cl=mono',
    '-t', '20', '-vf', filter, '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '18', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-shortest', '-movflags', '+faststart', out]);
}

// ------------------------------------------------------------------ the browser

// WXT_E2E_VOICES grants Hugging Face upfront, for the text reader's download (a test cannot click a prompt).
const h = await setUp('store-shots.mjs', { env: { WXT_E2E_VOICES: '1' } });
const { b, site } = h;
if (h.browserName !== 'chromium') { console.error('store-shots.mjs takes its pictures in Chromium'); process.exit(2); }
const cdn = path.join(site.dir, 'cdn');
fs.mkdirSync(cdn, { recursive: true });
const page = (title, body) => `<!doctype html><html><head><meta charset="utf-8"><title>${title}</title></head><body style="margin:0;background:#000;overflow:hidden">${body}</body></html>`;
const VIDEO_STYLE = 'width:100vw;height:100vh;object-fit:cover;display:block';
for (const lang of ['de', 'ja', 'zh']) {
  const scene = SCENES[lang];
  video(await photo(lang), path.join(cdn, `${lang}.mp4`), lang === 'zh' ? scene.lines : undefined);
  if (lang === 'zh') {
    fs.writeFileSync(path.join(site.dir, `store-${lang}.html`), page('Shanghai', `<video src="/cdn/${lang}.mp4" muted playsinline style="${VIDEO_STYLE}"></video>`));
    continue;
  }
  fs.writeFileSync(path.join(cdn, `${lang}.vtt`), vtt(scene.lines));
  fs.writeFileSync(path.join(cdn, `${lang}-en.vtt`), vtt(scene.english));
  fs.writeFileSync(path.join(site.dir, `store-${lang}.html`), page(lang === 'de' ? 'Berlin' : 'Tokyo',
    `<video src="/cdn/${lang}.mp4" muted playsinline style="${VIDEO_STYLE}"><track kind="subtitles" srclang="${lang}" label="${lang}" src="/cdn/${lang}.vtt" default><track kind="subtitles" srclang="en" label="English" src="/cdn/${lang}-en.vtt"></video>`));
}

/** Page-side: a little smaller (the whole card fits the 16:9 frame), without scrollbars. */
const FIT = (zoom) => {
  const style = document.createElement('style');
  style.textContent = `html { zoom: ${zoom}; scrollbar-width: none; } ::-webkit-scrollbar { display: none; }`;
  document.head.append(style);
  return 1;
};
const tabOf = async (part) => {
  const tab = (await b.browser.pages()).find((p) => p.url().includes(part));
  if (!tab) throw new Error(`no tab matching ${part}`);
  return tab;
};
/** The review page and the popup are shown in their light look: borders and text stand out more in a small picture. */
const LIGHT = [{ name: 'prefers-color-scheme', value: 'light' }];
const VIEW = { width: 1152, height: 648, deviceScaleFactor: 2 };

/** A screenshot of the tab's viewport into <out>/raw/<name>.png. */
async function capture(part, name) {
  const tab = await tabOf(part);
  const file = path.join(RAW, `${name}.png`);
  for (let attempt = 1; ; attempt++) {
    await tab.bringToFront();
    const painted = await Promise.race([tab.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(() => r(true))))), sleep(3000).then(() => false)]);
    const done = painted && (await Promise.race([tab.screenshot({ path: file }).then(() => true), sleep(15000).then(() => false)]));
    if (done) break;
    if (attempt === 4) throw new Error(`no screenshot of ${part} (painted: ${painted})`);
    h.note(`(screenshot of ${part} did not come, attempt ${attempt}; trying again)`);
  }
  h.note(`raw ${file}`);
  return file;
}

const storage = (values) => h.inExtension(async (v) => { await (globalThis.browser ?? chrome).storage.local.set(v); return 1; }, values);
const stored = (key) => h.inExtension(async (k) => (await (globalThis.browser ?? chrome).storage.local.get(k))[k] ?? null, key);

/** Marks every word of `line` known except those in `fresh`, so only the new ones are underlined. */
async function markKnown(lang, line, fresh) {
  const keys = await h.inExtension(async ({ lang, line, fresh }) => {
    const api = globalThis.browser ?? chrome;
    const reply = await api.runtime.sendMessage({ type: 'analyze', lang, lines: [line] });
    const found = new Set();
    JSON.stringify(reply.value, (k, v) => { if (v && typeof v === 'object' && typeof v.text === 'string' && v.itemKey && !fresh.includes(v.text)) found.add(v.itemKey); return v; });
    return [...found];
  }, { lang, line, fresh });
  if (keys.length) await h.message({ type: 'markItems', lang, keys, state: 'known' });
  return keys;
}

/** Page-side: the overlay's line (readings left out) and its words. */
const LINE = () => {
  const r = document.querySelector('[data-mitaii="overlay"]')?.shadowRoot;
  const el = r?.querySelector('.line');
  if (!el) return null;
  const c = el.cloneNode(true);
  c.querySelectorAll('rt').forEach((x) => x.remove());
  return { text: c.textContent, words: [...el.querySelectorAll('.word')].map((w) => w.className), message: r.querySelector('.message:not([hidden])')?.textContent ?? '' };
};
const squash = (s) => s.normalize('NFKC').replace(/\s+/g, '');

const PAUSE_AT = async (s) => {
  const v = document.querySelector('video');
  v.pause();
  await new Promise((done) => { v.addEventListener('seeked', done, { once: true }); v.currentTime = s; setTimeout(done, 3000); });
  return v.currentTime;
};

/** Page-side: hovers the word `text` of the line (the popup opens). */
const HOVER = async (text) => {
  const r = document.querySelector('[data-mitaii="overlay"]').shadowRoot;
  const word = [...r.querySelectorAll('.word')].find((w) => { const c = w.cloneNode(true); c.querySelectorAll('rt').forEach((x) => x.remove()); return c.textContent === text; });
  if (!word) return { error: `no word ${text} in ${r.querySelector('.line')?.textContent}` };
  r.querySelector('.stack').dispatchEvent(new MouseEvent('mouseenter'));
  word.dispatchEvent(new MouseEvent('mouseover', { bubbles: true }));
  await new Promise((res) => setTimeout(res, 1200));
  return { popup: r.querySelector('.popup')?.innerText.slice(0, 120) ?? '' };
};
/** Page-side: whether the word popup is showing. */
const POPUP_OPEN = () => {
  const p = document.querySelector('[data-mitaii="overlay"]')?.shadowRoot.querySelector('.popup');
  if (!p || p.hidden) return false;
  const box = p.getBoundingClientRect(), style = getComputedStyle(p);
  return box.width > 0 && box.height > 0 && style.visibility !== 'hidden' && Number(style.opacity) > 0.5;
};
/** Page-side: E on the hovered word (a card), then the pointer leaves. */
const MINE_AND_LEAVE = async () => {
  const r = document.querySelector('[data-mitaii="overlay"]').shadowRoot;
  document.dispatchEvent(new KeyboardEvent('keydown', { key: 'e', code: 'KeyE', bubbles: true, cancelable: true }));
  await new Promise((res) => setTimeout(res, 1500));
  const toast = r.querySelector('.toast.open')?.innerText ?? '';
  r.querySelector('.stack').dispatchEvent(new MouseEvent('mouseleave'));
  return toast;
};

async function settle(lang, mode) {
  const settings = (await stored('settings')) ?? {};
  const watching = (await stored('watching')) ?? {};
  await storage({ coach: { done: [], off: true }, settings: { ...settings, targetLang: lang, showTranslation: true }, watching: { ...watching, theme: 'dark', mode, overrides: { ...watching.overrides, blurTranslation: false } } });
}

/** One video scene: the line shown, the new word's popup open, captured, then saved as a card. */
async function scene(lang) {
  const { lines, fresh, look } = SCENES[lang];
  h.step = lang;
  await settle(lang, lang === 'de' ? 'watch' : 'study');
  const known = await markKnown(lang, lines[0], fresh);
  const part = `store-${lang}.html`;
  await h.open(`${site.origin}/${part}`);
  await (await tabOf(part)).setViewport(VIEW);
  const at = cueStart(0) / 1000 + 1.6;
  if (lang === 'zh') {
    // Read from the picture: the generic adapter starts reading by itself once it finds no track.
    // It waits a few seconds for a track first, by which time the line has gone: played from the start
    // again (in the front tab: a tab behind is told of about one frame a second) until it is read.
    await h.inExtension(async (p) => { const api = globalThis.browser ?? chrome; const tab = (await api.tabs.query({})).find((t) => t.url?.includes(p)); if (tab) await api.tabs.update(tab.id, { active: true }); return 1; }, part);
    const REPLAY = async () => { const v = document.querySelector('video'); v.currentTime = 0.3; await v.play().catch(() => {}); return 1; };
    let replayed = 0;
    await h.until(async () => {
      const l = await h.evaluate(part, LINE);
      if (l && squash(l.text) === squash(lines[0])) return l;
      if (++replayed % 12 === 0) await h.evaluate(part, REPLAY);
      return { error: JSON.stringify(l) };
    }, 'the burned-in line was not read', 90);
    // Played on until the line ends, it is kept; back in it, paused.
    await sleep(800);
  }
  await h.evaluate(part, PAUSE_AT, at);
  const line = await h.until(() => h.evaluate(part, LINE).then((l) => (l && squash(l.text) === squash(lines[0]) && l.words.length > 2 ? l : null)), `the ${lang} line did not show`, 30);
  // The first time, reading from the picture says so in a notice: it closes by itself.
  await h.until(() => h.evaluate(part, () => { const r = document.querySelector('[data-mitaii="overlay"]').shadowRoot; return !r.querySelector('.toast.open') && ![...r.querySelectorAll('.message')].some((m) => !m.hidden && m.textContent.trim()); }), 'a notice stayed open', 30).catch(() => h.note('(a notice was still open)'));
  await sleep(1000);
  // The line read from the picture can be drawn again while paused, which closes the popup: hovered
  // again until the popup is still open after the capture.
  let hovered;
  for (let attempt = 1; ; attempt++) {
    hovered = await h.evaluate(part, HOVER, look);
    if (hovered.error) throw new Error(hovered.error);
    await capture(part, lang);
    if (await h.evaluate(part, POPUP_OPEN)) break;
    if (attempt === 5) throw new Error('the popup closed before every capture');
    h.note(`(the popup closed before the capture, attempt ${attempt})`);
  }
  const toast = await h.evaluate(part, MINE_AND_LEAVE);
  h.say(lang, `${known.length} words marked known; line “${line.text}”; popup “${hovered.popup.replace(/\n+/g, ' | ')}”; card: ${toast.replace(/\n+/g, ' | ')}`);
}

// ------------------------------------------------------------------ frames

const SLIDES = [
  { name: '01-look-up', raw: 'de', title: 'Watch videos and learn languages', sub: 'Immersion learning is an effective way to learn a language. Watch the videos you would have watched anyway, in your target language, and learn it with ease.' },
  { name: '02-readings', raw: 'ja', title: 'Interactive subtitles, popup dictionary', sub: 'Japanese and Chinese have furigana and Zhuyin, with dictionaries that work offline, audio and flashcards.' },
  { name: '03-burned-in', raw: 'zh', title: 'Parse burned-in subtitles, learn Chinese with ease', sub: 'The Chinese internet usually burns subtitles into the video. This feature makes learning from those videos much easier.' },
  { name: '04-review', raw: 'review', title: 'Make flashcards on the spot while watching the video', sub: 'Make sentence mining flashcards with ease. It’s so easy you’ll get addicted to it. It looks good too.' },
  {
    name: '05-private', raw: 'popup', kind: 'popup', title: 'Open source and privacy centric', sub: 'No account, no tracking. All the code is open source, and everything is free.',
    points: [
      ['Everything stays in your browser', 'We don’t collect anything. The app is just a client that fetches dictionaries, lets you watch your videos and does only what you need to learn. There is no communication with us and no server: nothing that could hurt your privacy, as far as we can help it.'],
      ['Dictionaries offline', 'Download the language you want once and never worry about it again. You don’t need a connection: if you have videos offline, watch them offline. The main feature is still supporting online video players.'],
      ['Flashcards and Anki support', 'Export everything at any time, Anki decks included.'],
      ['Supports all video sites', 'If you find a site we don’t support, or one that has issues, create an issue on our GitHub and we’ll fix it right away.'],
    ],
  },
];

function frameHtml(slide, image) {
  if (slide.kind === 'popup') return popupHtml(slide, image);
  return `<!doctype html><html><head><meta charset="utf-8"><style>${BASE_CSS}
  .shot { position: absolute; left: 96px; top: 148px; width: 1088px; height: 612px; box-sizing: border-box; border: 3px solid #1b1f27; border-radius: 6px; overflow: hidden; background: #1b1f27; }
  .shot img { width: 100%; height: 100%; display: block; object-fit: cover; object-position: top; }
  </style></head><body>${HEAD(slide)}
  <div class="shot"><img src="data:image/png;base64,${fs.readFileSync(image).toString('base64')}"></div>
  </body></html>`;
}

const HEAD = (slide) => `<header><div><h1>${slide.title}</h1><p>${slide.sub}</p></div><div class="brand">${fs.readFileSync(path.join(ROOT, 'assets', 'icon.svg'), 'utf8')}mitaii</div></header>`;
const BASE_CSS = `html, body { margin: 0; width: 1280px; height: 800px; overflow: hidden; }
  body { background: #e9ecf1; color: #14171d; font-family: 'Inter Variable', 'Noto Sans', sans-serif; position: relative; }
  header { position: absolute; left: 96px; right: 96px; top: 34px; display: flex; align-items: flex-start; justify-content: space-between; gap: 32px; }
  h1 { margin: 0; font-size: 34px; line-height: 1.15; font-weight: 700; letter-spacing: -0.02em; }
  header p { margin: 10px 0 0; font-size: 18px; line-height: 1.4; color: #3a414d; text-wrap: balance; }
  .brand { display: flex; align-items: center; gap: 10px; font-size: 18px; font-weight: 600; color: #14171d; padding-top: 4px; flex: none; }
  .brand svg { width: 30px; height: 30px; }`;

/** The toolbar popup on the right, what mitaii keeps private on the left. */
function popupHtml(slide, image) {
  return `<!doctype html><html><head><meta charset="utf-8"><style>${BASE_CSS}
  ul { position: absolute; left: 96px; top: 158px; width: 640px; margin: 0; padding: 0; list-style: none; display: grid; gap: 24px; }
  li { display: grid; grid-template-columns: 14px 1fr; column-gap: 18px; }
  li::before { content: ''; width: 10px; height: 10px; border-radius: 5px; background: #1b1f27; margin-top: 10px; }
  li b { display: block; font-size: 23px; font-weight: 650; letter-spacing: -0.01em; }
  li span { grid-column: 2; display: block; margin-top: 6px; font-size: 18px; line-height: 1.45; color: #3a414d; }
  .popup { position: absolute; left: 838px; top: 164px; width: 340px; max-height: 580px; border: 3px solid #1b1f27; border-radius: 6px; overflow: hidden; background: #1b1f27; }
  .popup img { width: 340px; display: block; }
  </style></head><body>${HEAD(slide)}
  <ul>${slide.points.map(([b, t]) => `<li><b>${b}</b><span>${t}</span></li>`).join('')}</ul>
  <div class="popup"><img src="data:image/png;base64,${fs.readFileSync(image).toString('base64')}"></div>
  </body></html>`;
}

async function frames() {
  const tab = await b.browser.newPage();
  await tab.setViewport({ width: 1280, height: 800, deviceScaleFactor: 1 });
  for (const slide of SLIDES) {
    const raw = path.join(RAW, `${slide.raw}.png`);
    if (!fs.existsSync(raw)) { h.note(`(no ${raw}: ${slide.name} left out)`); continue; }
    await tab.setContent(frameHtml(slide, raw), { waitUntil: 'load' });
    await tab.evaluate(() => document.fonts.ready.then(() => 1));
    const withAlpha = path.join(RAW, `${slide.name}-alpha.png`);
    await tab.screenshot({ path: withAlpha });
    // 24-bit PNG, no alpha channel (the Chrome Web Store asks for it).
    const out = path.join(FRAMED, `${slide.name}.png`);
    execFileSync('magick', [withAlpha, '-background', '#e9ecf1', '-alpha', 'remove', '-alpha', 'off', `PNG24:${out}`]);
    fs.rmSync(withAlpha);
    h.note(`framed ${out}`);
  }
  await tab.close();
}

// ------------------------------------------------------------------ run

try {
  // Only the frames again, from the captures of the last run (a changed text or colour).
  if (args.includes('--frames')) { await frames(); await b.close?.(); site.close(); process.exit(0); }
  const origin = await h.extensionOrigin();
  await h.closeWelcome();
  for (const lang of ['de', 'ja']) await scene(lang);

  // Reading from the picture: the reader is downloaded once (23 MB, Hugging Face).
  h.step = 'reader';
  await h.message({ type: 'ocr:install' });
  await h.inExtension(async () => { const api = globalThis.browser ?? chrome; const { ocr } = await api.storage.local.get('ocr'); await api.storage.local.set({ ocr: { auto: true, band: 'auto', ...ocr, enabled: true } }); return 1; });
  await h.until(async () => { const s = await h.message({ type: 'ocr:status', lang: 'zh' }); return s.installed && s.settings.enabled ? s : { error: `${s.progress.state} ${s.progress.received}/${s.progress.total}` }; }, 'the text reader did not download', 180);
  h.say('reader', 'installed');
  await scene('zh');

  // Back to German for the pages: the review of the German card, and the toolbar popup.
  await settle('de', 'watch');
  h.step = 'review';
  await h.open(`${origin}/review.html`);
  await (await tabOf('review.html')).emulateMediaFeatures(LIGHT);
  await (await tabOf('review.html')).setViewport(VIEW);
  await h.evaluate('review.html', FIT, 0.86);
  await sleep(2500);
  await capture('review.html', 'review-front');
  // The answer side: Space shows it.
  await h.evaluate('review.html', () => { document.dispatchEvent(new KeyboardEvent('keydown', { key: ' ', code: 'Space', bubbles: true })); return 1; });
  await sleep(1500);
  await capture('review.html', 'review');
  h.say('review', 'front and answer captured');

  h.step = 'popup';
  await h.open(`${origin}/popup.html`);
  await (await tabOf('popup.html')).emulateMediaFeatures(LIGHT);
  await (await tabOf('popup.html')).setViewport({ width: 340, height: 700, deviceScaleFactor: 2 });
  await sleep(2000);
  // The popup is as tall as what it shows.
  const tall = await h.evaluate('popup.html', () => Math.ceil(document.querySelector('.popup').getBoundingClientRect().height));
  await (await tabOf('popup.html')).setViewport({ width: 340, height: tall, deviceScaleFactor: 2 });
  await sleep(300);
  await capture('popup.html', 'popup');
  h.say('popup', 'captured');

  h.step = 'frames';
  await frames();
  h.say('frames', FRAMED);
  console.log('\nstore shots done');
} catch (error) {
  console.error(`\n✗ failed at ${h.step}: ${error.stack ?? error.message}`);
  process.exitCode = 1;
} finally {
  await b.close?.().catch(() => {});
  site.close();
}
