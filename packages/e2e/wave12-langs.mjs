// Wave 12, Spanish, French, Russian, Korean, Arabic and Thai in depth (W62), in a real browser on the local video
// site with a fresh profile. The test build bundles the packs in packages/extension/public/packs: the six must be
// wave 12 packs (`cargo run --release -p mitaii-pack -- es fr ru ko ar th`).
//
// - spanish  LANG-68: "tuviera" is named (tener, past subjunctive), "Dámelo" is taken apart, "casa" has its article;
// - french   LANG-68: "l’" and "école" are two words, "irait" is a conditional, "école" is shown with "une";
// - russian  LANG-69: unknown words carry their stress in the line and lose it once known; the case of the form said
//            and a verb's partner stand in the popup; the switch in Settings takes the marks away;
// - korean   LANG-10: 먹었습니다 is taken apart, and marking it known makes 먹어요 known: one item for all forms;
// - arabic   LANG-09, LANG-63: وكتابه is taken apart, unknown words carry vowels, كتب leads to كتاب, a verb has its root;
// - thai     LANG-63: compounds show their parts, ครับ is explained, syllables take their tone's colour when on;
// - start    the welcome page's vocabulary check, level presets and starter deck work for each of the six;
// - german   the same notes in a German interface, light theme;
// - load     how long each dictionary takes to load and how much memory the browser takes then.
//
//   packages/e2e/slot.sh wave12-langs <chromium|firefox> [--shots dir] [--only spanish,french,...]
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { setUp } from './lib/harness.mjs';
import { browserMemory } from './lib/memory.mjs';

const LINES = {
  es: ['Si tuviera dinero, compraría la casa.', 'Dámelo ahora mismo.'],
  fr: ["Elle irait à l'école demain.", "Je m'en vais."],
  ru: ['Я читаю две книги.', 'Он закрыл замок.'],
  ko: ['밥을 먹었습니다.', '지금 먹어요.'],
  ar: ['وكتابه على الطاولة.', 'عندي ثلاثة كتب.', 'يكتب الولد رسالة.'],
  th: ['สวัสดีครับ', 'ไปโรงพยาบาลด้วยกันนะ'],
};
const LANGS = Object.keys(LINES);
const STEP = 4;

const h = await setUp('wave12-langs.mjs');
h.prefix = 'langs';
const { site } = h;
const stamp = (s) => new Date(s * 1000).toISOString().slice(11, 23);
for (const [lang, lines] of Object.entries(LINES)) {
  fs.writeFileSync(path.join(site.dir, `w62-${lang}.vtt`), `WEBVTT\n\n${lines.map((l, i) => `${stamp(1 + i * STEP)} --> ${stamp(1 + i * STEP + 3.6)}\n${l}\n`).join('\n')}`);
  fs.writeFileSync(path.join(site.dir, `w62-${lang}.html`), `<!doctype html><html lang="${lang}"><head><meta charset="utf-8"><title>In depth: ${lang}</title>
<style>body{margin:0;background:#111;color:#eee;font-family:sans-serif} video{display:block;width:960px;height:540px;margin:20px auto;background:#000}</style></head><body><video src="video.mp4" controls muted autoplay playsinline loop><track kind="subtitles" srclang="${lang}" label="${lang}" src="w62-${lang}.vtt" default></video></body></html>`);
}

// ------------------------------------------------------------------ page-side helpers

const SEEK = async (s) => {
  const v = document.querySelector('video');
  v.pause();
  if (Math.abs(v.currentTime - s) > 0.05) await new Promise((done) => { v.addEventListener('seeked', done, { once: true }); v.currentTime = s; });
  return 1;
};
/** The line's words: as shown (with marks), plain, Latin letters, class, and each coloured piece. */
const WORDS = () => {
  const line = document.querySelector('[data-mitaii="overlay"]')?.shadowRoot?.querySelector('.line');
  if (!line) return null;
  const base = (el) => { const c = el.cloneNode(true); c.querySelectorAll('rt, rp').forEach((x) => x.remove()); return c.textContent; };
  const plain = (s) => s.replace(/[\u0301\u064B-\u0652\u0670]/g, '');
  return {
    text: plain(base(line)),
    ink: getComputedStyle(line).color,
    words: [...line.querySelectorAll('.word')].map((w) => ({ shown: base(w), text: plain(base(w)), rt: w.querySelector('rt')?.textContent ?? '', cls: w.className, tones: [...w.querySelectorAll('.tn')].map((x) => ({ text: x.textContent, color: getComputedStyle(x).color })) })),
  };
};
const HOVER = (text) => {
  const r = document.querySelector('[data-mitaii="overlay"]').shadowRoot;
  const base = (el) => { const c = el.cloneNode(true); c.querySelectorAll('rt, rp').forEach((x) => x.remove()); return c.textContent.replace(/[\u0301\u064B-\u0652\u0670]/g, ''); };
  const word = [...r.querySelectorAll('.line .word')].find((w) => base(w) === text);
  if (!word) return { error: `no word ${text}` };
  r.querySelector('.stack').dispatchEvent(new MouseEvent('mouseenter'));
  word.dispatchEvent(new MouseEvent('mouseover', { bubbles: true }));
  return 1;
};
const KEY = (key) => { document.dispatchEvent(new KeyboardEvent('keydown', { key, code: key, bubbles: true, cancelable: true })); return 1; };
const POPUP = () => {
  const p = document.querySelector('[data-mitaii="overlay"]')?.shadowRoot?.querySelector('.popup.open');
  if (!p) return { error: 'no popup' };
  const text = (sel) => [...p.querySelectorAll(sel)].map((e) => e.textContent.trim());
  return {
    pinned: p.classList.contains('pinned'),
    word: p.querySelector('.headword')?.textContent,
    roman: p.querySelector('.reading.roman')?.textContent ?? '',
    article: p.querySelector('.head .article')?.textContent ?? '',
    head: text('.head .forms'),
    gloss: p.querySelector('.gloss')?.textContent ?? '',
    form: text('.word-form'),
    parts: [...p.querySelectorAll('.part')].map((e) => [e.firstChild?.textContent, e.querySelector('small')?.textContent ?? '']),
    facts: text('.word-fact'),
    first: p.querySelector('.entry ol li')?.textContent ?? '',
    rows: new Set([...p.children].map((e) => Math.round(e.getBoundingClientRect().top))).size,
    wide: p.scrollWidth > p.clientWidth + 1,
    // A string key left untranslated.
    raw: /\b(grammar|tier|langDetails)\.[a-z]/i.exec(p.textContent)?.[0] ?? '',
  };
};

const page = (lang) => `w62-${lang}.html`;
const store = (items) => h.inExtension(async (items) => { await (globalThis.browser ?? chrome).storage.local.set(items); return 1; }, items);
const read = (key) => h.inExtension(async (key) => (await (globalThis.browser ?? chrome).storage.local.get(key))[key] ?? null, key);
const analyze = async (lang, line) => (await h.message({ type: 'analyze', lang, lines: [line] })).lines[0];
const target = async (lang) => store({ settings: { ...((await read('settings')) ?? {}), targetLang: lang } });

async function toLine(lang, i) {
  await h.evaluate(page(lang), KEY, 'Escape');
  await h.evaluate(page(lang), SEEK, 1 + i * STEP + 1.5);
  return h.until(async () => { const l = await h.evaluate(page(lang), WORDS); return l?.words.length && l.text === LINES[lang][i] ? l : { error: `line “${l?.text}”` }; }, `${lang}: line ${i} did not show`, 90);
}
async function start(lang) {
  assert.equal((await h.message({ type: 'packStatus', lang }))?.state, 'ready', `no ${lang} pack in the test build`);
  await target(lang);
  await h.open(`${site.origin}/${page(lang)}`);
  return toLine(lang, 0);
}
/** Opens a word's popup in line `i`: the quick one, then the full panel. */
async function look(lang, i, word, shot) {
  await toLine(lang, i);
  await h.until(() => h.evaluate(page(lang), HOVER, word), `no word ${word}`);
  const state = (check, what) => h.until(async () => { const p = await h.evaluate(page(lang), POPUP); return !p.error && check(p) ? p : { error: JSON.stringify(p).slice(0, 500) }; }, what, 30);
  const quick = await state((p) => p.gloss !== '' && !p.pinned, `no quick popup for ${word}`);
  if (shot) await h.shot(page(lang), `${shot}-quick`);
  await h.evaluate(page(lang), KEY, 'Enter');
  const full = await state((p) => p.pinned && p.first, `the panel of ${word} did not open`);
  if (shot) await h.shot(page(lang), `${shot}-panel`);
  for (const p of [quick, full]) {
    assert.equal(p.raw, '', `${word}: text without a translation: ${p.raw}`);
    assert.equal(p.wide, false, `${word}: the popup is cut off at the side`);
  }
  assert.ok(quick.rows <= 4, `${word}: the quick popup has ${quick.rows} rows`);
  await h.evaluate(page(lang), KEY, 'Escape');
  return { quick, full };
}
const parts = (p) => p.parts.map(([t, l]) => `${t}=${l}`).join(' + ');

try {
  await h.closeWelcome();
  await store({ watching: { ...((await read('watching')) ?? {}), theme: 'dark' } });

  if (h.wants('spanish')) {
    h.step = 'spanish';
    await start('es');
    const tuviera = await look('es', 0, 'tuviera', 'tuviera');
    assert.equal(tuviera.quick.word, 'tener');
    assert.match(tuviera.quick.form.join(), /past subjunctive.*\bI\b/, JSON.stringify(tuviera.quick));
    assert.match(tuviera.full.facts.join(' | '), /tuv/, `no principal forms: ${tuviera.full.facts}`);
    const casa = await look('es', 0, 'casa');
    assert.equal(casa.quick.article, 'la');
    const damelo = await look('es', 1, 'Dámelo', 'damelo');
    assert.equal(damelo.quick.parts.length, 3, parts(damelo.quick));
    assert.match(parts(damelo.quick), /command.*me.*(it|him)/, parts(damelo.quick));
    h.say('spanish', `tuviera: ${tuviera.quick.form}; la casa; ${parts(damelo.quick)}`);
  }

  if (h.wants('french')) {
    h.step = 'french';
    const line = await start('fr');
    assert.ok(line.words.some((w) => w.text === "l'") && line.words.some((w) => w.text === 'école'), line.words.map((w) => w.text).join(' / '));
    const irait = await look('fr', 0, 'irait', 'irait');
    assert.equal(irait.quick.word, 'aller');
    assert.match(irait.quick.form.join(), /conditional/);
    const ecole = await look('fr', 0, 'école');
    assert.equal(ecole.quick.article, 'une');
    h.say('french', `${line.words.map((w) => w.text).join(' / ')}; irait: ${irait.quick.form}; une école`);
  }

  if (h.wants('russian')) {
    h.step = 'russian';
    const line = await start('ru');
    const word = (l, text) => l.words.find((w) => w.text === text);
    assert.equal(word(line, 'книги')?.shown, 'кни́ги', JSON.stringify(line.words));
    assert.match(word(line, 'книги').rt, /^kn[ií]gi$/);
    await h.shot(page('ru'), 'russian-line');
    const knigi = await look('ru', 0, 'книги', 'knigi');
    assert.equal(knigi.quick.word, 'кни́га');
    assert.match(knigi.quick.form.join(), /genitive singular/, JSON.stringify(knigi.quick.form));
    assert.match(knigi.quick.head.join(), /feminine/);
    assert.equal(knigi.quick.article, '');
    const zakryl = await look('ru', 1, 'закрыл', 'zakryl');
    assert.match(zakryl.full.facts.join(' | '), /закрыва́ть/, zakryl.full.facts.join(' | '));
    // Known: the marks go, like a reading.
    const key = (await analyze('ru', LINES.ru[0])).find((t) => t.text === 'книги').itemKey;
    await h.message({ type: 'markItems', lang: 'ru', keys: [key], state: 'known' });
    await h.open(`${site.origin}/${page('ru')}`);
    const known = await h.until(async () => { const l = await toLine('ru', 0); return word(l, 'книги').shown === 'книги' ? l : { error: JSON.stringify(word(l, 'книги')) }; }, 'книги kept its mark once known', 30);
    assert.match(word(known, 'читаю').shown, /\u0301/);
    // The switch in Settings → Watching.
    const OPTIONS = '/options.html';
    await h.open(`${await h.extensionOrigin()}/options.html#general`);
    const SWITCH = (press) => {
      const row = [...document.querySelectorAll('.setting-row')].find((r) => /stress and vowel marks/.test(r.textContent));
      const s = row?.querySelector('[role="switch"]');
      if (!s) return null;
      if (press) s.click();
      return { checked: s.getAttribute('aria-checked'), text: row.textContent };
    };
    const before = await h.until(() => h.evaluate(OPTIONS, SWITCH, false), 'no switch for the marks in Settings');
    assert.equal(before.checked, 'true');
    await h.evaluate(OPTIONS, SWITCH, true);
    await h.until(async () => ((await read('overlayWords'))?.wordMarks === false ? 1 : null), 'the switch did not save');
    await h.shot(OPTIONS, 'marks-setting');
    await h.open(`${site.origin}/${page('ru')}`);
    await h.until(async () => { const l = await toLine('ru', 0); return l.words.every((w) => !/\u0301/.test(w.shown)) ? 1 : { error: l.words.map((w) => w.shown).join(' ') }; }, 'the marks stayed with the switch off', 30);
    await store({ overlayWords: { wordMarks: true } });
    h.say('russian', `${line.words.map((w) => w.shown).join(' ')}; книги: ${knigi.quick.form}; закрыл: ${zakryl.quick.head.join(', ')}; marks go when known and when switched off`);
  }

  if (h.wants('korean')) {
    h.step = 'korean';
    await start('ko');
    const ate = await look('ko', 0, '먹었습니다', 'ate');
    assert.equal(ate.quick.word, '먹다');
    assert.match(parts(ate.quick), /^먹=.*past.*formal/, parts(ate.quick));
    assert.match(ate.quick.head.join(), /formal/, ate.quick.head.join());
    const bap = await look('ko', 0, '밥을');
    assert.match(parts(bap.quick), /밥.*을=.*object/, parts(bap.quick));
    const [first, second] = [(await analyze('ko', LINES.ko[0])).find((t) => t.text === '먹었습니다').itemKey, (await analyze('ko', LINES.ko[1])).find((t) => t.text === '먹어요').itemKey];
    assert.equal(first, second, 'two forms of 먹다 are two items');
    await h.message({ type: 'markItems', lang: 'ko', keys: [first], state: 'known' });
    await h.open(`${site.origin}/${page('ko')}`);
    await h.until(async () => { const l = await toLine('ko', 1); const w = l.words.find((w) => w.text === '먹어요'); return /\bknown\b/.test(w?.cls) ? 1 : { error: w?.cls }; }, '먹어요 is not known though 먹다 is', 30);
    h.say('korean', `${parts(ate.quick)} (${ate.quick.head.join(', ')}); ${parts(bap.quick)}; one item: ${first}`);
  }

  if (h.wants('arabic')) {
    h.step = 'arabic';
    const line = await start('ar');
    assert.match(line.words[0].shown, /[\u064B-\u0652]/, `no vowels: ${line.words[0].shown}`);
    await h.shot(page('ar'), 'arabic-line');
    const book = await look('ar', 0, 'وكتابه', 'his-book');
    assert.match(parts(book.quick), /=and \+ .*=.*his/, parts(book.quick));
    assert.match(book.quick.roman, /kitāb/);
    assert.doesNotMatch(parts(book.quick), /accusative|another noun/, 'a case the line does not show');
    const books = await look('ar', 1, 'كتب', 'books');
    assert.match(books.quick.gloss, /book/i, books.quick.gloss);
    assert.equal(books.quick.word.replace(/[\u064B-\u0652]/g, ''), 'كتاب');
    const writes = await look('ar', 2, 'يكتب', 'writes');
    assert.match(writes.full.facts.join(' | '), /ك ت ب/, writes.full.facts.join(' | '));
    h.say('arabic', `${line.words[0].shown}: ${parts(book.quick)}; ${books.quick.word}: ${books.quick.form}; ${writes.full.facts.join(' | ')}`);
  }

  if (h.wants('thai')) {
    h.step = 'thai';
    await store({ overlayWords: { toneColours: true } });
    const line = await start('th');
    const hello = line.words.find((w) => w.text === 'สวัสดี');
    assert.deepEqual(hello?.tones.map((t) => t.text), ['ส', 'วัส', 'ดี'], JSON.stringify(line.words));
    assert.equal(hello.tones[0].color, hello.tones[1].color);
    assert.notEqual(hello.tones[0].color, hello.tones[2].color, 'a low and a middle tone look the same');
    await h.shot(page('th'), 'thai-line');
    const khrap = await look('th', 0, 'ครับ', 'khrap');
    assert.match(khrap.quick.form.join(), /polite/i, JSON.stringify(khrap.quick));
    const hospital = await look('th', 1, 'โรงพยาบาล', 'hospital');
    assert.equal(hospital.quick.parts.length, 2, parts(hospital.quick));
    await store({ overlayWords: { toneColours: false } });
    h.say('thai', `${hello.tones.map((t) => `${t.text} ${t.color}`).join(', ')}; ครับ: ${khrap.quick.form}; ${parts(hospital.quick)}`);
  }

  if (h.wants('german')) {
    h.step = 'german';
    await store({ interfaceLanguage: 'de', watching: { ...((await read('watching')) ?? {}), theme: 'light' } });
    await start('ru');
    const knigi = await look('ru', 1, 'закрыл', 'german-zakryl');
    assert.match(knigi.full.facts.join(' | '), /Partner|Aspekt/, knigi.full.facts.join(' | '));
    await start('ko');
    const ate = await look('ko', 0, '먹었습니다', 'german-ate');
    assert.match(parts(ate.quick), /Vergangenheit/, parts(ate.quick));
    await store({ interfaceLanguage: 'en', watching: { ...((await read('watching')) ?? {}), theme: 'dark' } });
    h.say('german', `${knigi.full.facts.join(' | ')}; ${parts(ate.quick)}`);
  }

  // After the others: a level makes words known, and their popups then say why.
  if (h.wants('start')) {
    h.step = 'start';
    const tiers = await h.message({ type: 'onboarding:tiers', langs: LANGS });
    assert.ok(tiers.every((s) => s.tier === 'good'), JSON.stringify(tiers));
    for (const lang of LANGS) {
      const { state, pool } = await h.message({ type: 'onboarding:prepare', lang, seed: 7 });
      assert.equal(state, 'ready', lang);
      assert.ok(pool.bands.every((b) => b.length >= 5) && pool.pseudo.length >= 10, `${lang}: ${pool.bands.map((b) => b.length)} words, ${pool.pseudo.length} made up`);
      h.note(`${lang}: ${pool.bands[0].slice(0, 5).map((w) => w.text).join(' ')} … made up: ${pool.pseudo.slice(0, 6).join(' ')}`);
      const info = await h.message({ type: 'reviews:starter', lang });
      assert.ok(info.levels.length >= 6 && info.ready, `${lang}: ${JSON.stringify(info)}`);
      const deck = await h.message({ type: 'reviews:starterDeck', lang, count: 10, level: info.levels[0].name });
      assert.equal(deck.added, 10, `${lang}: ${JSON.stringify(deck)}`);
      const seeded = await h.message({ type: 'onboarding:level', lang, level: info.levels[0].name });
      assert.ok(seeded.seeded > 200, `${lang}: only ${seeded.seeded} words taken as known at ${info.levels[0].name}`);
      h.note(`${lang}: ${info.levels[0].name} takes ${seeded.seeded} words as known`);
    }
    // What "Good" means, said in the welcome page.
    await target('ko');
    const origin = await h.extensionOrigin();
    await h.open(`${origin}/onboarding.html`);
    await h.until(() => h.evaluate('/onboarding.html', () => (document.querySelector('[data-slot="button"]') ? 1 : null)), 'the welcome page did not draw');
    const note = await h.until(() => h.evaluate('/onboarding.html', () => document.querySelector('[data-tier]')?.textContent || null), 'no support note on the welcome page');
    assert.match(note, /one word in/i, note);
    await h.shot('/onboarding.html', 'welcome-tier');
    h.say('start', `vocabulary check, levels and starter deck for ${LANGS.join(', ')}; “${note.slice(0, 80)}…”`);
  }

  if (h.wants('load')) {
    h.step = 'load';
    const rows = [];
    for (const lang of LANGS) {
      // A fresh engine each time: only this dictionary is loaded.
      await h.message({ type: 'e2e:crashEngine' });
      const empty = browserMemory(h.browserName);
      const ms = await h.inExtension(async ({ lang, line }) => {
        const at = performance.now();
        const reply = await (globalThis.browser ?? chrome).runtime.sendMessage({ type: 'analyze', lang, lines: [line] });
        if (!reply?.ok) throw new Error(reply?.error);
        return performance.now() - at;
      }, { lang, line: LINES[lang][0] });
      rows.push(`${lang} ${Math.round(ms)} ms, +${Math.round(browserMemory(h.browserName) - empty)} MB`);
      assert.ok(ms < 8000, `${lang} took ${Math.round(ms)} ms to load`);
    }
    h.say('load', rows.join('; '));
  }

  console.log(`\nall passed (${h.browserName}): ${h.results.join(', ')}`);
} catch (error) {
  console.error(`\n✗ ${h.step}: ${error.message}`);
  await h.shot(h.b.lastPage ?? '/popup.html', 'failure').catch(() => {});
  process.exitCode = 1;
} finally {
  await h.b.close();
  site.close();
}
