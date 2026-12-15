// End-to-end check on real YouTube: interactive subtitles, lookup, word
// states, mining and a review session.
//
//   node run.mjs <chromium|firefox> [--lang de|ja|zh] [--video <id>] [--seek <s>]
//                [--word <n>] [--shots <dir>] [--visible] [--auto]
//
// --auto (SUB-40): a video whose only captions in the language are YouTube's automatic ones
// (default: a German cooking video, CALLEkocht); the script checks the player lists no
// human-made track in the language before going on.
//
// It needs a full browser: YouTube serves empty captions to headless ones.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import { launchChromium, launchFirefox } from './lib/browsers.mjs';

const args = process.argv.slice(2);
const flag = (name, fallback) => { const i = args.indexOf(`--${name}`); return i < 0 ? fallback : args[i + 1]; };
const browserName = args[0];
if (!['chromium', 'firefox'].includes(browserName)) { console.error('usage: node run.mjs <chromium|firefox> [--lang de] [--video id] [--seek s] [--word n] [--shots dir] [--visible]'); process.exit(2); }
const lang = flag('lang', 'de');
const auto = args.includes('--auto');
// Easy German: human-made German, Japanese and Chinese tracks. With --auto: German captions made by
// YouTube's speech recognition only (CALLEkocht, a 10-minute cooking video; checked 2026-12-15).
const video = flag('video', auto ? '9hW62Hhc3WI' : 'ftLlGV4tGVc');
const seek = Number(flag('seek', auto ? 60 : lang === 'de' ? 95 : 120));
const pick = Number(flag('word', 4));
const shots = flag('shots');
const hidden = !args.includes('--visible');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const EXTENSION = fileURLToPath(new URL('../extension/', import.meta.url));

/** The language is a setting, and Firefox's debugging port cannot open the popup to change it, so the build starts in it. */
function build(target) {
  execFileSync('bunx', ['wxt', 'build', ...(browserName === 'firefox' ? ['-b', 'firefox'] : [])], { cwd: EXTENSION, stdio: 'ignore', env: { ...process.env, WXT_DEFAULT_TARGET: target } });
}

const YT = 'youtube.com/watch';
const REVIEW = '/review.html';
let step = 'start';
const say = (name, detail = '') => { step = name; console.log(`✓ ${name}${detail ? `: ${detail}` : ''}`); };

build(lang);
const b = await (browserName === 'firefox' ? launchFirefox : launchChromium)({ hidden });
console.log(`${b.version}, ${lang}, video ${video}`);
const shot = async (tab, name) => { if (shots) { fs.mkdirSync(shots, { recursive: true }); await b.screenshot(tab, `${shots}/${browserName}-${lang}-${name}.png`).catch((e) => console.log(`  (no screenshot ${name}: ${e.message})`)); } };

try {
  // The consent cookie skips YouTube's "Before you continue" page.
  await b.goto('https://www.youtube.com/robots.txt');
  await sleep(2500);
  await b.evaluate('youtube.com', () => { document.cookie = 'SOCS=CAISEwgDEgk2NzM5OTg2ODUaAmVuIAEaBgiA_LyaBg; domain=.youtube.com; path=/; secure; max-age=31536000'; return 1; });
  await b.goto(`https://www.youtube.com/watch?v=${video}`);

  // ---- subtitles appear (adverts can run for minutes first)
  step = 'subtitles';
  const overlay = () => b.evaluate(YT, () => {
    document.querySelector('.ytp-skip-ad-button, .ytp-ad-skip-button-modern')?.click();
    const v = document.querySelector('video'); const p = document.querySelector('#movie_player');
    if (v?.paused && !window.__kicked) { window.__kicked = 1; p?.playVideo?.(); }
    const r = document.querySelector('[data-mitaii="overlay"]')?.shadowRoot;
    return { has: !!r, message: r?.querySelector('.message')?.textContent, words: r ? r.querySelectorAll('.word').length : 0, t: v?.currentTime ?? 0, ad: !!p?.classList.contains('ad-showing'), error: document.querySelector('.ytp-error-content-wrap')?.textContent };
  }).catch(() => null);
  let seeked = false, last = '', o;
  for (let i = 0; i < 400; i++) {
    await sleep(1000);
    o = await overlay();
    if (o?.error) throw new Error(`YouTube refused to play: ${o.error.slice(0, 80)}`);
    if (o?.message && o.message !== last) console.log(`  ${(last = o.message)}`);
    if (o?.has && !o.message && !o.ad && !seeked && o.t > 0.5) { seeked = true; await b.evaluate(YT, (t) => { document.querySelector('video').currentTime = t; return 1; }, seek); continue; }
    if (seeked && o?.words > 2 && !o.message) break;
  }
  assert.ok(seeked && o?.words > 2, `no subtitle line appeared (last state ${JSON.stringify(o)})`);
  const line = await b.evaluate(YT, () => { const r = document.querySelector('[data-mitaii="overlay"]').shadowRoot; return { text: r.querySelector('.line').textContent, translation: r.querySelector('.translation')?.textContent, native: getComputedStyle(document.querySelector('.ytp-caption-window-container') ?? document.body).display }; });
  if (auto) {
    // The player's own list: the language must have only an automatic (speech-recognition) track.
    const tracks = await b.evaluate(YT, () => (document.querySelector('#movie_player')?.getPlayerResponse?.() ?? window.ytInitialPlayerResponse)?.captions?.playerCaptionsTracklistRenderer?.captionTracks?.map((t) => ({ lang: t.languageCode, kind: t.kind ?? 'manual', name: t.name?.simpleText ?? t.name?.runs?.[0]?.text ?? '' })) ?? null);
    const own = (tracks ?? []).filter((t) => t.lang === lang || t.lang.startsWith(`${lang}-`));
    assert.ok(own.length && own.every((t) => t.kind === 'asr'), `--auto needs a video whose ${lang} captions are all automatic; the player lists ${JSON.stringify(tracks)}`);
    const session = await b.evaluate(YT, () => { const r = document.querySelector('[data-mitaii="overlay"]').shadowRoot; return { message: r.querySelector('.message')?.textContent ?? '', words: [...r.querySelectorAll('.word')].map((w) => w.textContent).join(' ') }; });
    say('automatic captions', `the player lists ${own.map((t) => `${t.lang} “${t.name}” (${t.kind})`).join(', ')}; line “${line.text.slice(0, 60)}”${line.translation ? `; translation “${line.translation.slice(0, 50)}”` : '; no translation line'}${session.message ? `; note “${session.message}”` : ''}`);
  }
  say('subtitles', `${o.words} words · “${line.text.slice(0, 50)}”`);
  if (!auto) assert.ok(line.translation, 'the translation line is empty');

  // ---- hover a word: the video pauses and the meaning shows; click pins the full entry
  step = 'lookup';
  const looked = await b.evaluate(YT, async (pick) => {
    const r = document.querySelector('[data-mitaii="overlay"]').shadowRoot; const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
    const words = [...r.querySelectorAll('.word')]; const index = words[Math.min(pick, words.length - 1)].dataset.index;
    const cur = () => r.querySelector(`.word[data-index="${index}"]`);
    const text = (el) => el.innerText.replace(/\n+/g, ' | ');
    const out = { word: cur().textContent };
    r.querySelector('.stack').dispatchEvent(new MouseEvent('mouseenter'));
    cur().dispatchEvent(new MouseEvent('mouseover', { bubbles: true }));
    await sleep(1000);
    out.paused = document.querySelector('video').paused;
    out.popup = text(r.querySelector('.popup'));
    cur().click(); await sleep(800);
    out.pinned = text(r.querySelector('.popup'));
    return out;
  }, pick);
  assert.ok(looked.paused, 'hovering a word did not pause the video');
  assert.ok(looked.popup.length > looked.word.length + 3, `the popup has no meaning: ${looked.popup}`);
  assert.match(looked.pinned, /known/i);
  say('lookup', looked.popup.slice(0, 90));
  await shot(YT, 'lookup');

  // ---- mine the open word, refuse the duplicate, mine and undo the sentence
  step = 'mining';
  const key = (k) => b.evaluate(YT, async (k) => {
    document.dispatchEvent(new KeyboardEvent('keydown', { key: k.key, shiftKey: !!k.shift, bubbles: true }));
    await new Promise((r) => setTimeout(r, 900));
    const r = document.querySelector('[data-mitaii="overlay"]').shadowRoot; const t = r.querySelector('.toast');
    return { toast: t?.classList.contains('open') ? t.innerText.replace(/\n+/g, ' | ') : null, states: [...r.querySelectorAll('.word')].map((w) => w.className) };
  }, typeof k === 'string' ? { key: k } : k);
  const mined = await key('e');
  assert.match(mined.toast ?? '', /saved as a card/, `mining a word: ${mined.toast}`);
  assert.ok(mined.states.some((s) => s.includes('learning')), 'the mined word is not marked as learning');
  await shot(YT, 'mined');
  assert.match((await key('e')).toast ?? '', /already saved/);
  await key('Escape');
  assert.match((await key('e')).toast ?? '', /saved/i, 'mining the sentence');
  const undone = await key('z');
  assert.doesNotMatch(undone.toast ?? '', /saved as a card$/);
  assert.match((await key('e')).toast ?? '', /saved/i, 'mining the sentence again after undo');
  say('mining', mined.toast.slice(0, 80));

  // ---- Space plays and pauses once: YouTube in Firefox toggles on Space's keyup too, which undid our pause
  step = 'space';
  const spaced = await b.evaluate(YT, async () => {
    const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
    const v = document.querySelector('video'); const p = document.querySelector('#movie_player');
    p.focus();
    const out = [];
    for (let i = 0; i < 2; i++) {
      const before = v.paused; const events = [];
      const log = (e) => events.push(e.type);
      v.addEventListener('play', log); v.addEventListener('pause', log);
      const opts = { key: ' ', code: 'Space', keyCode: 32, which: 32, bubbles: true, composed: true, cancelable: true };
      const t = document.activeElement ?? document.body;
      if (t.dispatchEvent(new KeyboardEvent('keydown', opts))) t.dispatchEvent(new KeyboardEvent('keypress', { ...opts, charCode: 32 }));
      await sleep(50);
      t.dispatchEvent(new KeyboardEvent('keyup', opts));
      await sleep(1000);
      v.removeEventListener('play', log); v.removeEventListener('pause', log);
      out.push({ before, after: v.paused, events });
    }
    return out;
  });
  for (const s of spaced) assert.ok(s.before !== s.after && s.events.length === 1, `Space should toggle play once: ${JSON.stringify(spaced)}`);
  say('space', spaced.map((s) => s.events.join('')).join(' then '));

  // ---- review: the overlay's own shortcut opens the page
  step = 'review';
  await key({ key: 'R', shift: true });
  for (let i = 0; i < 20 && !(await b.tabs()).some((u) => u.includes(REVIEW)); i++) await sleep(500);
  await sleep(1500);
  const db = () => b.evaluate(REVIEW, async () => {
    const open = await new Promise((res, rej) => { const r = indexedDB.open('mitaii'); r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });
    const all = (s) => new Promise((res) => { const r = open.transaction(s).objectStore(s).getAll(); r.onsuccess = () => res(r.result); });
    const [cards, media, reviews, knowledge] = await Promise.all(['cards', 'media', 'reviews', 'knowledge'].map(all));
    const legacy = (await indexedDB.databases?.())?.map((d) => d.name).filter((n) => n?.startsWith('mitaii-dict-')) ?? [];
    open.close();
    return { cards: cards.map((c) => ({ id: c.id, kind: c.kind, status: c.status, due: c.due, stability: c.memory?.stability, gloss: c.gloss, scenes: c.scenes.length, frame: c.scenes[0]?.hasFrame, startMs: c.scenes[0]?.source.startMs })), frames: media.map((m) => m.data?.length ?? m.frame?.size ?? 0), reviews: reviews.length, learning: knowledge.filter((k) => k.state === 'learning').length, legacy };
  });
  const stored = await db();
  assert.equal(stored.cards.length, 2, `expected a word card and a sentence card: ${JSON.stringify(stored.cards)}`);
  const wordCard = stored.cards.find((c) => c.kind === 'word');
  assert.ok(wordCard?.gloss, 'the word card has no meaning');
  assert.ok(wordCard.startMs > 0, 'the card does not know where in the video it came from');
  assert.equal(stored.learning, 1);
  assert.deepEqual(stored.legacy, [], 'the old per-language dictionary databases still exist');
  if (!stored.frames.length) console.log('  (no video frame was captured)');

  const ui = () => b.evaluate(REVIEW, () => ({ sentence: document.querySelector('.sentence')?.textContent, marked: [...document.querySelectorAll('.sentence mark')].map((m) => m.textContent), answer: document.querySelector('.answer')?.innerText.replace(/\n+/g, ' | '), image: document.querySelector('.scene img')?.naturalWidth ?? 0, buttons: [...document.querySelectorAll('.answers [data-slot="button"]')].map((x) => x.innerText.replace(/\n+/g, ' ')), state: document.querySelector('.state')?.innerText.replace(/\n+/g, ' | ') }));
  const press = (k) => b.evaluate(REVIEW, async (k) => {
    const init = { key: k === 'Space' ? ' ' : k, code: k === 'Space' ? 'Space' : /\d/.test(k) ? `Digit${k}` : `Key${k.toUpperCase()}`, bubbles: true, cancelable: true };
    (document.activeElement ?? document.body).dispatchEvent(new KeyboardEvent('keydown', init));
    await new Promise((r) => setTimeout(r, 900));
    return 1;
  }, k);
  const front = await ui();
  assert.ok(front.sentence, 'the review page shows no card');
  assert.equal(front.answer, undefined, 'the answer is visible before it is revealed');
  await shot(REVIEW, 'front');
  await press('Space');
  const back = await ui();
  assert.ok(back.answer, 'revealing shows no answer');
  assert.equal(back.buttons.length, 4, `expected four answers: ${back.buttons}`);
  assert.match(back.buttons[0], /Again/); assert.match(back.buttons[3], /Easy/);
  await shot(REVIEW, 'back');
  // The word card and the sentence card come from the same line: sibling control (SRS-21, wave 7)
  // shows one of them today and holds the other until tomorrow.
  await press('1'); // again: the card comes back
  await press('z'); // undo that
  await press('Space'); await press('4'); // easy
  const end = await ui();
  const after = await db();
  assert.equal(after.reviews, 1, 'one answer should be logged after one undo');
  const answered = after.cards.filter((c) => c.status === 'review');
  assert.equal(answered.length, 1, `one card should be answered today: ${JSON.stringify(after.cards)}`);
  assert.ok(answered[0].due > Date.now() && answered[0].stability > 0, `the card was not scheduled: ${JSON.stringify(answered[0])}`);
  assert.ok(after.cards.some((c) => c.status === 'new'), `its sibling from the same line should wait until tomorrow: ${JSON.stringify(after.cards)}`);
  await shot(REVIEW, 'done');
  say('review', `${back.buttons.join(' · ')} → ${end.state?.slice(0, 60) ?? 'session finished'}`);

  // ---- card sound (MINE-04, MINE-26): play on, mine a line heard from its start, and its card gets the sound
  step = 'sound';
  const started = await b.evaluate(YT, () => {
    const r = document.querySelector('[data-mitaii="overlay"]').shadowRoot;
    r.querySelector('.stack').dispatchEvent(new MouseEvent('mouseleave'));
    window.__notes = [];
    const keep = (t) => t && window.__notes.at(-1) !== t && window.__notes.push(t);
    new MutationObserver(() => { keep(r.querySelector('.toast.open')?.innerText); keep(r.querySelector('.message:not([hidden])')?.textContent); }).observe(r, { subtree: true, childList: true, characterData: true, attributes: true });
    const player = document.querySelector('#movie_player');
    if (player?.playVideo) player.playVideo(); else document.querySelector('video').play();
    return { line: r.querySelector('.line')?.textContent ?? '', t: document.querySelector('video').currentTime };
  });
  // Wait for a line that starts after playback resumed, then mine it while it shows.
  let fresh;
  for (let i = 0; i < 60 && !fresh; i++) {
    await sleep(500);
    const now = await b.evaluate(YT, () => { const v = document.querySelector('video'); if (v.paused) document.querySelector('#movie_player')?.playVideo?.(); return { line: document.querySelector('[data-mitaii="overlay"]').shadowRoot.querySelector('.line')?.textContent ?? '', t: v.currentTime, paused: v.paused }; });
    if (now.line && now.line !== started.line && now.t > started.t + 1) fresh = now;
  }
  assert.ok(fresh, 'no new line after resuming playback');
  // Two lines on: the one after `fresh` starts while we watch, so all of it is heard.
  let heard;
  for (let i = 0; i < 60 && !heard; i++) {
    await sleep(500);
    const now = await b.evaluate(YT, () => ({ line: document.querySelector('[data-mitaii="overlay"]').shadowRoot.querySelector('.line')?.textContent ?? '', t: document.querySelector('video').currentTime }));
    if (now.line && now.line !== fresh.line) heard = now;
  }
  assert.ok(heard, 'the video did not reach another line');
  await sleep(700);
  const minedSound = await key('e');
  assert.match(minedSound.toast ?? '', /saved/i, `mining the heard line: ${minedSound.toast}`);
  let sound;
  for (let i = 0; i < 40 && !sound?.decodedMs; i++) {
    await sleep(1000);
    sound = await b.evaluate(REVIEW, async (sentence) => {
      const open = await new Promise((res) => { const r = indexedDB.open('mitaii'); r.onsuccess = () => res(r.result); });
      const all = (s) => new Promise((res) => { const r = open.transaction(s).objectStore(s).getAll(); r.onsuccess = () => res(r.result); });
      const [cards, media] = await Promise.all([all('cards'), all('media')]);
      open.close();
      const scene = cards.flatMap((c) => c.scenes).find((s) => s.sentence.replace(/\s+/g, ' ').trim() === sentence.replace(/\s+/g, ' ').trim());
      const record = scene?.hasAudio && media.find((m) => m.id === scene.id);
      if (!record?.audio) return { scene: Boolean(scene), hasAudio: Boolean(scene?.hasAudio) };
      const a = record.audio;
      const decoded = await new OfflineAudioContext(1, 1, 48000).decodeAudioData(await (await fetch(a.data)).arrayBuffer());
      const ch = decoded.getChannelData(0);
      const from = Math.floor((a.clipStartMs / 1000) * decoded.sampleRate), to = Math.min(ch.length, Math.floor((a.clipEndMs / 1000) * decoded.sampleRate));
      let sum = 0;
      for (let k = from; k < to; k++) sum += ch[k] * ch[k];
      return { mime: a.mime, decodedMs: Math.round(decoded.duration * 1000), clipMs: a.clipEndMs - a.clipStartMs, lineMs: a.lineEndMs - a.lineStartMs, speech: a.speech, rms: Math.sqrt(sum / Math.max(1, to - from)), origin: a.origin };
    }, heard.line).catch((e) => ({ error: e.message }));
  }
  if (!sound?.decodedMs) sound = { ...sound, overlay: await b.evaluate(YT, () => ({ notes: window.__notes, t: document.querySelector('video').currentTime, paused: document.querySelector('video').paused })).catch((e) => e.message) };
  assert.ok(sound?.decodedMs && sound.rms > 0.005, `the card mined from “${heard.line}” got no sound: ${JSON.stringify(sound)}`);
  say('sound', `“${heard.line.slice(0, 40)}”: ${sound.mime}, ${sound.clipMs} ms played for a ${sound.lineMs} ms line (speech found: ${sound.speech}), RMS ${sound.rms.toFixed(3)}, from the ${sound.origin}`);
  console.log(`\nPASS ${browserName} ${lang}`);
} catch (error) {
  await shot(step === 'review' ? REVIEW : YT, 'failure');
  console.error(`\nFAIL ${browserName} ${lang} at "${step}": ${error.message}`);
  process.exitCode = 1;
} finally {
  await b.close().catch(() => {});
  if (lang !== 'de') build('de');
}
