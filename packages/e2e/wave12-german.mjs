// Wave 12, German in depth (W60), in a real browser on the local video site with a fresh profile. The test
// build bundles the packs in packages/extension/public/packs: the German one must be a wave 12 pack
// (`cargo run --release -p mitaii-pack -- de`), with its depth.json.
//
// - twins     KNOW-15: "am See" is the lake and "an die See" the sea, each with its own item; "Die Bank ist
//             neu" does not tell: the panel says so, and the sense key steps on from the bank's meanings to
//             the bench, which the card key then saves under its own item;
// - moves     KNOW-15: a card and a history made with the old keys; the next load of the dictionary moves the
//             bench's card to the bench, keeps every event, and does it once;
// - spelling  LANG-26, LANG-39: daß, Strasse and aufm say how they are ordinarily written; Masse stays Masse;
// - phrase    DICT-22: "eine Entscheidung getroffen" is one phrase, and words often said with Entscheidung;
// - friends   KNOW-21, DICT-23: Gift is no gift, Wasser is like water, zahlen and zählen side by side;
// - first     DICT-28, LANG-14: Film starts with the movie; Jänner carries "Austria";
//             habe is "to have" with "keine Zeit" and the perfect with "gesehen";
// - german    the same notes in a German interface; light theme.
//
//   packages/e2e/slot.sh wave12-german <chromium|firefox> [--shots dir] [--only twins,moves,...]
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { setUp } from './lib/harness.mjs';

const LINES = [
  'Am See steht ein kleines Haus.',
  'Wir fuhren im Sommer an die See.',
  'Die Bank ist neu.',
  'Ich weiß, daß du da bist.',
  'Die Strasse ist lang.',
  'Der Hund liegt aufm Boden.',
  'Die Masse der Leute bleibt.',
  'Er hat eine Entscheidung getroffen.',
  'Das Gift war im Wasser.',
  'Du musst das zahlen.',
  'Der Film kommt im Jänner.',
  'Ich habe heute keine Zeit.',
  'Ich habe ihn gestern gesehen.',
];
const STEP = 4;

const h = await setUp('wave12-german.mjs');
h.prefix = 'german';
const { site } = h;
const stamp = (s) => new Date(s * 1000).toISOString().slice(11, 23);
fs.writeFileSync(path.join(site.dir, 'w60.vtt'), `WEBVTT\n\n${LINES.map((l, i) => `${stamp(1 + i * STEP)} --> ${stamp(1 + i * STEP + 3.6)}\n${l}\n`).join('\n')}`);
fs.writeFileSync(path.join(site.dir, 'w60.html'), `<!doctype html><html lang="de"><head><meta charset="utf-8"><title>German in depth</title>
<style>body{margin:0;background:#111;color:#eee;font-family:sans-serif} video{display:block;width:960px;height:540px;margin:20px auto;background:#000}</style></head><body><video src="video.mp4" controls muted autoplay playsinline loop><track kind="subtitles" srclang="de" label="Deutsch" src="w60.vtt" default></video></body></html>`);

// ------------------------------------------------------------------ page-side helpers

const SEEK = async (s) => {
  const v = document.querySelector('video');
  v.pause();
  if (Math.abs(v.currentTime - s) > 0.05) await new Promise((done) => { v.addEventListener('seeked', done, { once: true }); v.currentTime = s; });
  return 1;
};
const LINE = () => document.querySelector('[data-mitaii="overlay"]')?.shadowRoot?.querySelector('.line')?.textContent ?? null;
const HOVER = (text) => {
  const r = document.querySelector('[data-mitaii="overlay"]').shadowRoot;
  const word = [...r.querySelectorAll('.line .word')].find((w) => w.textContent === text);
  if (!word) return { error: `no word ${text}` };
  r.querySelector('.stack').dispatchEvent(new MouseEvent('mouseenter'));
  word.dispatchEvent(new MouseEvent('mouseover', { bubbles: true }));
  return 1;
};
const KEY = ({ key, code, shift }) => { document.dispatchEvent(new KeyboardEvent('keydown', { key, code: code ?? key, shiftKey: Boolean(shift), bubbles: true, cancelable: true })); return 1; };
const POPUP = () => {
  const r = document.querySelector('[data-mitaii="overlay"]')?.shadowRoot;
  const p = r?.querySelector('.popup.open');
  if (!p) return { error: 'no popup' };
  const text = (sel) => [...p.querySelectorAll(sel)].map((e) => e.textContent.trim());
  return {
    pinned: p.classList.contains('pinned'),
    all: p.innerText,
    word: p.querySelector('.headword')?.textContent,
    article: p.querySelector('.head .article')?.textContent ?? '',
    gloss: p.querySelector('.gloss')?.textContent ?? '',
    notes: text('.de-note'),
    active: text('li.active')[0] ?? '',
    first: p.querySelector('.entry ol li')?.textContent ?? '',
    tags: text('.usage-tag'),
    cut: [...p.querySelectorAll('.de-note, .de-side span')].some((e) => e.scrollWidth > e.clientWidth + 1 && getComputedStyle(e).display !== 'inline'),
  };
};
const PRESS = (selector) => {
  const b = document.querySelector('[data-mitaii="overlay"]').shadowRoot.querySelector(selector);
  if (!b) return { error: `no ${selector}` };
  b.click();
  return 1;
};

const PAGE = 'w60.html';
const store = (items) => h.inExtension(async (items) => { await (globalThis.browser ?? chrome).storage.local.set(items); return 1; }, items);
const read = (key) => h.inExtension(async (key) => (await (globalThis.browser ?? chrome).storage.local.get(key))[key] ?? null, key);
const analyze = async (line) => (await h.message({ type: 'analyze', lang: 'de', lines: [line] })).lines[0];
const itemOf = async (line, word) => (await analyze(line)).find((t) => t.text === word)?.itemKey;
const state = (check, what, seconds = 30) => h.until(async () => { const p = await h.evaluate(PAGE, POPUP); return !p.error && check(p) ? p : { error: JSON.stringify(p).slice(0, 500) }; }, what, seconds);

async function toLine(i) {
  await h.evaluate(PAGE, KEY, { key: 'Escape' });
  await h.evaluate(PAGE, SEEK, 1 + i * STEP + 1.5);
  await h.until(async () => ((await h.evaluate(PAGE, LINE)) === LINES[i] ? 1 : null), `line ${i} did not show`, 60);
}
/** Opens a word's popup in line `i`, quick, then in full; resolves when `ready` holds for the full panel. */
async function look(i, word, ready = () => true) {
  await toLine(i);
  await h.until(() => h.evaluate(PAGE, HOVER, word), `no word ${word}`);
  const quick = await state((p) => p.gloss !== '', `no quick popup for ${word}`);
  await h.evaluate(PAGE, KEY, { key: 'Enter' });
  const full = await state((p) => p.pinned && p.first && ready(p), `the panel of ${word} is not as expected`);
  assert.equal(full.cut, false, `${word}: a note is cut off`);
  return { quick, full };
}

try {
  await h.closeWelcome();
  assert.equal((await h.message({ type: 'packStatus', lang: 'de' }))?.state, 'ready', 'no German pack in the test build');
  await store({ settings: { ...((await read('settings')) ?? {}), targetLang: 'de' }, watching: { ...((await read('watching')) ?? {}), theme: 'dark' } });

  if (h.wants('moves')) {
    h.step = 'moves';
    const scene = (sentence, start) => ({ sentence, marks: [[start, start + 4]], source: { site: 'web', id: 'w60', title: 'Old video', url: `${site.origin}/w60.html`, startMs: 0, endMs: 3000 } });
    // A dictionary is loaded when it is first used, as by the first subtitle.
    await analyze('Die Bank.');
    await h.until(() => read('wordMoves'), 'the words were not gone through at the first start', 60);
    // As version 0.2.1 left it: one item and one card for every "Bank".
    for (const [type, at] of [['exposure', 1], ['lookup', 2]]) await h.message({ type: 'event', lang: 'de', key: 'Bank|noun', event: { type, at: Date.now() - 1e8 + at } });
    const { card } = await h.message({ type: 'mine', card: { lang: 'de', kind: 'word', itemKey: 'Bank|noun', headword: 'Bank', gloss: 'bench', scene: scene('Er setzte sich auf die Bank.', 23) } });
    const events = async () => (await h.records('events')).filter((e) => e.key.startsWith('Bank|')).map((e) => `${e.at} ${e.type}`).sort();
    const before = await events();
    await h.inExtension(async () => { await (globalThis.browser ?? chrome).storage.local.remove('wordMoves'); return 1; });
    // The engine starts again and with it the dictionary is loaded again.
    await h.message({ type: 'e2e:crashEngine' });
    await analyze('Die Bank.');
    await h.until(() => read('wordMoves'), 'the words were not gone through again', 60);
    const cards = (await h.records('cards')).filter((c) => c.headword === 'Bank');
    assert.equal(cards.length, 1);
    assert.equal(cards[0].id, card.id, 'the card is another one');
    assert.equal(cards[0].itemKey, await itemOf('Er setzte sich auf die Bank.', 'Bank'));
    assert.notEqual(cards[0].itemKey, 'Bank|noun');
    assert.deepEqual(await events(), before, 'an event was lost or changed');
    const known = Object.fromEntries((await h.records('knowledge')).filter((r) => r.key.startsWith('Bank|')).map((r) => [r.key, r.state]));
    assert.deepEqual(known, { 'Bank|noun': 'lookedUp', [cards[0].itemKey]: 'learning' });
    h.say('moves', `card → ${cards[0].itemKey}, ${before.length} events kept`);
  }

  await h.open(`${site.origin}/${PAGE}`);
  await toLine(0);

  if (h.wants('twins')) {
    h.step = 'twins';
    const lake = await look(0, 'See', (p) => p.notes.some((n) => /die See/.test(n)));
    assert.match(lake.quick.gloss, /lake/i);
    assert.equal(lake.quick.article, 'der');
    const sea = await look(1, 'See', (p) => p.notes.some((n) => /der See/.test(n)));
    assert.match(sea.quick.gloss, /sea/i);
    assert.equal(sea.quick.article, 'die');
    await h.shot(PAGE, 'twins-sea');
    assert.notEqual(await itemOf(LINES[0], 'See'), await itemOf(LINES[1], 'See'));
    const bank = await look(2, 'Bank', (p) => p.notes.some((n) => /does not show which word/.test(n)));
    assert.match(bank.quick.notes.join(), /does not show which word/, 'the quick look does not say it is unsure');
    await h.shot(PAGE, 'twins-unsure');
    // Through the bank's meanings to the bench.
    let at = bank.full.active;
    const bench = await h.until(async () => {
      await h.evaluate(PAGE, KEY, { key: 'n', code: 'KeyN' });
      const p = await state((p) => p.pinned && p.active && p.active !== at, 'the marked meaning did not change', 10);
      at = p.active;
      return /^bench/.test(p.active) ? p : { error: p.active };
    }, 'the sense key never reached the bench', 40);
    // What the panel knew about the bank is not said of the bench.
    await state((p) => /^bench/.test(p.active) && !/abheben/.test(p.notes.join()) && p.notes.some((n) => /^Written the same: die Bank, die Banken/.test(n)), 'the notes of the bank stayed');
    assert.ok(!bench.notes.some((n) => /does not show/.test(n)), 'still unsure after the choice');
    await h.shot(PAGE, 'twins-chosen');
    await h.evaluate(PAGE, KEY, { key: 'e', code: 'KeyE' });
    const benchKey = await itemOf('Er setzte sich auf die Bank.', 'Bank');
    await h.until(async () => (await h.records('cards')).find((c) => c.itemKey === benchKey && c.scenes.some((s) => s.sentence === LINES[2])), 'the card was not saved under the bench');
    h.say('twins', benchKey);
  }

  if (h.wants('spelling')) {
    h.step = 'spelling';
    for (const [i, word, note, head] of [[3, 'daß', 'old spelling of dass', 'dass'], [4, 'Strasse', 'Swiss spelling of Straße', 'Straße'], [5, 'aufm', 'short for auf dem', 'auf']]) {
      const { quick, full } = await look(i, word, (p) => p.notes.includes(note));
      assert.ok(quick.notes.includes(note), `${word}: ${quick.all}`);
      assert.equal(full.word, head);
      if (word !== 'daß') await h.shot(PAGE, `spelling-${head}`);
    }
    const mass = await look(6, 'Masse');
    assert.equal(mass.full.word, 'Masse');
    assert.equal(mass.quick.notes.length, 0);
    const hits = await h.message({ type: 'dict:search', lang: 'de', query: 'Schloß' }).catch((e) => ({ error: e.message }));
    h.note(`search Schloß: ${JSON.stringify(hits).slice(0, 120)}`);
    h.say('spelling');
  }

  if (h.wants('phrase')) {
    h.step = 'phrase';
    const { full } = await look(7, 'Entscheidung', (p) => p.notes.some((n) => /^phrase here/.test(n)) && p.notes.some((n) => /^often with/.test(n)));
    assert.match(full.notes.join('\n'), /eine Entscheidung treffen = to make a decision/);
    await h.shot(PAGE, 'phrase');
    h.say('phrase', full.notes.at(-1));
  }

  if (h.wants('friends')) {
    h.step = 'friends';
    const gift = await look(8, 'Gift', (p) => p.notes.some((n) => /Does not mean “gift”/.test(n)));
    await h.shot(PAGE, 'false-friend');
    assert.ok(!gift.full.notes.some((n) => /die Gift/.test(n)), 'an obsolete word is named');
    const water = await look(8, 'Wasser', (p) => p.notes.some((n) => /like English “water”/.test(n)));
    await look(9, 'zahlen', (p) => p.notes.some((n) => /^Easily confused with zählen/.test(n)));
    await h.until(() => h.evaluate(PAGE, PRESS, '.de-confused-open'), 'no button for the confusable words');
    const open = await state((p) => /zählen: count/.test(p.all) && /to count/.test(p.all), 'the two words are not side by side');
    assert.equal(open.cut, false);
    await h.shot(PAGE, 'confused');
    h.say('friends', [gift, water].map((x) => x.full.notes[0]).join(' / '));
  }

  if (h.wants('first')) {
    h.step = 'first';
    const film = await look(10, 'Film');
    assert.match(film.quick.gloss, /^(motion picture|movie)/i);
    assert.match(film.full.first, /motion picture|movie/i);
    const january = await look(10, 'Jänner', (p) => p.tags.includes('Austria'));
    await h.shot(PAGE, 'region');
    // The same word, in one line a verb of its own, in the other the helper of "gesehen".
    const own = await look(11, 'habe', (p) => /^to have/.test(p.active));
    assert.match(own.quick.gloss, /^to have/);
    await h.shot(PAGE, 'habe');
    const helper = await look(12, 'habe', (p) => /perfect/.test(p.active));
    assert.match(helper.quick.gloss, /perfect/);
    h.say('first', `${film.quick.gloss}; Jänner ${january.full.tags.join(', ')}`);
  }

  if (h.wants('german')) {
    h.step = 'german';
    await store({ interfaceLanguage: 'de', watching: { ...((await read('watching')) ?? {}), theme: 'light' } });
    await h.open(`${site.origin}/${PAGE}`);
    await look(8, 'Gift', (p) => p.notes.some((n) => n === 'Heißt nicht „gift“. Das ist Geschenk.'));
    await h.shot(PAGE, 'german-gift');
    await look(7, 'Entscheidung', (p) => p.notes.some((n) => /^Wendung hier eine Entscheidung treffen = entscheiden$/.test(n)));
    await h.shot(PAGE, 'german-phrase');
    h.say('german');
  }
  console.log(`\n${h.browserName}: ${h.results.length} steps passed`);
} catch (error) {
  await h.shot(PAGE, `failed-${h.step}`);
  console.error(`\n✗ ${h.step}: ${error.stack ?? error}`);
  process.exitCode = 1;
} finally {
  await h.b.close();
  site.close();
}
