// Wave 5's language data seen in a real browser (W29), on the local video site with a fresh profile
// and the usual test build (packs bundled):
//
// - gender    LANG-23: "Colour nouns by gender" is off by default and toggled in Settings → General
//             (Watching); with it on, nouns in the line take their gender's colour (der/die/das,
//             checked against LINE_GENDER_COLOURS), their state underline is still drawn, and the word
//             turns white under a real pointer and under the word cursor; dark and light panel
//             themes; screenshots over a white and a black picture (`--shots`).
// - kanji     DICT-04: a Japanese word's pinned panel has the Characters section from KANJIDIC2 with
//             readings, meanings and the facts line (“14 strokes · school year 2 · …”); with French as
//             the meanings language, French meanings.
// - speakers  MINE-10: an ASS file dropped on a bare video; a line overlapping another speaker's line
//             and a line with dialogue dashes are mined and flagged “Two people talking” in the review
//             page's Inbox; a plain line by one speaker is not.
//
//   node wave5.mjs <chromium|firefox> [--shots dir] [--only gender,kanji,speakers] [--no-build]
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { CLICK, setUp, sleep } from './lib/harness.mjs';
import { moveMouse } from './lib/mouse.mjs';
import { cueStart } from './lib/site.mjs';

const h = await setUp('wave5.mjs');
const { b, site } = h;

/** `LINE_GENDER_COLOURS` in lib/overlay-appearance.ts, as computed styles give them. */
const GENDER_RGB = { m: 'rgb(122, 204, 255)', f: 'rgb(255, 173, 164)', n: 'rgb(219, 243, 100)' };

// ------------------------------------------------------------------ fixtures of this script

const stamp = (ms) => new Date(ms).toISOString().slice(11, 23);
const vtt = (lines) => `WEBVTT\n\n${lines.map((text, i) => `${stamp(cueStart(i))} --> ${stamp(cueStart(i) + 3500)}\n${text}\n`).join('\n')}`;
const page = (title, body) => `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>${title}</title>
<style>body{margin:0;background:#111;color:#eee;font-family:sans-serif} video{display:block;width:960px;height:540px;margin:20px auto;background:#000}</style></head><body>${body}</body></html>`;
const ffmpeg = (args) => execFileSync('ffmpeg', ['-y', '-loglevel', 'error', ...args]);
// A white and a black picture, for the gender colours over a bright and a dark frame.
for (const [name, colour] of [['white', 'white'], ['black', 'black']]) {
  ffmpeg(['-f', 'lavfi', '-i', `color=c=${colour}:s=640x360:r=25:d=30`, '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p', '-movflags', '+faststart', path.join(site.dir, `${name}.mp4`)]);
  fs.writeFileSync(path.join(site.dir, `${name}.html`), page(`${name} picture`, `<video id="v" src="${name}.mp4" controls muted autoplay playsinline><track kind="subtitles" srclang="de" label="Deutsch" src="de.vtt" default></video>`));
}
// Japanese lines: 物語 (語: 14 strokes, school year 2) and 日本語.
const JAPANESE = ['この物語はとても面白いです。', '日本語の勉強は楽しいです。'];
fs.writeFileSync(path.join(site.dir, 'ja.vtt'), vtt(JAPANESE));
fs.writeFileSync(path.join(site.dir, 'ja.html'), page('Japanese video', '<video id="v" src="video.mp4" controls muted autoplay playsinline><track kind="subtitles" srclang="ja" label="日本語" src="ja.vtt" default></video>'));
// Two speakers in ASS (the Name field), a line with dialogue dashes, and a plain line.
const SPEAKERS = [
  ['0:00:01.00', '0:00:04.50', 'Anna', 'Wie geht es dir heute?'],
  ['0:00:02.00', '0:00:05.00', 'Ben', 'Mir geht es gut, danke.'],
  ['0:00:09.00', '0:00:12.50', '', '- Kommst du heute mit?\\N- Ja, sehr gern.'],
  ['0:00:17.00', '0:00:20.50', 'Anna', 'Das Wetter ist heute schön.'],
];
const SPEAKERS_ASS = '[Script Info]\nScriptType: v4.00+\n\n[V4+ Styles]\nFormat: Name, Fontname, Fontsize\nStyle: Default,Arial,20\n\n[Events]\nFormat: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text\n'
  + SPEAKERS.map(([s, e, name, text]) => `Dialogue: 0,${s},${e},Default,${name},0,0,0,,${text}`).join('\n') + '\n';

// ------------------------------------------------------------------ page-side helpers

const SEEK = async ([s, play]) => {
  const v = document.querySelector('video');
  await new Promise((done) => { v.addEventListener('seeked', done, { once: true }); v.currentTime = s; setTimeout(done, 3000); });
  if (play) await v.play().catch(() => {}); else v.pause();
  return 1;
};

/** The line's nouns: gender, computed colour and underline, where they are; and the plain text colour. */
const GENDER = () => {
  const host = document.querySelector('[data-mitaii="overlay"]');
  const line = host?.shadowRoot?.querySelector('.line');
  if (!line) return null;
  const words = [...line.querySelectorAll('.word')];
  const describe = (w, i) => {
    const s = getComputedStyle(w);
    const box = w.getBoundingClientRect();
    return { i, text: w.textContent, g: /\bg-([mfn])\b/.exec(w.className)?.[1] ?? '', cls: w.className, color: s.color, deco: s.textDecorationLine, decoStyle: s.textDecorationStyle, decoColor: s.textDecorationColor, x: Math.round(box.left + box.width / 2), y: Math.round(box.top + box.height / 2) };
  };
  const all = words.map(describe);
  return { flag: host.dataset.gender ?? '', theme: host.dataset.theme ?? '', text: line.textContent, ink: getComputedStyle(line).color, nouns: all.filter((w) => w.g), others: all.filter((w) => !w.g) };
};

/** The colour of word `i` of the line now, whether it has the cursor, and whether the popup is open. */
const WORD_NOW = (i) => {
  const r = document.querySelector('[data-mitaii="overlay"]').shadowRoot;
  const w = r.querySelectorAll('.line .word')[i];
  const popup = r.querySelector('.popup');
  return { text: w.textContent, color: getComputedStyle(w).color, hover: w.matches(':hover'), cursor: w.classList.contains('cursor'), popup: Boolean(popup && getComputedStyle(popup).display !== 'none' && popup.innerText.trim()) };
};

/** Presses `]` (next word) until the word cursor is on a noun; returns it. */
const CURSOR_TO_NOUN = async () => {
  const r = document.querySelector('[data-mitaii="overlay"]').shadowRoot;
  for (let n = 0; n < 12; n++) {
    document.dispatchEvent(new KeyboardEvent('keydown', { key: ']', code: 'BracketRight', bubbles: true, cancelable: true }));
    await new Promise((res) => setTimeout(res, 350));
    const w = r.querySelector('.line .word.cursor');
    if (w && /\bg-[mfn]\b/.test(w.className)) return { text: w.textContent, cls: w.className, color: getComputedStyle(w).color, popup: r.querySelector('.popup')?.innerText.split('\n')[0] ?? '' };
  }
  return { error: 'the word cursor reached no noun' };
};

const CLOSE = async () => {
  const r = document.querySelector('[data-mitaii="overlay"]').shadowRoot;
  document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', code: 'Escape', bubbles: true }));
  r.querySelector('.stack')?.dispatchEvent(new MouseEvent('mouseleave'));
  await new Promise((res) => setTimeout(res, 400));
  return 1;
};

/** Hovers the first word whose text contains `text` and pins it (Enter). */
const PIN = async (text) => {
  const r = document.querySelector('[data-mitaii="overlay"]').shadowRoot;
  const words = [...r.querySelectorAll('.line .word')];
  const word = words.find((w) => w.textContent.includes(text)) ?? words.find((w) => /\p{Script=Han}/u.test(w.textContent));
  if (!word) return { error: `no word with ${text} in “${r.querySelector('.line')?.textContent}”` };
  r.querySelector('.stack').dispatchEvent(new MouseEvent('mouseenter'));
  word.dispatchEvent(new MouseEvent('mouseover', { bubbles: true }));
  await new Promise((res) => setTimeout(res, 700));
  document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', code: 'Enter', bubbles: true }));
  await new Promise((res) => setTimeout(res, 300));
  return { word: word.textContent, words: words.map((w) => w.textContent) };
};

/** The pinned panel's Characters section, opened if it is folded. */
const CHARS = () => {
  const r = document.querySelector('[data-mitaii="overlay"]').shadowRoot;
  const popup = r.querySelector('.popup.pinned');
  if (!popup) return { error: 'no pinned panel' };
  const section = [...popup.querySelectorAll('section.dict')].find((s) => /Characters/.test(s.querySelector('.section-head')?.textContent ?? ''));
  if (!section) return { error: `no Characters section; sections: ${[...popup.querySelectorAll('.section-head')].map((x) => x.textContent).join(', ')}` };
  if (section.classList.contains('collapsed')) { section.querySelector('.section-head').click(); return { error: 'the section was folded; opened it' }; }
  const chars = [...section.querySelectorAll('.char')].map((c) => ({
    glyph: c.querySelector('.char-glyph')?.textContent ?? '',
    on: c.querySelector('.char-readings .on')?.textContent ?? '',
    kun: c.querySelector('.char-readings .kun')?.textContent ?? '',
    meaning: c.querySelector('.char-meaning')?.textContent ?? '',
    facts: c.querySelector('.char-facts')?.textContent ?? '',
  }));
  if (!chars.some((c) => c.facts)) return { error: `no facts line yet: ${JSON.stringify(chars)}` };
  return { chars, head: section.querySelector('.section-head').textContent };
};

/** The line's text without readings (furigana are <rt> inside the words). */
const LINE_TEXT = () => {
  const line = document.querySelector('[data-mitaii="overlay"]')?.shadowRoot?.querySelector('.line');
  if (!line) return '';
  const copy = line.cloneNode(true);
  copy.querySelectorAll('rt, rp, .reading').forEach((x) => x.remove());
  return copy.textContent;
};

const store = (values) => h.inExtension(async (values) => { await (globalThis.browser ?? chrome).storage.local.set(values); return 1; }, values);
const read = (key) => h.inExtension(async (key) => (await (globalThis.browser ?? chrome).storage.local.get(key))[key] ?? null, key);
const watching = async (patch) => store({ watching: { ...((await read('watching')) ?? {}), ...patch } });

/** Opens a page, pauses at `at` seconds and waits for a line with nouns. */
async function lineAt(pageName, at, what = 'nouns') {
  await h.evaluate(pageName, SEEK, [at, false]);
  return h.until(async () => { const g = await h.evaluate(pageName, GENDER); return g && (what !== 'nouns' || g.nouns.length) ? g : null; }, `no line with nouns at ${at} s on ${pageName}`, 30);
}

try {
  await sleep(1500);
  const origin = await h.extensionOrigin();

  // ------------------------------------------------------------------ LANG-23: gender colours
  if (h.wants('gender')) {
    h.step = 'gender: off by default';
    const stored = await read('watching');
    assert.ok(!stored?.colours?.gender, `gender colours are on in a fresh profile: ${JSON.stringify(stored?.colours)}`);
    await h.open(`${site.origin}/plain.html`);
    const off = await lineAt('plain.html', 2);
    assert.equal(off.flag, 'false', 'the overlay host says gender colours are on');
    for (const n of off.nouns) assert.equal(n.color, off.ink, `with the setting off, ${n.text} (${n.g}) is coloured ${n.color}`);
    h.say('gender off by default', `“${off.text}”: ${off.nouns.map((n) => `${n.text} g-${n.g} ${n.color}`).join(', ')} (the text colour)`);

    h.step = 'gender: settings toggle';
    await h.open(`${origin}/options.html#general`);
    const FIELD = () => {
      const field = [...document.querySelectorAll('[data-slot="field"]')].find((f) => f.querySelector('[data-slot="field-label"], label')?.textContent.trim() === 'Colour nouns by gender');
      const sw = field?.querySelector('[role="switch"]');
      return sw ? { checked: sw.getAttribute('aria-checked'), description: field.querySelector('[data-slot="field-description"]')?.textContent ?? '' } : null;
    };
    const before = await h.until(() => h.evaluate('/options.html', FIELD), 'no “Colour nouns by gender” switch in Settings → General');
    assert.equal(before.checked, 'false', 'the switch is on in a fresh profile');
    await h.evaluate('/options.html', () => { const field = [...document.querySelectorAll('[data-slot="field"]')].find((f) => f.querySelector('[data-slot="field-label"], label')?.textContent.trim() === 'Colour nouns by gender'); field.querySelector('[role="switch"]').click(); return 1; });
    await h.until(async () => ((await read('watching'))?.colours?.gender === true ? 1 : null), 'turning the switch on did not save the setting');
    const after = await h.evaluate('/options.html', FIELD);
    assert.equal(after.checked, 'true');
    h.say('gender switch', `Settings → General: “Colour nouns by gender” off, then on (saved); “${before.description.slice(0, 90)}…”`);
    await h.shot('/options.html', 'gender-setting');

    h.step = 'gender: colours';
    await watching({ theme: 'dark' });
    await h.open(`${site.origin}/plain.html`);
    const seen = {};
    let underlined;
    for (const at of [2, 6, 22, 26]) {
      const g = await lineAt('plain.html', at);
      assert.equal(g.flag, 'true', 'the overlay host did not turn gender colours on');
      for (const n of g.nouns) {
        assert.equal(n.color, GENDER_RGB[n.g], `${n.text} (g-${n.g}) is ${n.color}, not ${GENDER_RGB[n.g]}`);
        seen[n.g] ??= [];
        seen[n.g].push(n.text);
        if (n.deco.includes('underline')) underlined ??= n;
      }
      for (const w of g.others) assert.notEqual(Object.values(GENDER_RGB).includes(w.color), true, `${w.text} is not a noun but is coloured ${w.color}`);
    }
    assert.deepEqual(Object.keys(seen).sort(), ['f', 'm', 'n'], `not every gender was seen: ${JSON.stringify(seen)}`);
    assert.ok(underlined, 'no noun keeps its state underline');
    h.say('gender colours', `der ${seen.m.join(', ')} ${GENDER_RGB.m}; die ${seen.f.join(', ')} ${GENDER_RGB.f}; das ${seen.n.join(', ')} ${GENDER_RGB.n}; state underline kept (${underlined.text}: ${underlined.decoStyle} ${underlined.deco} ${underlined.decoColor}, class “${underlined.cls}”)`);

    h.step = 'gender: pointer';
    const g = await lineAt('plain.html', 22);
    const noun = g.nouns[0];
    await moveMouse(b, 'plain.html', noun.x, noun.y);
    await sleep(120);
    const hovered = await h.evaluate('plain.html', WORD_NOW, noun.i);
    await sleep(1200);
    const opened = await h.evaluate('plain.html', WORD_NOW, noun.i);
    assert.equal(hovered.color, g.ink, `under the pointer ${noun.text} is ${hovered.color}, not the text colour ${g.ink} (hover ${hovered.hover})`);
    assert.equal(opened.color, g.ink, `with its popup open ${noun.text} is ${opened.color}`);
    await moveMouse(b, 'plain.html', 30, 30);
    await sleep(900);
    await h.evaluate('plain.html', CLOSE);
    const left = await h.evaluate('plain.html', WORD_NOW, noun.i);
    assert.equal(left.color, GENDER_RGB[noun.g], `after the pointer left, ${noun.text} is ${left.color}`);
    h.say('gender under the pointer', `${noun.text}: ${GENDER_RGB[noun.g]} → ${hovered.color} at once (:hover ${hovered.hover}) → ${opened.color} with its popup (cursor ${opened.cursor}, popup ${opened.popup}) → ${left.color} once the pointer left`);

    h.step = 'gender: word cursor';
    const cur = await h.evaluate('plain.html', CURSOR_TO_NOUN);
    assert.ok(!cur.error, cur.error);
    assert.equal(cur.color, g.ink, `under the word cursor ${cur.text} is ${cur.color}`);
    h.say('gender under the word cursor', `] … ] to ${cur.text}: ${cur.color} (popup “${cur.popup}”)`);
    await h.evaluate('plain.html', CLOSE);

    h.step = 'gender: themes and pictures';
    const report = [];
    for (const theme of ['dark', 'light']) {
      await watching({ theme });
      for (const pic of ['white', 'black']) {
        await h.open(`${site.origin}/${pic}.html`);
        const l = await lineAt(`${pic}.html`, 22);
        assert.equal(l.theme || 'dark', theme, `the overlay did not take the ${theme} theme`);
        for (const n of l.nouns) assert.equal(n.color, GENDER_RGB[n.g], `${theme} theme over ${pic}: ${n.text} is ${n.color}`);
        await h.shot(`${pic}.html`, `gender-${theme}-${pic}-line`);
        const c = await h.evaluate(`${pic}.html`, CURSOR_TO_NOUN);
        assert.ok(!c.error, c.error);
        await sleep(400);
        await h.shot(`${pic}.html`, `gender-${theme}-${pic}-popup`);
        await h.evaluate(`${pic}.html`, CLOSE);
        report.push(`${theme} over ${pic}: ${l.nouns.map((n) => `${n.text} ${n.color}`).join(', ')}`);
      }
    }
    await watching({ theme: 'dark' });
    h.say('gender in both themes', report.join('; '));
  }

  // ------------------------------------------------------------------ DICT-04: KANJIDIC in the panel
  if (h.wants('kanji')) {
    h.step = 'kanji';
    const settings = (await read('settings')) ?? {};
    await store({ settings: { ...settings, targetLang: 'ja' } });
    const panel = async () => {
      await h.open(`${site.origin}/ja.html`);
      await h.evaluate('ja.html', SEEK, [2, false]);
      await h.until(async () => { const text = await h.evaluate('ja.html', LINE_TEXT); return text === JAPANESE[0] ? 1 : { error: `line “${text}”` }; }, 'no Japanese line (the Japanese pack may still be loading)', 90);
      const pinned = await h.evaluate('ja.html', PIN, '物語');
      assert.ok(!pinned.error, pinned.error);
      const chars = await h.until(() => h.evaluate('ja.html', CHARS), `no Characters section for ${pinned.word}`, 20);
      return { ...chars, word: pinned.word, words: pinned.words };
    };
    const en = await panel();
    await h.shot('ja.html', 'kanji-en');
    await h.evaluate('ja.html', CLOSE);
    const go = en.chars.find((c) => c.glyph === '語');
    assert.ok(go, `語 is not in the breakdown of ${en.word}: ${JSON.stringify(en.chars)}`);
    assert.match(go.facts, /^14 strokes · school year 2\b/, `語's facts line: “${go.facts}”`);
    assert.ok(go.on && go.kun, `語 has no on or kun reading: ${JSON.stringify(go)}`);
    assert.match(go.meaning, /word|speech|language/i, `語's English meaning: “${go.meaning}”`);
    h.say('kanji panel', `${en.word} (line split: ${en.words.join(' ')}): ${en.chars.map((c) => `${c.glyph} on ${c.on} / kun ${c.kun}: ${c.meaning} — ${c.facts}`).join('; ')}`);

    await store({ glossLanguage: { lang: 'fr', monolingual: false } });
    const fr = await panel();
    await h.shot('ja.html', 'kanji-fr');
    await h.evaluate('ja.html', CLOSE);
    const goFr = fr.chars.find((c) => c.glyph === '語');
    assert.notEqual(goFr.meaning, go.meaning, `語's meaning is still English with French chosen: “${goFr.meaning}”`);
    assert.match(goFr.meaning, /mot|parole|langue|langage|raconter|discours/i, `語's French meaning: “${goFr.meaning}”`);
    assert.equal(goFr.facts, go.facts);
    h.say('kanji in French', fr.chars.map((c) => `${c.glyph}: ${c.meaning}`).join('; '));
    await store({ glossLanguage: { lang: '', monolingual: false }, settings: { ...settings, targetLang: 'de' } });
  }

  // ------------------------------------------------------------------ MINE-10: two speakers
  if (h.wants('speakers')) {
    h.step = 'speakers';
    const settings = (await read('settings')) ?? {};
    if (settings.targetLang && settings.targetLang !== 'de') await store({ settings: { ...settings, targetLang: 'de' } });
    await h.open(`${site.origin}/bare.html`);
    await h.until(() => h.evaluate('bare.html', () => (document.querySelector('[data-mitaii="overlay"]') ? 1 : null)), 'no overlay over the bare video');
    await h.evaluate('bare.html', ([name, text]) => {
      const v = document.querySelector('video');
      const r = v.getBoundingClientRect();
      const dt = new DataTransfer();
      dt.items.add(new File([text], name));
      const at = { bubbles: true, cancelable: true, clientX: r.left + r.width / 2, clientY: r.top + r.height / 2, dataTransfer: dt };
      v.dispatchEvent(new DragEvent('dragover', at));
      v.dispatchEvent(new DragEvent('drop', at));
      return 1;
    }, ['two-speakers.de.ass', SPEAKERS_ASS]);
    const mine = async (from, wait) => {
      await h.evaluate('bare.html', SEEK, [from, true]);
      await h.until(() => h.evaluate('bare.html', (t) => (document.querySelector('video').currentTime > t && document.querySelector('[data-mitaii="overlay"]').shadowRoot.querySelector('.line')?.textContent ? 1 : null), wait), `the dropped file shows no line after ${wait} s`, 20);
      return h.evaluate('bare.html', async () => {
        const r = document.querySelector('[data-mitaii="overlay"]').shadowRoot;
        const line = r.querySelector('.line').textContent;
        const lines = [...r.querySelectorAll('.line')].map((l) => l.textContent);
        document.dispatchEvent(new KeyboardEvent('keydown', { key: 'e', code: 'KeyE', bubbles: true }));
        await new Promise((res) => setTimeout(res, 900));
        return { line, lines, toast: r.querySelector('.toast.open')?.innerText.replace(/\n+/g, ' | ') ?? '' };
      });
    };
    const mined = [await mine(1.2, 3.2), await mine(9.2, 10.6), await mine(17.2, 18.6)];
    await h.evaluate('bare.html', () => { document.querySelector('video').pause(); return 1; });
    for (const m of mined) assert.match(m.toast, /saved/i, `mining “${m.line}”: ${m.toast}`);
    const cards = await h.until(async () => { const c = (await h.records('cards')).filter((x) => x.kind === 'sentence'); return c.length >= 3 ? c : null; }, 'the three mined cards were not saved', 30);
    const byLine = (m) => cards.find((c) => c.scenes[0].sentence.replace(/\s+/g, ' ').includes(m.line.replace(/\s+/g, ' ').slice(0, 12)));
    const [overlap, dashes, plain] = mined.map(byLine);
    assert.ok(overlap && dashes && plain, `cards not found for the mined lines: ${JSON.stringify(mined)} / ${JSON.stringify(cards.map((c) => c.scenes[0].sentence))}`);
    assert.ok(overlap.flags?.includes('speakers'), `the overlapping line “${overlap.scenes[0].sentence}” has flags ${JSON.stringify(overlap.flags)} (scene overlapping: ${overlap.scenes[0].overlapping})`);
    assert.ok(dashes.flags?.includes('speakers'), `the dialogue-dash line “${dashes.scenes[0].sentence}” has flags ${JSON.stringify(dashes.flags)}`);
    assert.ok(!plain.flags?.includes('speakers'), `the plain line “${plain.scenes[0].sentence}” is flagged: ${JSON.stringify(plain.flags)}`);
    h.say('speakers flagged', `“${overlap.scenes[0].sentence}” ${JSON.stringify(overlap.flags)} (overlapping ${overlap.scenes[0].overlapping}); “${dashes.scenes[0].sentence.replace(/\n/g, ' / ')}” ${JSON.stringify(dashes.flags)}; “${plain.scenes[0].sentence}” ${JSON.stringify(plain.flags ?? [])}`);

    h.step = 'speakers: inbox';
    await h.open(`${origin}/review.html`);
    await h.until(() => h.evaluate('/review.html', () => [...document.querySelectorAll('[role="tab"]')].some((x) => /Inbox/.test(x.textContent)) || null), 'no Inbox tab on the review page');
    await h.evaluate('/review.html', CLICK, ['Inbox', 'body', '[role="tab"]']);
    const items = await h.until(() => h.evaluate('/review.html', () => {
      const list = [...document.querySelectorAll('.inbox-item')].map((li) => ({ name: li.querySelector('article')?.getAttribute('aria-label') ?? '', flags: [...li.querySelectorAll('.flags li')].map((f) => f.textContent) }));
      return list.length ? list : null;
    }), 'the Inbox lists nothing');
    const item = (card) => items.find((i) => i.name === card.scenes[0].sentence);
    assert.ok(item(overlap)?.flags.some((f) => f.startsWith('Two people talking')), `the Inbox does not say “Two people talking” for “${overlap.scenes[0].sentence}”: ${JSON.stringify(items)}`);
    assert.ok(item(dashes)?.flags.some((f) => f.startsWith('Two people talking')), `the Inbox does not say “Two people talking” for the dashes line: ${JSON.stringify(items)}`);
    assert.ok(!item(plain)?.flags.some((f) => f.startsWith('Two people talking')), `the plain line is in the Inbox as two people talking: ${JSON.stringify(items)}`);
    await h.shot('/review.html', 'inbox-speakers');
    h.say('Inbox', items.map((i) => `“${i.name.replace(/\n/g, ' / ')}”: ${i.flags.join(' ')}`).join('; ') + (item(plain) ? '' : `; “${plain.scenes[0].sentence}” not listed`));
  }

  const skipped = h.results.filter((r) => r.endsWith('(not checked)'));
  console.log(skipped.length ? `\nWave 5 language checks passed in ${b.version}, except ${skipped.join(', ')}.` : `\nAll wave 5 language checks passed in ${b.version}.`);
} catch (error) {
  console.error(`\n✗ failed at ${h.step}: ${error.message}`);
  if (process.env.E2E_DEBUG) console.error(error.stack);
  process.exitCode = 1;
} finally {
  await b.close();
  site.close();
}
