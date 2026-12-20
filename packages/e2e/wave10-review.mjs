// Reviews, wave 10 (W50), on the local site with a fresh profile and the usual test build:
//
// - mine      A line of a video whose sound is the line (espeak-ng when installed, else a tone) is
//             mined with E; the card gets its recorded sound. It is then made a stable word card for
//             "Kino" (its line, sound and picture kept), as weeks of reviews would.
// - listen    SRS-05: the card, two weeks stable, is asked by ear: no text before the answer; Play
//             again plays the card's own recording, and that sound is not silent (decoded and measured
//             in the page).
// - cloze     SRS-06: at its next repetition (mature) it is a gap in the line while the line plays; the
//             blank hides "Kino"; the sound played is the recording again, not silent.
// - typed     SRS-18: with typed answers on for German, the field takes focus; "Kno" is nearly right:
//             the difference is shown, "Hard" is proposed and focused, and Space takes it.
// - fit       SRS-02: a generated review log (a forgetful learner, about 90 cards) is fitted
//             by itself on the review page in a worker; the note says what changes in reviews a day;
//             "Back to the standard curve" turns it off; on the cards page's Memory view the own curve
//             is used again and a fit on demand runs.
// - book      READ-22: a word mined in the reader's seventh paragraph comes up with its paragraph on
//             the answer side; "Open the book here" opens the reader at that paragraph.
//
//   node wave10-review.mjs <chromium|firefox> [--shots dir] [--only mine,listen,...] [--no-build]
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { CLICK, setUp, sleep } from './lib/harness.mjs';
import { cueStart, GERMAN_LINES } from './lib/site.mjs';

const h = await setUp('wave10-review.mjs');
const { b, site } = h;
const DAY = 86_400_000;
const facts = {};

// ------------------------------------------------------------------ fixtures

// A video whose sound is each German line from the line's start (as in media.mjs).
const LINE_MS = 3500;
const hasEspeak = (() => { try { execFileSync('sh', ['-c', 'command -v espeak-ng'], { stdio: 'ignore' }); return true; } catch { return false; } })();
let audioInput;
if (hasEspeak) {
  const voices = GERMAN_LINES.map((text, i) => {
    const file = path.join(site.dir, `w10-line${i}.wav`);
    execFileSync('espeak-ng', ['-v', 'de', '-s', '165', '-a', '120', '-w', file, text]);
    return file;
  });
  const filters = voices.map((_, i) => `[${i + 1}:a]silenceremove=start_periods=1:start_threshold=-45dB,atrim=0:${(LINE_MS - 100) / 1000},adelay=${cueStart(i)}:all=1,apad=whole_dur=60[a${i}]`);
  audioInput = { inputs: voices.flatMap((f) => ['-i', f]), filter: `${filters.join(';')};${voices.map((_, i) => `[a${i}]`).join('')}amix=inputs=${voices.length}:normalize=0,aresample=48000[aout]` };
}
execFileSync('ffmpeg', ['-y', '-loglevel', 'error',
  '-f', 'lavfi', '-i', 'color=c=0x334455:s=640x360:r=25:d=30',
  ...(audioInput
    ? [...audioInput.inputs, '-filter_complex', audioInput.filter, '-map', '0:v', '-map', '[aout]']
    : ['-f', 'lavfi', '-i', "aevalsrc='0.4*sin(2*PI*220*t)*(0.6+0.4*sin(2*PI*4*t))*gte(t\\,1)*lt(mod(t-1\\,4)\\,3.5)':s=48000:d=30"]),
  '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-b:a', '96k', '-t', '30', '-movflags', '+faststart', path.join(site.dir, 'w10.mp4')]);
fs.writeFileSync(path.join(site.dir, 'w10.html'), `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Wave 10 video</title><style>body{margin:0;background:#111} video{display:block;width:960px;margin:20px auto}</style></head><body><video id="v" src="w10.mp4" controls autoplay playsinline><track kind="subtitles" srclang="de" label="Deutsch" src="de.vtt" default></video></body></html>`);

// The reader's text: eight paragraphs, so the seventh is well below the first screen.
const BOOK = [
  'Am Morgen sitzt die Katze auf dem Dach. Der Hund schläft noch im Garten, und die Sonne scheint warm.',
  'Später kommt der Briefträger. Er bringt einen Brief von meiner Schwester, die in Berlin wohnt.',
  'Wir trinken zusammen Kaffee und sprechen über die Ferien. Das Wetter ist schön, aber kalt.',
  'Am Nachmittag gehen wir in den Park. Viele Kinder spielen dort mit ihren Freunden.',
  'Mein Bruder fährt mit dem Fahrrad in die Stadt. Er kauft Brot, Käse und frisches Obst.',
  'Am Abend kochen wir eine Suppe. Danach lesen wir ein Buch und hören leise Musik.',
  'Der Zug kommt pünktlich am Bahnhof an. Meine Tante steigt aus und winkt uns fröhlich zu.',
  'Wir gehen zusammen nach Hause. Es ist schon dunkel, und die Sterne leuchten am Himmel.',
].map((p) => `${p} ${p}`).join('\n\n');

// ------------------------------------------------------------------ page-side helpers

/** Changes one card; other cards that would be due within a day move ten days on, so the card comes first. */
const PATCH_CARD = async ([id, patch]) => {
  const DAY = 86_400_000;
  const now = Date.now();
  const db = await new Promise((res, rej) => { const r = indexedDB.open('mitaii'); r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });
  try {
    const tx = db.transaction('cards', 'readwrite');
    const store = tx.objectStore('cards');
    const all = await new Promise((res, rej) => { const r = store.getAll(); r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });
    let found;
    for (const c of all) {
      if (c.id === id) store.put((found = { ...c, ...patch, scenes: patch.scenes ?? c.scenes }));
      else if (c.status === 'review' && c.due < now + DAY) store.put({ ...c, due: now + 10 * DAY, ...(c.memory && { memory: { ...c.memory, due: now + 10 * DAY } }) });
    }
    await new Promise((res, rej) => { tx.oncomplete = res; tx.onerror = () => rej(tx.error); });
    if (!found) throw new Error(`no card ${id}`);
    return found;
  } finally { db.close(); }
};

/** From now on, every play() of a media element in the page is kept in `window.__plays`. */
const RECORD_PLAYS = () => {
  if (window.__plays) return 1;
  window.__plays = [];
  const play = HTMLMediaElement.prototype.play;
  HTMLMediaElement.prototype.play = function () {
    const entry = { src: this.src, at: this.currentTime, ok: null };
    window.__plays.push(entry);
    const p = play.call(this);
    p.then(() => (entry.ok = true), (e) => (entry.ok = String(e)));
    return p;
  };
  return 1;
};

/** The last played sound, decoded: its length and how loud the 1.5 s from where it started are. */
const LAST_SOUND = async () => {
  const last = window.__plays?.at(-1);
  if (!last) return { error: 'nothing played' };
  if (last.ok !== true) return { error: `play() not settled or refused: ${last.ok}` };
  const bytes = await (await fetch(last.src)).arrayBuffer();
  const decoded = await new OfflineAudioContext(1, 1, 48000).decodeAudioData(bytes);
  const data = decoded.getChannelData(0);
  const from = Math.floor(last.at * decoded.sampleRate);
  const to = Math.min(data.length, from + Math.floor(1.5 * decoded.sampleRate));
  let sum = 0;
  for (let i = from; i < to; i++) sum += data[i] * data[i];
  return { plays: window.__plays.length, startS: last.at, durationS: decoded.duration, rms: Math.sqrt(sum / Math.max(1, to - from)), dataUrl: last.src.startsWith('data:') };
};

const CARD_STATE = () => {
  const card = document.querySelector('article.card');
  if (!card) return null;
  return {
    stage: card.dataset.stage,
    kind: card.dataset.kind,
    prompt: card.querySelector('.prompt')?.innerText.replace(/\s+/g, ' ').trim() ?? '',
    sentence: card.querySelector('.sentence')?.innerText ?? null,
    blanks: card.querySelectorAll('.sentence .blank').length,
    answer: !!card.querySelector('.answer'),
    typedInput: !!card.querySelector('.typed-form input'),
    focusInInput: document.activeElement?.matches?.('.typed-form input') ?? false,
    feedback: card.querySelector('.typed-feedback')?.innerText.replace(/\s+/g, ' ').trim() ?? null,
    verdict: card.querySelector('.typed-feedback')?.dataset.verdict ?? null,
    proposed: card.querySelector('[data-proposed]')?.dataset.rating ?? null,
    focused: document.activeElement?.dataset?.rating ?? null,
    context: card.querySelector('.context')?.innerText.replace(/\s+/g, ' ').trim() ?? null,
    contextMark: card.querySelector('.context mark')?.textContent ?? null,
    open: [...card.querySelectorAll('.scene-actions a')].map((a) => ({ text: a.textContent.trim(), href: a.href })),
  };
};

const TYPE = ([selector, value]) => {
  const input = document.querySelector(selector);
  if (!input) throw new Error(`no ${selector}`);
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(input, value);
  input.dispatchEvent(new Event('input', { bubbles: true }));
  return 1;
};

const KEY = (key) => {
  const code = key === ' ' ? 'Space' : key.length === 1 ? `Key${key.toUpperCase()}` : key;
  document.dispatchEvent(new KeyboardEvent('keydown', { key, code, bubbles: true }));
  return 1;
};

const LINE = () => {
  const r = document.querySelector('[data-mitaii="overlay"]')?.shadowRoot;
  const line = r?.querySelector('.line');
  return line && !line.hidden ? line.textContent : null;
};

/** Writes a forgetful learner's answers into the review log (as reviews would have), weeks ago. */
const SEED_LOG = async ({ cards, perCard, until }) => {
  const DAY = 86_400_000;
  let s = 12345;
  const rand = () => { s ^= s << 13; s ^= s >>> 17; s ^= s << 5; return (s >>> 0) / 4294967296; };
  const db = await new Promise((res, rej) => { const r = indexedDB.open('mitaii'); r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });
  try {
    const tx = db.transaction('reviews', 'readwrite');
    const store = tx.objectStore('reviews');
    let written = 0;
    for (let c = 0; c < cards; c++) {
      // This learner forgets twice as fast as the standard curve expects.
      let at = until - 200 * DAY + c * DAY;
      let interval = 1;
      let truth = 0.6;
      let memory;
      for (let k = 0; k < perCard; k++) {
        const first = k === 0;
        const recalled = first ? rand() < 0.5 : rand() < Math.pow(0.9, interval / truth);
        const rating = recalled ? (rand() < 0.15 ? 'easy' : 'good') : 'again';
        const after = { stability: interval, difficulty: 5, stabilityFast: interval, lastReview: at, due: at + interval * DAY, reps: k + 1, lapses: 0 };
        store.add({ cardId: `w:de:fit${c}`, lang: 'de', at, rating, ms: 6000, before: { status: first ? 'new' : 'review', due: at, ...(memory && { memory }) }, after });
        written++;
        memory = after;
        if (recalled) { truth *= 2.2; interval = Math.max(1, Math.round(interval * 2.5)); } else { truth = Math.max(0.3, truth * 0.5); interval = 1; }
        at += interval * DAY + Math.floor(rand() * 6) * 3_600_000;
        if (at > until) break;
      }
    }
    await new Promise((res, rej) => { tx.oncomplete = res; tx.onerror = () => rej(tx.error); });
    return written;
  } finally { db.close(); }
};

/** Word cards under review, due over the next month (none today), as a learner's deck would be. */
const SEED_CARDS = async (count) => {
  const DAY = 86_400_000;
  const now = Date.now();
  const db = await new Promise((res, rej) => { const r = indexedDB.open('mitaii'); r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });
  try {
    const tx = db.transaction('cards', 'readwrite');
    for (let i = 0; i < count; i++) {
      const id = `w:de:deck${i}`;
      const stability = 2 + (i % 40);
      const due = now + (1 + (i % 30)) * DAY;
      const scene = { id: `${id}#1`, sentence: `Satz ${i}.`, marks: [[0, 4]], source: { site: 'youtube', id: 'deck', title: 'Deck', url: 'https://www.youtube.com/watch?v=deck', startMs: i * 1000, endMs: i * 1000 + 2000 }, hasFrame: false, at: now - 60 * DAY };
      tx.objectStore('cards').put({ id, lang: 'de', kind: 'word', itemKey: `deck${i}|x`, headword: `Deck${i}`, gloss: `deck ${i}`, scenes: [scene], created: now - 60 * DAY, introduced: now - 60 * DAY, status: 'review', due, memory: { stability, difficulty: 5, stabilityFast: stability, lastReview: due - stability * DAY, due, reps: 4, lapses: 0 } });
    }
    await new Promise((res, rej) => { tx.oncomplete = res; tx.onerror = () => rej(tx.error); });
    return count;
  } finally { db.close(); }
};

// The reader page's helpers (as in wave9-read.mjs).
const PASTE = (text) => {
  const area = document.querySelector('textarea');
  if (!area) throw new Error('no textarea');
  Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set.call(area, text);
  area.dispatchEvent(new Event('input', { bubbles: true }));
  return area.value.length;
};
const READER = () => {
  const content = document.querySelector('.reader-content');
  return { words: content?.querySelectorAll('span.w').length ?? 0, blocks: content?.querySelectorAll('.rblock').length ?? 0, toast: document.querySelector('.reader-toast')?.innerText.replace(/\s+/g, ' ').trim() ?? null, url: location.href };
};
const HOVER = (text) => {
  const w = [...document.querySelectorAll('.reader-content span.w')].find((x) => x.textContent === text);
  if (!w) throw new Error(`no word ${text}`);
  w.scrollIntoView({ block: 'center' });
  w.dispatchEvent(new MouseEvent('mouseover', { bubbles: true }));
  return 1;
};
const CLICK_WORD = (text) => {
  const w = [...document.querySelectorAll('.reader-content span.w')].find((x) => x.textContent === text);
  if (!w) throw new Error(`no word ${text}`);
  w.dispatchEvent(new MouseEvent('click', { bubbles: true }));
  return 1;
};
/** Where the reader's paragraph `b` is on screen, against the scroller's box. */
const PLACE = (block) => {
  const el = document.querySelector(`.reader-content .rblock[data-b="${block}"]`);
  const scroller = document.querySelector('.reader-scroller');
  if (!el || !scroller || !document.querySelector('.reader-content span.w')) return null;
  const r = el.getBoundingClientRect();
  const v = scroller.getBoundingClientRect();
  return { top: Math.round(r.top - v.top), viewHeight: Math.round(v.height), scrollTop: Math.round(scroller.scrollTop), text: el.textContent.slice(0, 40) };
};

// ------------------------------------------------------------------ helpers

const storageGet = (key) => h.inExtension(async (k) => (await (globalThis.browser ?? chrome).storage.local.get(k))[k] ?? null, key);
const storageSet = (items) => h.inExtension(async (x) => { await (globalThis.browser ?? chrome).storage.local.set(x); return 1; }, items);
const KINO = 'Wir gehen morgen zusammen ins Kino.';

/** A stable memory, due an hour ago, at the given repetition. */
const memoryAt = (stability, reps) => {
  const now = Date.now();
  return { stability, difficulty: 5, stabilityFast: stability, lastReview: now - stability * DAY, due: now - 3_600_000, reps, lapses: 0 };
};

/** Opens the review page fresh and waits for a card (or the given stage). */
async function reviewPage(origin, stage) {
  await h.open(`${origin}/review.html`);
  return h.until(async () => {
    const s = await h.evaluate('/review.html', CARD_STATE);
    return s && (!stage || s.stage === stage) ? s : { error: `card: ${JSON.stringify(s)}` };
  }, `the review page did not ask the card${stage ? ` as ${stage}` : ''}`, 30);
}

try {
  // The welcome page stays open (as in wave7-review.mjs): Firefox has been seen to drop the helper
  // tab, and the welcome page is the extension page it is opened again from.
  const origin = await h.extensionOrigin();

  // ------------------------------------------------------------------ mine
  if (h.wants('mine') || h.wants('listen') || h.wants('cloze') || h.wants('typed')) {
    h.step = 'mine';
    await h.open(`${site.origin}/w10.html`);
    await h.until(() => h.evaluate('w10.html', LINE), 'no subtitle line over the video', 30);
    await h.evaluate('w10.html', async () => { const v = document.querySelector('video'); v.currentTime = 3; await v.play().catch(() => {}); return 1; });
    await h.until(() => h.evaluate('w10.html', () => (document.querySelector('video').currentTime > 6.9 ? 1 : null)), 'the video did not play to line 2', 20);
    const line = await h.evaluate('w10.html', LINE);
    assert.equal(line, KINO);
    await h.evaluate('w10.html', KEY, 'e');
    await h.until(() => h.evaluate('w10.html', () => (document.querySelector('video').currentTime > 11 ? 1 : null)), 'the video stopped before the line ended', 20);
    const card = await h.until(async () => {
      const c = (await h.records('cards')).find((x) => x.scenes?.[0]?.sentence === KINO);
      return c?.scenes[0].hasAudio ? c : { error: c ? 'no sound yet' : 'no card' };
    }, 'the mined card got no sound', 40);
    facts.cardId = card.id;
    // Weeks of reviews later: a word card for "Kino" in its line, with the line's sound and picture.
    const at = KINO.indexOf('Kino');
    facts.scenes = card.scenes.map((s) => ({ ...s, marks: [[at, at + 4]] }));
    await h.inExtension(PATCH_CARD, [card.id, { kind: 'word', headword: 'Kino', itemKey: 'kino|noun', gloss: 'cinema', status: 'review', introduced: Date.now() - 40 * DAY, scenes: facts.scenes, memory: memoryAt(16, 1), due: Date.now() - 3_600_000 }]);
    h.say('mine', `“${line}” mined with E (${hasEspeak ? 'spoken by espeak-ng' : 'a tone'}); the card has its recording; made a word card for “Kino”, ${card.scenes[0].hasFrame ? 'picture kept' : 'no picture'}`);
  }

  // ------------------------------------------------------------------ listen
  if (h.wants('listen') && facts.cardId) {
    h.step = 'listen';
    const q = await reviewPage(origin, 'listen');
    assert.equal(q.sentence, null, `the listening question shows text: ${q.sentence}`);
    assert.equal(q.answer, false);
    await h.evaluate('/review.html', RECORD_PLAYS);
    await h.evaluate('/review.html', CLICK, ['^Play again']);
    const sound = await h.until(() => h.evaluate('/review.html', LAST_SOUND), 'Play again played nothing', 15);
    assert.ok(sound.rms > 0.01, `the sound played is silent: ${JSON.stringify(sound)}`);
    await h.shot('/review.html', 'listen');
    await h.evaluate('/review.html', KEY, ' ');
    const shown = await h.until(async () => { const s = await h.evaluate('/review.html', CARD_STATE); return s?.answer ? s : null; }, 'Space did not show the answer');
    assert.match(shown.sentence ?? '', /Kino/);
    await h.evaluate('/review.html', KEY, ' ');
    const logged = await h.until(async () => (await h.records('reviews')).find((r) => r.cardId === facts.cardId) ?? null, 'the answer was not logged');
    h.say('listen', `asked by ear: “${q.prompt}”, no text before the answer; Play again played the card's recording (${sound.durationS.toFixed(1)} s, from ${sound.startS.toFixed(2)} s, RMS ${sound.rms.toFixed(3)}); answered ${logged.rating}`);
  }

  // ------------------------------------------------------------------ cloze
  if (h.wants('cloze') && facts.cardId) {
    h.step = 'cloze';
    await h.inExtension(PATCH_CARD, [facts.cardId, { status: 'review', memory: memoryAt(30, 2), due: Date.now() - 3_600_000 }]);
    const q = await reviewPage(origin, 'audioCloze');
    assert.equal(q.blanks, 1, JSON.stringify(q));
    assert.ok(q.sentence.startsWith('Wir gehen morgen zusammen ins') && !q.sentence.includes('Kino'), q.sentence);
    await h.evaluate('/review.html', RECORD_PLAYS);
    await h.evaluate('/review.html', KEY, 'a');
    const sound = await h.until(() => h.evaluate('/review.html', LAST_SOUND), 'A played nothing', 15);
    assert.ok(sound.rms > 0.01, `the sound played is silent: ${JSON.stringify(sound)}`);
    await h.shot('/review.html', 'cloze');
    h.say('cloze', `a gap by ear: “${q.sentence.trim()}” (“${q.prompt}”); A played the recording (RMS ${sound.rms.toFixed(3)})`);
  }

  // ------------------------------------------------------------------ typed
  if (h.wants('typed') && facts.cardId) {
    h.step = 'typed';
    const settings = (await storageGet('reviewSettings')) ?? {};
    await storageSet({ reviewSettings: { ...settings, typedLangs: ['de'] } });
    await h.inExtension(PATCH_CARD, [facts.cardId, { status: 'review', memory: memoryAt(30, 0), due: Date.now() - 3_600_000 }]);
    const q = await reviewPage(origin, 'produce');
    assert.ok(q.typedInput, JSON.stringify(q));
    await h.until(async () => ((await h.evaluate('/review.html', CARD_STATE)).focusInInput ? 1 : null), 'the typing field did not take focus', 5);
    await h.evaluate('/review.html', TYPE, ['.typed-form input', 'Kno']);
    await h.evaluate('/review.html', () => { document.querySelector('.typed-form').requestSubmit(); return 1; });
    const checked = await h.until(async () => { const s = await h.evaluate('/review.html', CARD_STATE); return s?.verdict ? s : null; }, 'the typed answer was not checked', 10);
    assert.equal(checked.verdict, 'close', JSON.stringify(checked));
    assert.equal(checked.proposed, 'hard');
    assert.equal(checked.focused, 'hard', 'the proposed answer does not have focus');
    await h.shot('/review.html', 'typed');
    const before = (await h.records('reviews')).filter((r) => r.cardId === facts.cardId).length;
    await h.evaluate('/review.html', KEY, ' ');
    const answered = await h.until(async () => { const list = (await h.records('reviews')).filter((r) => r.cardId === facts.cardId); return list.length > before ? list.at(-1) : null; }, 'Space did not answer', 10);
    assert.equal(answered.rating, 'hard');
    await storageSet({ reviewSettings: { ...settings, typedLangs: [] } });
    h.say('typed', `the field took focus; “Kno” → “${checked.feedback.slice(0, 120)}”; Hard proposed and focused; Space answered ${answered.rating}`);
  }

  // ------------------------------------------------------------------ fit
  if (h.wants('fit')) {
    h.step = 'fit';
    const written = await h.inExtension(SEED_LOG, { cards: 90, perCard: 11, until: Date.now() - 40 * DAY });
    // Cards under review over the coming month, so the two curves' workloads can be compared.
    await h.inExtension(SEED_CARDS, 300);
    const input = await h.message({ type: 'reviews:fitInput', lang: 'de', withHistories: false });
    assert.ok(input.reviews >= input.min, `${input.reviews} reviews to learn from, ${input.min} needed`);
    // The review page fits by itself (no fit yet, enough reviews), in a worker, and says what changed.
    const started = Date.now();
    await h.open(`${origin}/review.html`);
    const note = await h.until(async () => {
      const text = await h.evaluate('/review.html', () => document.querySelector('.fit-note')?.innerText.replace(/\s+/g, ' ').trim() ?? null);
      return text ?? { error: 'no note yet' };
    }, 'no note after the automatic fit', 180);
    const autoMs = Date.now() - started;
    const auto = (await storageGet('srsParameters'))?.de;
    assert.ok(auto?.active && auto.parameters.length >= 19, JSON.stringify(auto)?.slice(0, 300));
    assert.ok(auto.after.logLoss < auto.before.logLoss, JSON.stringify({ before: auto.before, after: auto.after }));
    assert.match(note, /own memory curve/);
    assert.ok(auto.workload.before > 0, `no reviews planned to compare: ${JSON.stringify(auto.workload)}`);
    await h.shot('/review.html', 'fit-note');
    await h.evaluate('/review.html', CLICK, ['^Back to the standard curve$', '.fit-note']);
    await h.until(async () => ((await storageGet('srsParameters'))?.de?.active === false ? 1 : null), 'going back to the standard curve did not stick', 10);
    // The Memory view: kept but not used; use it again; fit on demand.
    await h.open(`${origin}/cards.html#memory`);
    const status = await h.until(() => h.evaluate('/cards.html', () => document.querySelector('.fit-status')?.textContent ?? null), 'the Memory view did not draw', 20);
    assert.match(status, /kept but not used/);
    await h.evaluate('/cards.html', CLICK, ['^Use my curve$']);
    await h.until(async () => ((await storageGet('srsParameters'))?.de?.active ? 1 : null), '“Use my curve” did not stick', 10);
    const t0 = Date.now();
    await h.evaluate('/cards.html', CLICK, ['^Fit to my reviews$']);
    const message = await h.until(async () => {
      const m = await h.evaluate('/cards.html', () => document.querySelector('.fit-message')?.textContent ?? '');
      return m && !/Fitting/.test(m) ? m : null;
    }, 'the fit on demand said nothing', 180);
    const manualMs = Date.now() - t0;
    assert.doesNotMatch(message, /did not run/, message);
    const page = await h.evaluate('/cards.html', () => document.querySelector('.memory-part')?.innerText.replace(/\n+/g, ' | ') ?? '');
    await h.shot('/cards.html', 'memory');
    const w = auto.workload;
    h.say('fit', `${written} reviews generated; the review page fitted by itself in ${(autoMs / 1000).toFixed(1)} s: log loss ${auto.before.logLoss.toFixed(3)} → ${auto.after.logLoss.toFixed(3)}, ${w.before} → ${w.after} reviews a day; note “${note.slice(0, 160)}”; back to the standard curve and used again; on demand (${(manualMs / 1000).toFixed(1)} s): “${message.slice(0, 160)}”`);
    h.note(`Memory view: ${page.slice(0, 400)}`);
  }

  // ------------------------------------------------------------------ book
  if (h.wants('book')) {
    h.step = 'book';
    await h.open(`${origin}/reader.html`);
    await h.until(() => h.evaluate('/reader.html', () => document.querySelector('textarea') && 1), 'the reader start screen did not draw');
    await h.evaluate('/reader.html', PASTE, BOOK);
    await sleep(200);
    await h.evaluate('/reader.html', CLICK, ['^Read this text$']);
    await h.until(async () => { const s = await h.evaluate('/reader.html', READER); return s.words > 30 ? s : null; }, 'the pasted text was not analysed');
    await h.evaluate('/reader.html', HOVER, 'Bahnhof');
    await sleep(700);
    await h.evaluate('/reader.html', CLICK_WORD, 'Bahnhof');
    await sleep(400);
    await h.evaluate('/reader.html', KEY, 'e');
    const card = await h.until(async () => (await h.records('cards')).find((c) => c.scenes?.some((s) => s.source?.site === 'reader' && s.sentence.includes('Bahnhof'))) ?? null, 'no reader card for Bahnhof', 20);
    const scene = card.scenes.find((s) => s.source.site === 'reader');
    assert.match(scene.source.url, /[?&]b=6\b/, scene.source.url);
    await h.inExtension(PATCH_CARD, [card.id, { status: 'review', memory: memoryAt(3, 1), due: Date.now() - 3_600_000 }]);
    await reviewPage(origin);
    await h.evaluate('/review.html', CLICK, ['Show answer']);
    const shown = await h.until(async () => { const s = await h.evaluate('/review.html', CARD_STATE); return s?.answer && s.context ? s : { error: JSON.stringify(s) }; }, 'the answer showed no paragraph', 10);
    assert.ok(shown.context.includes('Meine Tante steigt aus'), shown.context);
    assert.equal(shown.contextMark, scene.sentence);
    const link = shown.open.find((o) => /Open the book here/.test(o.text));
    assert.ok(link, JSON.stringify(shown.open));
    assert.ok(link.href.startsWith(`${origin}/reader.html?doc=`) && /[?&]b=6\b/.test(link.href), link.href);
    await h.shot('/review.html', 'book-answer');
    const before = (await b.tabs()).length;
    await h.evaluate('/review.html', CLICK, ['Open the book here', 'article.card', 'a']);
    let opened = await h.until(async () => ((await b.tabs()).length > before ? 1 : null), 'no new tab', 6).then(() => true, () => false);
    const part = link.href.replace(origin, '');
    if (!opened) {
      h.note('the link opened no new tab (a script click is not a learner click here); following the same address in this tab');
      await h.open(link.href);
    }
    const place = await h.until(async () => {
      const p = await h.evaluate(part, PLACE, 6);
      return p && p.top >= -5 && p.top < p.viewHeight / 2 ? p : { error: JSON.stringify(p) };
    }, 'the reader did not open at the seventh paragraph', 20);
    await h.shot(part, 'book-opened');
    h.say('book', `the answer shows the paragraph (“${shown.context.slice(0, 60)}…”) with the line marked; “Open the book here” → ${part.slice(0, 60)}…${opened ? ' in a new tab' : ''}; the seventh paragraph is ${place.top}px from the top of the reader (scrolled ${place.scrollTop}px)`);
  }

  console.log(`\nAll checks passed in ${b.version}: ${h.results.join(', ')}`);
} catch (error) {
  console.error(`✗ ${h.step}: ${error.stack ?? error}`);
  process.exitCode = 1;
} finally {
  await b.close();
  site.close();
}
