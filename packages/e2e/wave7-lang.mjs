// Wave 7's language details seen in a real browser (W37), on the local video site with a fresh
// profile and the usual test build (the packs in packages/extension/public/packs, built locally):
//
// - verbs     LANG-25: a German verb's quick popup has its past and perfect (“ging · ist gegangen”),
//             its pinned panel the principal parts and kind (“geht · ging · ist gegangen”, strong
//             verb); fahren takes haben or sein; bringen is a mixed verb.
// - names     LANG-38/43: 翔太くん, さくらちゃん, ジョンさん and 田中さん are one word each, drawn
//             plain (not underlined), and still looked up on hover (ジョン → John, kinds of name);
//             経済的 is one word with its suffix.
// - tones     LANG-53: readings over 你好, 不是, 一起 and 一个 as said (ní hǎo, bú shì, yì qǐ, yí ge);
//             “Colour Chinese and Thai tones” is off by default and toggled in Settings → General, colouring
//             each character by tone (checked against LINE_TONE_COLOURS) and giving the word back
//             to the text colour under a real pointer; “Show tones as they are said” switched off
//             brings back the dictionary's tones (nǐ hǎo, green 你).
// - measure   LANG-56: 书's popup gives its measure word (本 běn); the chengyu 一石二鸟 is one word
//             drawn as an expression, its panel without “(idiom)”.
//
//   node wave7-lang.mjs <chromium|firefox> [--shots dir] [--only verbs,names,tones,measure] [--no-build]
import assert from 'node:assert/strict';
import { setUp, sleep } from './lib/harness.mjs';
import { moveMouse } from './lib/mouse.mjs';
import { LANG_JA_LINES, LANG_ZH_LINES } from './lib/site.mjs';

const h = await setUp('wave7-lang.mjs');
const { b, site } = h;

/** `LINE_TONE_COLOURS` in lib/lang-details/tones.ts, as computed styles give them. */
const TONE_RGB = { 1: 'rgb(255, 180, 165)', 2: 'rgb(240, 225, 60)', 3: 'rgb(105, 255, 120)', 4: 'rgb(180, 195, 255)' };

// ------------------------------------------------------------------ page-side helpers

const SEEK = async ([s, play]) => {
  const v = document.querySelector('video');
  await new Promise((done) => { v.addEventListener('seeked', done, { once: true }); v.currentTime = s; setTimeout(done, 3000); });
  if (play) await v.play().catch(() => {}); else v.pause();
  return 1;
};

/** The line's words: text without readings, classes, reading, underline, colour, and each tone span's colour. */
const WORDS = () => {
  const host = document.querySelector('[data-mitaii="overlay"]');
  const line = host?.shadowRoot?.querySelector('.line');
  if (!line) return null;
  const base = (el) => { const c = el.cloneNode(true); c.querySelectorAll('rt, rp').forEach((x) => x.remove()); return c.textContent; };
  const words = [...line.querySelectorAll('.word')].map((w, i) => {
    const s = getComputedStyle(w);
    const box = w.getBoundingClientRect();
    return {
      i, text: base(w), cls: w.className, rt: w.querySelector('rt')?.textContent ?? '', deco: s.textDecorationLine, color: s.color,
      tones: [...w.querySelectorAll('.tn')].map((t) => ({ c: t.textContent, cls: t.className, color: getComputedStyle(t).color })),
      x: Math.round(box.left + box.width / 2), y: Math.round(box.top + box.height / 2),
    };
  });
  return { text: base(line), tonesFlag: host.dataset.tones ?? '', ink: getComputedStyle(line).color, words };
};

/** Hovers the word whose text (without readings) is `text`, optionally pins it; returns the popup's text. */
const LOOK = async ([text, pin]) => {
  const pause = (ms) => new Promise((res) => setTimeout(res, ms));
  const r = document.querySelector('[data-mitaii="overlay"]').shadowRoot;
  const base = (el) => { const c = el.cloneNode(true); c.querySelectorAll('rt, rp').forEach((x) => x.remove()); return c.textContent; };
  const word = [...r.querySelectorAll('.line .word')].find((w) => base(w) === text);
  if (!word) return { error: `no word ${text} in “${r.querySelector('.line')?.textContent}”` };
  r.querySelector('.stack').dispatchEvent(new MouseEvent('mouseenter'));
  word.dispatchEvent(new MouseEvent('mouseover', { bubbles: true }));
  await pause(800);
  const quick = r.querySelector('.popup')?.innerText ?? '';
  let pinned = '';
  if (pin) {
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', code: 'Enter', bubbles: true }));
    await pause(900);
    pinned = r.querySelector('.popup.pinned')?.innerText ?? '';
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', code: 'Escape', bubbles: true }));
  }
  r.querySelector('.stack').dispatchEvent(new MouseEvent('mouseleave'));
  await pause(400);
  if (!quick.trim()) return { error: `no popup for ${text}` };
  return { quick: quick.replace(/\n+/g, ' | '), pinned: pinned.replace(/\n+/g, ' | ') };
};

const store = (values) => h.inExtension(async (values) => { await (globalThis.browser ?? chrome).storage.local.set(values); return 1; }, values);
const read = (key) => h.inExtension(async (key) => (await (globalThis.browser ?? chrome).storage.local.get(key))[key] ?? null, key);

async function target(lang, watchingPatch = {}) {
  const settings = (await read('settings')) ?? {};
  const watching = (await read('watching')) ?? {};
  await store({ settings: { ...settings, targetLang: lang }, watching: { ...watching, theme: 'dark', ...watchingPatch } });
}

/** Opens a page (unless it is open), pauses at `at` seconds and waits for the line `expected`. */
async function lineAt(pageName, at, expected) {
  await h.evaluate(pageName, SEEK, [at, false]);
  return h.until(async () => {
    const l = await h.evaluate(pageName, WORDS);
    return l && l.text.replace(/\s+/g, '') === expected.replace(/\s+/g, '') && l.words.length ? l : { error: `line “${l?.text}”` };
  }, `no line “${expected}” at ${at} s on ${pageName} (the pack may still be loading)`, 90);
}

const look = async (pageName, text, pin = false) => {
  const out = await h.until(() => h.evaluate(pageName, LOOK, [text, pin]), `no popup for ${text}`, 20);
  return out;
};

/** Clicks the switch of the field labelled `label` on the settings page; returns aria-checked before. */
async function flip(label) {
  await h.open(`${await h.extensionOrigin()}/options.html#general`);
  const FIELD = (label) => {
    const field = [...document.querySelectorAll('[data-slot="field"]')].find((f) => f.querySelector('[data-slot="field-label"], label')?.textContent.trim() === label);
    const sw = field?.querySelector('[role="switch"]');
    return sw ? { checked: sw.getAttribute('aria-checked'), description: field.querySelector('[data-slot="field-description"]')?.textContent ?? '' } : null;
  };
  const before = await h.until(() => h.evaluate('/options.html', FIELD, label), `no “${label}” switch in Settings → General`);
  await h.evaluate('/options.html', (label) => {
    const field = [...document.querySelectorAll('[data-slot="field"]')].find((f) => f.querySelector('[data-slot="field-label"], label')?.textContent.trim() === label);
    field.querySelector('[role="switch"]').click();
    return 1;
  }, label);
  const after = await h.until(async () => { const f = await h.evaluate('/options.html', FIELD, label); return f && f.checked !== before.checked ? f : null; }, `the “${label}” switch did not change`);
  await h.shot('/options.html', `switch-${label.replace(/\W+/g, '-').toLowerCase()}`);
  return { before, after };
}

try {
  await sleep(1500);
  await h.extensionOrigin();

  // ------------------------------------------------------------------ LANG-25: German verbs
  if (h.wants('verbs')) {
    h.step = 'verbs';
    await target('de');
    await h.open(`${site.origin}/lang-de.html`);
    await lineAt('lang-de.html', 2, 'Wir gehen morgen ins Kino.');
    const gehen = await look('lang-de.html', 'gehen', true);
    assert.match(gehen.quick, /ging · ist gegangen/, `gehen's quick popup: ${gehen.quick}`);
    assert.match(gehen.pinned, /geht · ging · ist gegangen/, `gehen's panel: ${gehen.pinned}`);
    assert.match(gehen.pinned, /strong verb/, `gehen's panel: ${gehen.pinned}`);
    await h.shot('lang-de.html', 'verbs-gehen');
    h.say('gehen', `quick “${gehen.quick.slice(0, 80)}”; panel “${gehen.pinned.match(/forms[^|]*\|?[^|]*/)?.[0] ?? ''}”`);

    await lineAt('lang-de.html', 6, 'Er fährt jeden Tag mit dem Auto.');
    const fahren = await look('lang-de.html', 'fährt', true);
    assert.match(fahren.pinned, /fährt · fuhr · hat\/ist gefahren/, `fahren's panel: ${fahren.pinned}`);
    h.say('fahren', fahren.pinned.match(/forms[^|]*/)?.[0] ?? '');

    await lineAt('lang-de.html', 10, 'Sie bringt ihm ein Buch.');
    const bringen = await look('lang-de.html', 'bringt', true);
    assert.match(bringen.pinned, /brachte · hat gebracht/, `bringen's panel: ${bringen.pinned}`);
    assert.match(bringen.pinned, /mixed verb/, `bringen's panel: ${bringen.pinned}`);
    h.say('bringen', `${bringen.pinned.match(/forms[^|]*/)?.[0] ?? ''} · mixed verb`);
  }

  // ------------------------------------------------------------------ LANG-38/43: Japanese names and affixes
  if (h.wants('names')) {
    h.step = 'names';
    await target('ja');
    await h.open(`${site.origin}/lang-ja.html`);
    const seen = [];
    for (const [i, names] of [[0, ['翔太くん', 'さくらちゃん']], [1, ['ジョンさん']], [2, ['田中さん']]]) {
      const l = await lineAt('lang-ja.html', 2 + 4 * i, LANG_JA_LINES[i]);
      for (const name of names) {
        const w = l.words.find((x) => x.text === name);
        assert.ok(w, `${name} is not one word in “${l.text}”: ${l.words.map((x) => x.text).join(' / ')}`);
        assert.match(w.cls, /\bauto\b/, `${name} is drawn as “${w.cls}”, not plain`);
        assert.ok(!w.deco.includes('underline'), `${name} is underlined (${w.deco})`);
        seen.push(`${name} “${w.cls}”`);
      }
      if (i === 0) await h.shot('lang-ja.html', 'names-line');
      if (i === 2) {
        assert.ok(l.words.some((x) => x.text === '経済的'), `経済的 is not one word: ${l.words.map((x) => x.text).join(' / ')}`);
        const keizai = await look('lang-ja.html', '経済的', true);
        assert.match(keizai.pinned, /economic/i, `経済的's panel: ${keizai.pinned}`);
        seen.push(`経済的 one word (“${keizai.quick.slice(0, 50)}”)`);
      }
    }
    h.say('names plain', seen.join(', '));
    await lineAt('lang-ja.html', 6, LANG_JA_LINES[1]);
    const john = await look('lang-ja.html', 'ジョンさん', true);
    assert.match(john.quick, /John/, `ジョンさん's popup: ${john.quick}`);
    assert.match(john.pinned, /given name/, `ジョンさん's panel does not say what kind of name: ${john.pinned}`);
    assert.match(john.pinned, /polite name suffix/, `ジョンさん's panel does not explain さん: ${john.pinned}`);
    await h.shot('lang-ja.html', 'names-john');
    h.say('names looked up', `ジョンさん: “${john.quick.slice(0, 80)}”`);
  }

  // ------------------------------------------------------------------ LANG-53: tones
  if (h.wants('tones')) {
    h.step = 'tones: readings as said';
    await target('zh', { mode: 'study' });
    assert.equal((await read('overlayWords'))?.toneColours ?? false, false, 'tone colours are on in a fresh profile');
    await h.open(`${site.origin}/lang-zh.html`);
    const reading = (l, text) => l.words.find((w) => w.text === text);
    let l0 = await lineAt('lang-zh.html', 2, LANG_ZH_LINES[0]);
    assert.equal(l0.tonesFlag, 'false', 'the overlay host says tone colours are on');
    assert.equal(reading(l0, '你好')?.rt, 'ní hǎo', `你好: ${JSON.stringify(reading(l0, '你好'))} in ${l0.words.map((w) => w.text).join(' / ')}`);
    // 不 before a fourth tone is said bú. The word resolves to CC-CEDICT's 不是 [bu4 shi5], so 是 is neutral here.
    assert.match(reading(l0, '不是')?.rt ?? '', /^bú sh/, `不是: ${JSON.stringify(reading(l0, '不是'))}`);
    assert.ok(l0.words.every((w) => w.tones.length === 0 || w.tones.every((t) => t.color === l0.ink)), 'characters are coloured with the setting off');
    let l1 = await lineAt('lang-zh.html', 6, LANG_ZH_LINES[1]);
    assert.equal(reading(l1, '一起')?.rt, 'yì qǐ', `一起: ${JSON.stringify(reading(l1, '一起'))} in ${l1.words.map((w) => w.text).join(' / ')}`);
    assert.equal(reading(l1, '一个')?.rt, 'yí ge', `一个: ${JSON.stringify(reading(l1, '一个'))}`);
    const said = await look('lang-zh.html', '一个', true);
    assert.match(said.pinned, /said yí ge/, `一个's panel does not give the reading as said: ${said.pinned}`);
    h.say('readings as said', `你好 ${reading(l0, '你好').rt}, 不是 ${reading(l0, '不是').rt}, 一起 ${reading(l1, '一起').rt}, 一个 ${reading(l1, '一个').rt}; panel “${said.pinned.match(/said[^|]*/)?.[0]}”`);

    h.step = 'tones: colour switch';
    const colours = await flip('Colour Chinese and Thai tones');
    assert.equal(colours.before.checked, 'false');
    await h.until(async () => ((await read('overlayWords'))?.toneColours === true ? 1 : null), 'turning the switch on did not save the setting');
    h.say('tone colour switch', `off, then on (saved); “${colours.after.description.slice(0, 80)}…”`);

    h.step = 'tones: colours';
    await h.open(`${site.origin}/lang-zh.html`);
    l0 = await lineAt('lang-zh.html', 2, LANG_ZH_LINES[0]);
    assert.equal(l0.tonesFlag, 'true', 'the overlay host did not turn tone colours on');
    const nihao = reading(l0, '你好');
    assert.deepEqual(nihao.tones.map((t) => t.color), [TONE_RGB[2], TONE_RGB[3]], `你好's colours: ${JSON.stringify(nihao.tones)}`);
    assert.equal(reading(l0, '不是').tones[0]?.color, TONE_RGB[2], `不是's colours: ${JSON.stringify(reading(l0, '不是').tones)}`);
    assert.ok(nihao.deco.includes('underline'), `你好 lost its state underline (${nihao.deco})`);
    await h.shot('lang-zh.html', 'tones-line');
    l1 = await lineAt('lang-zh.html', 6, LANG_ZH_LINES[1]);
    const yige = reading(l1, '一个');
    assert.deepEqual(yige.tones.map((t) => t.color), [TONE_RGB[2], l1.ink], `一个's colours (个 neutral keeps the text colour): ${JSON.stringify(yige.tones)}`);
    h.say('tone colours', `你好 ${nihao.tones.map((t) => t.color).join(' ')}; 一个 ${yige.tones.map((t) => t.color).join(' ')} (个 neutral); underline kept (${nihao.cls})`);

    h.step = 'tones: pointer';
    await moveMouse(b, 'lang-zh.html', yige.x, yige.y);
    let hovered; let under;
    for (let i = 0; i < 20; i++) {
      await sleep(150);
      hovered = await h.evaluate('lang-zh.html', WORDS);
      under = hovered.words[yige.i];
      if (under.tones.every((t) => t.color === hovered.ink)) break;
    }
    assert.ok(under.tones.every((t) => t.color === hovered.ink), `under the pointer 一个 is ${JSON.stringify(under.tones)}, not ${hovered.ink}`);
    await moveMouse(b, 'lang-zh.html', 30, 30);
    await sleep(900);
    h.say('tone colours under the pointer', `一个: ${under.tones.map((t) => t.color).join(' ')} (the text colour)`);

    h.step = 'tones: dictionary tones';
    const changes = await flip('Show tones as they are said');
    assert.equal(changes.before.checked, 'true', 'tone changes are off in a fresh profile');
    await h.until(async () => ((await read('overlayWords'))?.toneChanges === false ? 1 : null), 'turning tone changes off did not save the setting');
    await h.open(`${site.origin}/lang-zh.html`);
    l0 = await lineAt('lang-zh.html', 2, LANG_ZH_LINES[0]);
    const plain = reading(l0, '你好');
    assert.equal(plain.rt, 'nǐ hǎo', `with tone changes off, 你好 reads ${plain.rt}`);
    assert.deepEqual(plain.tones.map((t) => t.color), [TONE_RGB[3], TONE_RGB[3]], `with tone changes off, 你好's colours: ${JSON.stringify(plain.tones)}`);
    await h.shot('lang-zh.html', 'tones-dictionary');
    h.say('dictionary tones', `你好 ${plain.rt}, ${plain.tones.map((t) => t.color).join(' ')}`);
    await store({ overlayWords: { chineseReading: 'pinyin', toneColours: false, toneChanges: true } });
  }

  // ------------------------------------------------------------------ LANG-56: measure words and chengyu
  if (h.wants('measure')) {
    h.step = 'measure';
    await target('zh', { mode: 'study' });
    await h.open(`${site.origin}/lang-zh.html`);
    await lineAt('lang-zh.html', 2, LANG_ZH_LINES[0]);
    const shu = await look('lang-zh.html', '书', true);
    assert.match(shu.quick, /本 běn/, `书's quick popup has no measure word: ${shu.quick}`);
    assert.match(shu.pinned, /measure words? \| 本 běn/, `书's panel: ${shu.pinned}`);
    assert.doesNotMatch(shu.pinned, /CL:|\[ben3\]/, `书's panel still has CC-CEDICT notation: ${shu.pinned}`);
    await h.shot('lang-zh.html', 'measure-shu');
    h.say('measure word', `书: quick “${shu.quick.match(/本 běn/)?.[0]}”; panel “${shu.pinned.match(/measure words?( \| [^|]+){1,4}/)?.[0]}”`);

    const l2 = await lineAt('lang-zh.html', 10, LANG_ZH_LINES[2]);
    const idiom = l2.words.find((w) => w.text === '一石二鸟');
    assert.ok(idiom, `一石二鸟 is not one word: ${l2.words.map((w) => w.text).join(' / ')}`);
    assert.match(idiom.cls, /\bexpr\b/, `一石二鸟 is not drawn as an expression: “${idiom.cls}”`);
    const panel = await look('lang-zh.html', '一石二鸟', true);
    assert.match(panel.pinned, /two birds/i, `一石二鸟's panel: ${panel.pinned}`);
    assert.doesNotMatch(panel.pinned, /\(idiom\)/, `一石二鸟's meaning still says (idiom): ${panel.pinned}`);
    h.say('chengyu', `一石二鸟 “${idiom.cls}”: ${panel.quick.slice(0, 80)}`);
  }

  const skipped = h.results.filter((r) => r.endsWith('(not checked)'));
  console.log(skipped.length ? `\nWave 7 language checks passed in ${b.version}, except ${skipped.join(', ')}.` : `\nAll wave 7 language checks passed in ${b.version}.`);
} catch (error) {
  console.error(`\n✗ failed at ${h.step}: ${error.message}`);
  if (process.env.E2E_DEBUG) console.error(error.stack);
  process.exitCode = 1;
} finally {
  await b.close();
  site.close();
}
