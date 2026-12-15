// Wave 7, W34: subtitles that just work, in a real browser on the local video site.
//
// - choice (ACQ-13): of an auto-generated, a closed-caption, a human German and an English track, the
//   human German one is shown, and the manager says why;
// - cleanup (SUB-72): the closed captions chosen by hand show without “[Musik]” and “MARIA:”; turning
//   the option off brings the note back;
// - copies (SUB-76): a <track> file the page also fetches itself is one entry, “also found as …”;
// - bilingual (ACQ-29): a Chinese-over-English file, with Chinese as the language learned, is split into
//   the subtitles (Chinese) and the translation line (English);
// - look per site (SUB-68): a look kept for this site changes the line's size here;
// - memory (ACQ-21), live with Gestdown (no key): a download chosen for “Dark S01E01” is remembered;
//   the next episode's file is fetched in advance from the same source and shows by itself on the
//   episode 2 page; episode 1 loads its file again on reload.
//
//   node wave7-subs.mjs <chromium|firefox> [--visible] [--only choice,cleanup,copies,bilingual,look,memory]
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { launchChromium, launchFirefox } from './lib/browsers.mjs';
import { GERMAN_LINES, startSite } from './lib/site.mjs';

const args = process.argv.slice(2);
const browserName = args[0];
if (!['chromium', 'firefox'].includes(browserName)) { console.error('usage: node wave7-subs.mjs <chromium|firefox> [--visible] [--only a,b]'); process.exit(2); }
const onlyArg = args.includes('--only') ? args[args.indexOf('--only') + 1].split(',') : undefined;
const wanted = (name) => !onlyArg || onlyArg.includes(name);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const EXTENSION = fileURLToPath(new URL('../extension/', import.meta.url));

if (!args.includes('--no-build')) execFileSync('bunx', ['wxt', 'build', ...(browserName === 'firefox' ? ['-b', 'firefox'] : [])], { cwd: EXTENSION, stdio: 'ignore', env: { ...process.env, WXT_DEFAULT_TARGET: 'de', WXT_E2E_HOSTS: '1' } });
const site = await startSite();

// ---------------------------------------------------------------- fixtures of this test
const stamp = (ms) => `${String(Math.floor(ms / 3600000)).padStart(2, '0')}:${String(Math.floor(ms / 60000) % 60).padStart(2, '0')}:${String(Math.floor(ms / 1000) % 60).padStart(2, '0')}.${String(ms % 1000).padStart(3, '0')}`;
const vtt = (texts) => 'WEBVTT\n\n' + texts.map((text, i) => `${stamp(1000 + i * 4000)} --> ${stamp(4500 + i * 4000)}\n${text}\n`).join('\n');
const write = (name, text) => fs.writeFileSync(path.join(site.dir, name), text);
const page = (title, body) => `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>${title}</title><style>body{margin:0;background:#111} video{display:block;width:960px;height:540px;margin:20px auto;background:#000}</style></head><body>${body}</body></html>`;
const VIDEO = (tracks = '') => `<video id="v" src="video.mp4" controls muted autoplay playsinline>${tracks}</video>`;

write('de-auto.vtt', vtt(GERMAN_LINES.map((l) => l.toLowerCase().replace(/[.,?!]/g, ''))));
write('de-cc.vtt', vtt(GERMAN_LINES.map((l) => `[Musik]\nMARIA: ${l}`)));
write('choice.html', page('Choice', VIDEO(
  '<track kind="subtitles" srclang="de" label="Deutsch (automatisch erstellt)" src="de-auto.vtt">'
  + '<track kind="captions" srclang="de" label="Deutsch (für Hörgeschädigte)" src="de-cc.vtt">'
  + '<track kind="subtitles" srclang="de" label="Deutsch" src="de.vtt">'
  + '<track kind="subtitles" srclang="en" label="English" src="en.vtt">')));
// The page fetches the same file itself a moment later, with a cache-busting parameter.
write('copies.html', page('Copies', VIDEO('<track kind="subtitles" srclang="de" label="Deutsch" src="de.vtt" default>') + '<script>setTimeout(() => fetch("de.vtt?_=" + Date.now()).then((r) => r.text()), 1500);</script>'));
const ZH = ['我今天没有时间。', '我们明天一起去看电影。', '天气很好，但是很冷。', '你能把书给我吗？', '他在柏林住了两年。', '她每天早上喝一杯咖啡。', '孩子们在花园里玩。', '我晚点再给你打电话。', '我们现在真的要回家了。', '火车八点开。', '饭菜很好吃，谢谢。', '最近的车站在哪里？', '我学了一年德语。', '明天又开学了。'];
const EN = ['I have no time today.', 'We are going to the cinema together tomorrow.', 'The weather is nice, but cold.', 'Can you give me the book?', 'He has lived in Berlin for two years.', 'She drinks a coffee every morning.', 'The children are playing in the garden.', 'I will call you later.', 'We really have to go home now.', 'The train leaves at eight.', 'The food was delicious, thank you.', 'Where is the nearest station?', 'I have been learning German for a year.', 'School starts again tomorrow.'];
write('zh-en.vtt', vtt(ZH.map((zh, i) => `${zh}\n${EN[i]}`)));
write('bilingual.html', page('Bilingual', VIDEO('<track kind="subtitles" srclang="zh" label="中英双语" src="zh-en.vtt" default>')));
write('dark-1.html', page('Dark - Season 1 Episode 1', VIDEO()));
write('dark-2.html', page('Dark - Season 1 Episode 2', VIDEO()));

// ---------------------------------------------------------------- driving the browser
const b = await (browserName === 'firefox' ? launchFirefox : launchChromium)({ hidden: !args.includes('--visible') });
console.log(`${b.version}, local site ${site.origin}`);

const overlay = (part) => b.evaluate(part, () => {
  const host = document.querySelector('[data-mitaii="overlay"]');
  const r = host?.shadowRoot;
  const v = document.querySelector('video');
  return { has: !!r, line: r?.querySelector('.line')?.textContent ?? '', translation: r?.querySelector('.translation:not([hidden])')?.textContent ?? '', flash: r?.querySelector('.flash:not([hidden]), .toast:not([hidden])')?.textContent ?? '', scale: host?.style.getPropertyValue('--mitaii-scale') ?? '', t: v?.currentTime ?? 0 };
}).catch(() => null);

async function waitFor(part, check, what, seconds = 30) {
  let o;
  for (let i = 0; i < seconds * 2; i++) {
    o = await overlay(part);
    if (o && check(o)) return o;
    await sleep(500);
  }
  throw new Error(`${what} (last state ${JSON.stringify(o)})`);
}

let currentPage = '';
async function open(url) {
  // Firefox's driver loads a URL in the selected tab, which is the manager once it is open: move the video's own tab instead.
  const tabs = await b.tabs();
  if (currentPage && tabs.some((u) => u.includes(currentPage))) await b.evaluate(currentPage, (u) => { setTimeout(() => { location.href = u; }, 0); return 1; }, url, { timeout: 5000 }).catch(() => {});
  else await b.goto(url);
  const part = new URL(url).pathname;
  currentPage = part.slice(1);
  for (let i = 0; i < 60; i++) {
    if ((await b.tabs()).some((u) => u.includes(part)) && (await b.evaluate(part, () => document.readyState === 'complete', undefined, { timeout: 3000 }).catch(() => false))) return;
    await sleep(500);
  }
  throw new Error(`${url} did not load`);
}

const seek = (part, seconds) => b.evaluate(part, async (s) => {
  const v = document.querySelector('video');
  await new Promise((done) => { v.addEventListener('seeked', done, { once: true }); v.currentTime = s; setTimeout(done, 3000); });
  v.play().catch(() => {});
  return 1;
}, seconds);

/** Opens the subtitle manager with Shift+S (once; it follows the tab afterwards). */
async function openManager(part) {
  if ((await b.tabs()).some((u) => u.includes('/subtitles.html'))) return;
  await b.evaluate(part, () => { document.dispatchEvent(new KeyboardEvent('keydown', { key: 'S', shiftKey: true, bubbles: true })); return 1; });
  for (let i = 0; i < 20 && !(await b.tabs()).some((u) => u.includes('/subtitles.html')); i++) await sleep(500);
  await sleep(1500);
}

/** Runs in the manager page: storage and the background's messages. */
const manager = async (fn, arg) => {
  // Firefox's driver loses the manager window when the tab moves to another page: open it again.
  if (!(await b.tabs()).some((u) => u.includes('/subtitles.html'))) {
    await waitFor(currentPage, (o) => o.has, `no overlay on ${currentPage}`);
    await openManager(currentPage);
  }
  return b.evaluate('/subtitles.html', fn, arg);
};
const setLocal = (values) => manager(async (values) => { await (globalThis.browser ?? chrome).storage.local.set(values); return 1; }, values);
const setSettings = (patch) => manager(async (patch) => { const api = globalThis.browser ?? chrome; const { settings } = await api.storage.local.get('settings'); await api.storage.local.set({ settings: { ...(settings ?? {}), ...patch } }); return 1; }, patch);
const message = (msg) => manager(async (msg) => (globalThis.browser ?? chrome).runtime.sendMessage(msg), msg);
const sectionTracks = (index) => manager((index) => [...document.querySelectorAll('section')[index].querySelectorAll('.track')].map((t) => ({ text: t.innerText.replace(/\n+/g, ' | '), checked: t.querySelector('[data-checked]') != null || t.querySelector('[data-slot="radio"]')?.getAttribute('aria-checked') === 'true' })), index);
const pickTrack = (index, pattern) => manager(async ({ index, pattern }) => {
  const row = [...document.querySelectorAll('section')[index].querySelectorAll('.track')].find((t) => new RegExp(pattern).test(t.innerText));
  row.querySelector('[data-slot="radio"]').click();
  await new Promise((r) => setTimeout(r, 800));
  return 1;
}, { index, pattern });
const managerText = () => manager(() => document.body.innerText);
/** Waits until the subtitles' chosen track in the manager matches. */
async function waitForChosen(pattern, what, seconds = 40) {
  let tracks = [];
  for (let i = 0; i < seconds * 2; i++) {
    tracks = await sectionTracks(0).catch(() => []);
    if (tracks.some((t) => t.checked && pattern.test(t.text))) return tracks.find((t) => t.checked).text;
    await sleep(500);
  }
  const tabs = await b.tabs().catch(() => []);
  const text = await b.evaluate('/subtitles.html', () => document.body.innerText.slice(0, 400)).catch((e) => `(no manager: ${e.message})`);
  throw new Error(`${what}: ${JSON.stringify(tracks)} tabs ${JSON.stringify(tabs)} manager ${JSON.stringify(text)}`);
}

const failures = [];
async function step(name, fn) {
  if (!wanted(name)) return;
  try {
    const detail = await fn();
    console.log(`✓ ${name}${detail ? `: ${detail}` : ''}`);
  } catch (error) {
    failures.push(name);
    console.log(`✗ ${name}: ${error.message}`);
  }
}

try {
  await sleep(2000);
  await open(`${site.origin}/choice.html`);
  await waitFor('choice.html', (o) => o.has, 'no overlay on the choice page');
  await openManager('choice.html');
  // Start from the defaults whatever an earlier run left.
  await setLocal({ subtitleCleanup: null, subtitleSiteLook: {} });

  await step('choice', async () => {
    await seek('choice.html', 5.5);
    const o = await waitFor('choice.html', (o) => o.line === 'Wir gehen morgen zusammen ins Kino.' || o.line === GERMAN_LINES[Math.floor((o.t * 1000 - 1000) / 4000)], 'the human German track is not the one shown');
    const tracks = await sectionTracks(0);
    const chosen = tracks.find((t) => t.checked)?.text ?? '';
    if (!/^Deutsch \|/.test(chosen)) throw new Error(`chosen: ${chosen} of ${JSON.stringify(tracks)}`);
    const text = await managerText();
    const why = /Chosen because[^\n]*/.exec(text)?.[0];
    if (!why || !/best of 3 German tracks: subtitles made by people/.test(why)) throw new Error(`no reason, or the wrong one: ${why}`);
    if (!tracks.some((t) => /speech recognition/.test(t.text)) || !tracks.some((t) => /closed captions/.test(t.text))) throw new Error(`kinds not shown: ${JSON.stringify(tracks)}`);
    return `“${o.line}”; ${why}`;
  });

  await step('cleanup', async () => {
    await pickTrack(0, 'Hörgeschädigte');
    await seek('choice.html', 9.5);
    const clean = await waitFor('choice.html', (o) => o.line.includes(GERMAN_LINES[2].slice(0, 12)), 'the closed captions did not show');
    if (/Musik|MARIA/.test(clean.line)) throw new Error(`notes still shown: ${clean.line}`);
    const yours = /You chose this track\./.test(await managerText());
    if (!yours) throw new Error('the manager does not say the learner chose the track');
    await setLocal({ subtitleCleanup: { subtitles: { hearingImpaired: false, speakers: true, music: true }, translation: { hearingImpaired: false, speakers: false, music: false } } });
    const noted = await waitFor('choice.html', (o) => /Musik/.test(o.line), 'turning sound notes back on did not bring “[Musik]” back', 10);
    if (/MARIA/.test(noted.line)) throw new Error(`the speaker name came back too: ${noted.line}`);
    await setLocal({ subtitleCleanup: null });
    await waitFor('choice.html', (o) => !/Musik/.test(o.line) && o.line.length > 5, 'the default cleanup did not come back', 10);
    return `“${clean.line}” → “${noted.line}”`;
  });

  await step('copies', async () => {
    await open(`${site.origin}/copies.html`);
    await waitFor('copies.html', (o) => o.has, 'no overlay on the copies page');
    await sleep(4000);
    const tracks = (await sectionTracks(0)).filter((t) => t.text !== 'None');
    const german = tracks.filter((t) => /German|Deutsch|de\.vtt/.test(t.text));
    if (german.length !== 1) throw new Error(`expected one German entry, got ${JSON.stringify(tracks)}`);
    if (!/also found as/.test(german[0].text)) throw new Error(`the entry does not say it was found twice: ${german[0].text}`);
    return german[0].text;
  });

  await step('bilingual', async () => {
    await setSettings({ targetLang: 'zh', nativeLang: 'en', showTranslation: true });
    await open(`${site.origin}/bilingual.html`);
    await seek('bilingual.html', 5.5);
    const o = await waitFor('bilingual.html', (o) => /[一-鿿]/.test(o.line) && /[A-Za-z]{3}/.test(o.translation) && !o.line.includes(o.translation.slice(0, 8)) && !/[A-Z][a-z]+ [a-z]+/.test(o.line), 'the bilingual file was not split into Chinese subtitles and an English translation', 30);
    const tracks = await sectionTracks(0);
    const chosen = tracks.find((t) => t.checked)?.text ?? '';
    if (!/Chinese part/.test(chosen)) throw new Error(`the Chinese part is not chosen: ${JSON.stringify(tracks)}`);
    if (!tracks.some((t) => /two languages in one file/.test(t.text))) throw new Error('the whole file is not marked as bilingual');
    return `“${o.line}” / “${o.translation}”`;
  });
  await setSettings({ targetLang: 'de', nativeLang: 'en' }).catch(() => {});

  await step('look', async () => {
    await open(`${site.origin}/plain.html`);
    const before = await waitFor('plain.html', (o) => o.has && o.scale, 'no overlay on the plain page');
    await setLocal({ subtitleSiteLook: { '127.0.0.1': { scale: 1.7 } } });
    const after = await waitFor('plain.html', (o) => o.scale === '1.7', 'the look kept for this site was not applied', 10);
    const switchOn = await manager(() => {
      const row = [...document.querySelectorAll('.setting-row')].find((r) => /Only on 127\.0\.0\.1/.test(r.textContent));
      return row?.querySelector('[data-slot="switch"]')?.hasAttribute('data-checked') ?? null;
    });
    if (switchOn !== true) throw new Error(`the manager's “Only on 127.0.0.1” switch is ${switchOn}`);
    await setLocal({ subtitleSiteLook: {} });
    await waitFor('plain.html', (o) => o.scale === before.scale, 'the look for every site did not come back', 10);
    return `scale ${before.scale} → ${after.scale} → ${before.scale}`;
  });

  await step('memory', async () => {
    await message({ type: 'subs:forget', titleId: '127.0.0.1|dark' });
    await open(`${site.origin}/dark-1.html`);
    await waitFor('dark-1.html', (o) => o.has, 'no overlay on the Dark page');
    // The search form starts from the page's guess: Dark, season 1, episode 1.
    await manager(async () => {
      const field = (label) => [...document.querySelectorAll('.search [data-slot="field"]')].find((f) => f.querySelector('label')?.textContent === label).querySelector('input');
      const type = (input, value) => { Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(input, value); input.dispatchEvent(new Event('input', { bubbles: true })); };
      type(field('Title'), 'Dark'); type(field('Season'), '1'); type(field('Episode'), '1'); type(field('Year'), '');
      await new Promise((r) => setTimeout(r, 200));
      document.querySelector('.search [type="submit"]').click();
      return 1;
    });
    let rows = [];
    for (let i = 0; i < 40 && !rows.some((r) => /Addic7ed/.test(r)); i++) {
      await sleep(500);
      rows = await manager(() => [...document.querySelectorAll('.result')].map((r) => r.innerText.replace(/\n+/g, ' | ')));
    }
    if (!rows.some((r) => /Addic7ed/.test(r))) throw new Error(`Gestdown found nothing for Dark S01E01: ${JSON.stringify(rows.slice(0, 3))}`);
    await manager(() => { const row = [...document.querySelectorAll('.result')].find((r) => /Addic7ed/.test(r.textContent)); [...row.querySelectorAll('[data-slot="button"]')].find((x) => x.textContent.trim() === 'Use').click(); return 1; });
    await waitForChosen(/Addic7ed[\s\S]*\d{3,} lines/, 'the downloaded file did not become the subtitles');
    // Remembered, and the next episode fetched in advance from the same source.
    let listed;
    for (let i = 0; i < 60; i++) {
      listed = (await message({ type: 'subs:list' })).value;
      if (listed?.files.some((f) => f.episodeId === '127.0.0.1|dark|1|2' && f.prefetched)) break;
      await sleep(1000);
    }
    const here = listed.files.find((f) => f.episodeId === '127.0.0.1|dark|1|1');
    const next = listed.files.find((f) => f.episodeId === '127.0.0.1|dark|1|2');
    const title = listed.titles.find((x) => x.titleId === '127.0.0.1|dark');
    if (!here) throw new Error(`episode 1's file was not remembered: ${JSON.stringify(listed)}`);
    if (!next?.prefetched || next.provider !== 'gestdown') throw new Error(`episode 2 was not fetched in advance from Gestdown: ${JSON.stringify(title?.prefetch)} ${JSON.stringify(listed.files.map((f) => f.episodeId))}`);
    const text = await managerText();
    if (!/Remembered for this title/i.test(text) || !/Episode 2 is (fetched in advance|ready)/.test(text)) console.log(`  (the manager's memory section did not show episode 2 yet: ${/Remembered for this title[\s\S]{0,300}/i.exec(text)?.[0]})`);
    // Episode 2 shows its file by itself.
    await open(`${site.origin}/dark-2.html`);
    await waitForChosen(/fetched in advance/, 'episode 2 did not load its file fetched in advance');
    if (!/Chosen because you chose it for this title before/.test(await managerText())) throw new Error('no reason given for episode 2’s file');
    // Episode 1 again: its own file, as last time.
    await open(`${site.origin}/dark-1.html`);
    await waitForChosen(/your choice last time/, 'episode 1 did not load its remembered file again');
    return `episode 1: ${here.label} (${here.lines} lines); episode 2 in advance: ${next.label} (${next.lines} lines)`;
  });
} finally {
  await b.close();
  site.close();
}
console.log(failures.length ? `\n${failures.length} failed: ${failures.join(', ')}` : '\nall passed');
process.exitCode = failures.length ? 1 : 0;
