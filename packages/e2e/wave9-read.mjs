// The reader (wave 9, W46), on the reader page of a fresh test build:
//
// - paste     READ-03: paste German text; its words are analysed and coloured; pointing at "Katze"
//             shows the word popup with its meaning; a click pins it; E saves a card whose scene is the
//             sentence the word is in, with the paragraph as context and the reader as its source.
// - mark      READ-16: "Mark page as read" counts the words on screen as exposure events, without the
//             word looked up; pressing it again counts nothing ("already counted").
// - position  READ-07: scrolled halfway down a longer text, the page opened again comes back to the
//             same paragraph, and paragraphs scrolled past are counted as read.
// - epub      READ-01, READ-05, READ-18: a generated Japanese EPUB with furigana and right-to-left page
//             progression opens in vertical columns, with its chapters from the table of contents;
//             生物 under なまもの furigana is read as なまもの (raw food); the popup sits beside the column;
//             marking the word known hides its furigana; the book is listed and can be removed.
// - timing    READ-03: a 300 KB Japanese text file: time to the first coloured words, how few
//             paragraphs were analysed, and the time to coloured words after jumping to the middle.
//
//   node wave9-read.mjs <chromium|firefox> [--shots dir] [--only paste,mark,...] [--no-build]
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { CLICK, setUp, sleep } from './lib/harness.mjs';

const require = createRequire(new URL('../extension/package.json', import.meta.url));
const { zipSync, strToU8 } = await import(require.resolve('fflate'));

const h = await setUp('wave9-read.mjs');
const { b } = h;
const facts = {};

// ------------------------------------------------------------------ fixtures

const GERMAN = [
  'Am Morgen sitzt die Katze auf dem Dach. Der Hund schläft noch im Garten, und die Sonne scheint warm.',
  'Später kommt der Briefträger. Er bringt einen Brief von meiner Schwester, die in Berlin wohnt.',
  'Wir trinken zusammen Kaffee und sprechen über die Ferien. Das Wetter ist schön, aber kalt.',
].join('\n\n');

const XHTML = (title, body) => `<?xml version="1.0" encoding="UTF-8"?><html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops" lang="ja"><head><title>${title}</title><style>p{color:red}</style></head><body>${body}</body></html>`;
function japaneseEpub() {
  const many = Array.from({ length: 12 }, (_, i) => `<p>${i + 1}。今日は天気がいいので、友達と公園へ行きました。</p>`).join('');
  return zipSync({
    mimetype: [strToU8('application/epub+zip'), { level: 0 }],
    'META-INF/container.xml': strToU8('<?xml version="1.0"?><container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container"><rootfiles><rootfile full-path="OPS/book.opf" media-type="application/oebps-package+xml"/></rootfiles></container>'),
    'OPS/book.opf': strToU8(`<?xml version="1.0" encoding="UTF-8"?><package xmlns="http://www.idpf.org/2007/opf" version="3.0" unique-identifier="id"><metadata xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:identifier id="id">w46</dc:identifier><dc:title>ルビの本</dc:title><dc:creator>試験</dc:creator><dc:language>ja</dc:language></metadata><manifest><item id="nav" href="nav.xhtml" media-type="application/xhtml+xml" properties="nav"/><item id="c1" href="c1.xhtml" media-type="application/xhtml+xml"/><item id="c2" href="c2.xhtml" media-type="application/xhtml+xml"/></manifest><spine page-progression-direction="rtl"><itemref idref="c1"/><itemref idref="c2"/></spine></package>`),
    'OPS/nav.xhtml': strToU8(XHTML('目次', '<nav epub:type="toc"><ol><li><a href="c1.xhtml">第一章　市場</a></li><li><a href="c2.xhtml">第二章　公園</a></li></ol></nav>')),
    'OPS/c1.xhtml': strToU8(XHTML('一', `<h1>第一章　市場</h1><p>市場で<ruby>生物<rt>なまもの</rt></ruby>を買いました。<script>document.title="pwned"</script></p><p><ruby>魚<rt>さかな</rt></ruby>はとても新しいです。</p>${many}`)),
    'OPS/c2.xhtml': strToU8(XHTML('二', '<h1>第二章　公園</h1><p>公園で犬と遊びました。</p>')),
  });
}

/** About 300 KB of Japanese (UTF-8), one paragraph per line: varied sentences from a small vocabulary. */
function longJapanese(bytes = 300_000) {
  const who = ['私', '友達', '先生', '母', '兄', '子供たち', '田中さん', '隣の人'];
  const when = ['昨日', '今朝', '週末に', '夕方', '去年の夏', '毎日', '明日'];
  const where = ['公園で', '駅の前で', '図書館で', '家で', '海の近くで', '学校で', '店で'];
  const what = ['本を読みました', '写真を撮りました', 'ご飯を食べました', '手紙を書きました', '音楽を聞きました', '友達と話しました', '新しい靴を買いました'];
  const after = ['とても楽しかったです', '少し疲れました', 'また行きたいと思います', '雨が降り始めました', '時間があっという間に過ぎました'];
  let s = 12345;
  const pick = (list) => list[(s = (s * 1103515245 + 12345) & 0x7fffffff) % list.length];
  const lines = [];
  let size = 0;
  for (let i = 0; size < bytes; i++) {
    const sentences = Array.from({ length: 4 }, () => `${pick(who)}は${pick(when)}、${pick(where)}${pick(what)}。${pick(after)}。`).join('');
    const line = `${i + 1}　${sentences}`;
    lines.push(line);
    size += Buffer.byteLength(line, 'utf8') + 1;
  }
  return lines.join('\n');
}

// ------------------------------------------------------------------ page-side helpers

/** Puts a file (base64) on the reader's file input, as choosing it would. */
const PUT_BYTES = async ([base64, name]) => {
  const raw = atob(base64);
  const bytes = new Uint8Array(raw.length);
  for (let i = 0; i < raw.length; i++) bytes[i] = raw.charCodeAt(i);
  const input = document.querySelector('input[type="file"]');
  if (!input) throw new Error('no file input');
  const dt = new DataTransfer();
  dt.items.add(new File([bytes], name));
  window.__putAt = performance.now();
  input.files = dt.files;
  input.dispatchEvent(new Event('input', { bubbles: true }));
  input.dispatchEvent(new Event('change', { bubbles: true }));
  return bytes.length;
};

/** Types into the React textarea as pasting would. */
const PASTE = (text) => {
  const area = document.querySelector('textarea');
  if (!area) throw new Error('no textarea');
  Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set.call(area, text);
  area.dispatchEvent(new Event('input', { bubbles: true }));
  return area.value.length;
};

const STATE = () => {
  const content = document.querySelector('.reader-content');
  const words = [...(content?.querySelectorAll('span.w') ?? [])];
  return {
    blocks: content?.querySelectorAll('.rblock').length ?? 0,
    wrapped: content?.querySelectorAll('.rblock[data-wrapped]').length ?? 0,
    words: words.length,
    sample: words.slice(0, 12).map((w) => `${w.textContent}:${w.className.replace(/^w /, '')}`),
    toast: document.querySelector('.reader-toast')?.innerText.replace(/\s+/g, ' ').trim() ?? null,
    title: document.querySelector('.reader-title')?.textContent ?? null,
    progress: document.querySelector('.reader-progress')?.textContent ?? null,
    vertical: document.querySelector('.reader-scroller')?.classList.contains('vertical') ?? false,
    writingMode: content ? getComputedStyle(content).writingMode : null,
    url: location.href,
  };
};

/** Points at a word (by text, the first one, or one with `data-k`), as the mouse would; returns its box. */
const HOVER = ([text, key]) => {
  const w = [...document.querySelectorAll('.reader-content span.w')].find((x) => (key ? x.dataset.k === key : x.textContent === text));
  if (!w) throw new Error(`no word ${text ?? key}`);
  w.scrollIntoView({ block: 'center', inline: 'center' });
  w.dispatchEvent(new MouseEvent('mouseover', { bubbles: true }));
  const r = w.getBoundingClientRect();
  return { left: r.left, right: r.right, top: r.top, bottom: r.bottom, key: w.dataset.k ?? null, cls: w.className };
};
const CLICK_WORD = ([text, key]) => {
  const w = [...document.querySelectorAll('.reader-content span.w')].find((x) => (key ? x.dataset.k === key : x.textContent === text));
  if (!w) throw new Error(`no word ${text ?? key}`);
  w.dispatchEvent(new MouseEvent('click', { bubbles: true }));
  return 1;
};
const POPUP = () => {
  const p = document.querySelector('[data-mitaii="reader-popup"]')?.shadowRoot?.querySelector('.popup');
  if (!p) return null;
  const r = p.getBoundingClientRect();
  return { open: p.classList.contains('open'), pinned: p.classList.contains('pinned'), text: p.innerText.replace(/\s+/g, ' ').slice(0, 300), left: r.left, right: r.right, top: r.top, bottom: r.bottom };
};
const KEY = (key) => {
  document.dispatchEvent(new KeyboardEvent('keydown', { key, code: `Key${key.toUpperCase()}`, bubbles: true }));
  return 1;
};

const PAGE = '/reader.html';
const docIdOf = (url) => new URL(url).searchParams.get('doc');

try {
  const origin = await h.extensionOrigin();
  await h.closeWelcome();
  // The welcome tab closing can detach the frame of the driver's tab (Chromium), and every later
  // visit in that tab then fails: drive a fresh tab instead (as ocr-ahead.mjs does, W41).
  if (b.browser) {
    const plain = b.goto;
    let tab;
    b.goto = async (url) => {
      for (let i = 0; ; i++) {
        try {
          return await (tab ? tab.goto(url, { waitUntil: 'domcontentloaded', timeout: 60_000 }) : plain(url));
        } catch (error) {
          if (!/detached Frame/.test(String(error)) || i >= 3) throw error;
          console.log(`  (the driver's tab was detached: using a new tab)`);
          const old = await b.browser.pages();
          tab = await b.browser.newPage();
          for (const p of old) if (!/e2e-helper|^chrome-extension:\/\/[^/]+\/_generated/.test(p.url())) await p.close().catch(() => {});
          await sleep(1000);
        }
      }
    };
  }

  // ---------------------------------------------------------------- paste German, look up, mine
  if (h.wants('paste')) {
    h.step = 'paste';
    await h.open(`${origin}${PAGE}`);
    await h.until(() => h.evaluate(PAGE, () => document.querySelector('textarea') && 1), 'the start screen did not draw');
    await h.evaluate(PAGE, PASTE, GERMAN);
    await sleep(200);
    await h.evaluate(PAGE, CLICK, ['^Read this text$']);
    const state = await h.until(async () => {
      const s = await h.evaluate(PAGE, STATE);
      return s.words > 20 ? s : null;
    }, 'the pasted text was not analysed');
    assert.equal(state.blocks, 3);
    assert.ok(state.sample.some((w) => /^Katze:/.test(w)), `Katze not among ${state.sample}`);
    facts.docId = docIdOf(state.url);
    h.say('paste', `3 paragraphs, ${state.words} words coloured; first: ${state.sample.slice(0, 6).join(' ')}`);
    await h.shot(PAGE, 'paste');

    await h.evaluate(PAGE, HOVER, ['Katze']);
    const quick = await h.until(async () => {
      const p = await h.evaluate(PAGE, POPUP);
      return p?.open && /cat/i.test(p.text) ? p : null;
    }, 'pointing at Katze did not show its meaning');
    await h.evaluate(PAGE, CLICK_WORD, ['Katze']);
    await h.until(async () => ((await h.evaluate(PAGE, POPUP))?.pinned ? 1 : null), 'a click did not pin the popup');
    await h.shot(PAGE, 'popup');
    await h.evaluate(PAGE, KEY, 'e');
    const toast = await h.until(async () => {
      const s = await h.evaluate(PAGE, STATE);
      return s.toast && /Card saved/.test(s.toast) ? s.toast : null;
    }, 'E did not save a card');
    const card = await h.until(async () => (await h.records('cards')).find((c) => c.scenes?.some((s) => s.source?.site === 'reader')), 'no card from the reader in the database');
    const scene = card.scenes.find((s) => s.source.site === 'reader');
    assert.equal(scene.sentence, 'Am Morgen sitzt die Katze auf dem Dach.');
    assert.equal(scene.sentence.slice(...scene.marks[0]), 'Katze');
    assert.ok(scene.context?.startsWith('Am Morgen sitzt die Katze auf dem Dach. Der Hund schläft'), `context: ${scene.context}`);
    assert.ok(scene.source.url.includes(`reader.html?doc=${facts.docId}&ch=0&b=0`), scene.source.url);
    facts.katzeKey = card.itemKey;
    h.say('mine', `popup “${quick.text.slice(0, 60)}…”, ${toast}; card ${card.headword} (${card.itemKey}), sentence “${scene.sentence}”, context kept, source ${scene.source.url.replace(origin, '')}`);
    await h.evaluate(PAGE, KEY, 'Escape');
  }

  // ---------------------------------------------------------------- mark page as read
  if (h.wants('mark')) {
    h.step = 'mark';
    const before = (await h.records('events')).filter((e) => e.type === 'exposure').length;
    await h.evaluate(PAGE, CLICK, ['^Mark page as read$']);
    const toast = await h.until(async () => {
      const s = await h.evaluate(PAGE, STATE);
      return s.toast && /counted as met/.test(s.toast) ? s.toast : null;
    }, 'marking the page did not say how many words counted');
    const events = (await h.records('events')).filter((e) => e.type === 'exposure');
    const added = events.length - before;
    const counted = Number(toast.match(/(\d+) words?/)[1]);
    assert.equal(added, counted, `${added} exposure events for ${counted} words`);
    assert.ok(counted >= 15, `only ${counted} words`);
    if (facts.katzeKey) assert.ok(!events.slice(before).some((e) => e.key === facts.katzeKey), 'the word looked up was counted as merely met');
    await h.shot(PAGE, 'mark');
    await h.evaluate(PAGE, CLICK, ['^Mark page as read$']);
    const again = await h.until(async () => {
      const s = await h.evaluate(PAGE, STATE);
      return s.toast && /already counted/.test(s.toast) ? s.toast : null;
    }, 'marking the page again did not say it was already counted');
    const after = (await h.records('events')).filter((e) => e.type === 'exposure').length;
    assert.equal(after, events.length);
    h.say('mark', `${toast}; ${added} exposure events, none for ${facts.katzeKey}; again: “${again}”, nothing more recorded`);
  }

  // ---------------------------------------------------------------- position and words read
  if (h.wants('position')) {
    h.step = 'position';
    await h.open(`${origin}${PAGE}`);
    await h.until(() => h.evaluate(PAGE, () => document.querySelector('textarea') && 1), 'the start screen did not draw');
    const long = Array.from({ length: 60 }, (_, i) => `Absatz ${i + 1}. ${GERMAN.split('\n\n')[i % 3]}`).join('\n\n');
    await h.evaluate(PAGE, PASTE, long);
    await sleep(200);
    await h.evaluate(PAGE, CLICK, ['^Read this text$']);
    await h.until(async () => ((await h.evaluate(PAGE, STATE)).words > 20 ? 1 : null), 'the long text was not analysed');
    const id = docIdOf((await h.evaluate(PAGE, STATE)).url);
    // Scroll down in steps, as reading would, to paragraph 30.
    for (let i = 0; i < 12; i++) {
      await h.evaluate(PAGE, (n) => { const s = document.querySelector('.reader-scroller'); s.scrollBy(0, s.clientHeight * 0.8); return n; }, i);
      await sleep(250);
    }
    await h.evaluate(PAGE, () => { document.querySelector('[data-b="30"]').scrollIntoView({ block: 'start' }); return 1; });
    await sleep(1200);
    const where = await h.evaluate(PAGE, () => {
      const view = document.querySelector('.reader-scroller').getBoundingClientRect();
      const first = [...document.querySelectorAll('.rblock')].find((b) => b.getBoundingClientRect().bottom > view.top + 1);
      return { first: Number(first?.dataset.b), progress: document.querySelector('.reader-progress')?.textContent, read: document.querySelector('.read-count')?.textContent ?? '' };
    });
    // The place is written once the scrolling has stopped; in a background tab (Chromium, after the
    // welcome tab closed) timers and scroll events run about once a second, so wait for it to be stored.
    const STORED = (doc) => new Promise((resolve) => {
      const open = indexedDB.open('mitaii-reader');
      open.onerror = () => resolve(null);
      open.onsuccess = () => {
        const get = open.result.transaction('reading').objectStore('reading').get(doc);
        get.onsuccess = () => { resolve(get.result?.position?.block ?? null); open.result.close(); };
        get.onerror = () => { resolve(null); open.result.close(); };
      };
    });
    await h.until(async () => ((await h.inExtension(STORED, id)) === where.first ? 1 : null), `the place (paragraph ${where.first}) was not stored`);
    await h.open(`${origin}${PAGE}?doc=${id}`);
    // Read once the position has stayed the same for a second (the text above is drawn lazily).
    let previous = null;
    const back = await h.until(async () => {
      await sleep(500);
      const s = await h.evaluate(PAGE, () => {
        const view = document.querySelector('.reader-scroller')?.getBoundingClientRect();
        const first = view && [...document.querySelectorAll('.rblock')].find((b) => b.getBoundingClientRect().bottom > view.top + 1);
        return first ? { first: Number(first.dataset.b), read: document.querySelector('.read-count')?.textContent ?? '' } : null;
      });
      const same = s && s.first > 5 && previous?.first === s.first ? s : null;
      previous = s;
      return same;
    }, 'the text did not open where it was left');
    assert.ok(Math.abs(back.first - where.first) <= 1, `left at paragraph ${where.first}, back at ${back.first}`);
    assert.match(back.read, /\d+ words read/);
    h.say('position', `left at paragraph ${where.first} (${where.progress}), opened again at ${back.first}; ${back.read.replace(/^\W+/, '')}`);
    await h.shot(PAGE, 'position');

    // READ-06: the look of this text is remembered (sepia, the plain font, a larger size).
    const LOOK = () => {
      const r = document.querySelector('main.reader');
      const c = document.querySelector('.reader-content');
      return r && c ? { theme: [...r.classList].find((x) => x.startsWith('theme-')), sans: document.querySelector('.reader-scroller').classList.contains('sans'), size: getComputedStyle(c).fontSize, bg: getComputedStyle(r).backgroundColor } : null;
    };
    const before = await h.evaluate(PAGE, LOOK);
    await h.evaluate(PAGE, CLICK, ['^Text settings$', 'body', '[data-slot="collapsible-trigger"]']);
    await h.until(() => h.evaluate(PAGE, () => document.querySelector('[data-slot="segmented-control-item"]') && 1), 'Text settings did not open');
    await h.evaluate(PAGE, CLICK, ['^Sepia$', 'body', '[data-slot="segmented-control-item"]']);
    await h.evaluate(PAGE, CLICK, ['^Plain$', 'body', '[data-slot="segmented-control-item"]']);
    await h.evaluate(PAGE, () => {
      const thumb = document.querySelector('[data-slot="slider-thumb"]');
      const target = thumb.querySelector('input') ?? thumb;
      target.focus();
      for (let i = 0; i < 4; i++) target.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', code: 'ArrowRight', bubbles: true }));
      return 1;
    });
    const changed = await h.until(async () => {
      const l = await h.evaluate(PAGE, LOOK);
      return l?.theme === 'theme-sepia' && l.sans && l.size !== before.size ? l : null;
    }, 'sepia, the plain font and a larger size did not apply');
    await sleep(600);
    await h.shot(PAGE, 'look');
    await h.open(`${origin}${PAGE}?doc=${id}`);
    const kept = await h.until(async () => {
      const l = await h.evaluate(PAGE, LOOK);
      return l?.theme ? l : null;
    }, 'the text did not open again');
    assert.deepEqual(kept, changed, 'the look was not remembered for this text');
    h.say('look', `${before.theme} ${before.size} ${before.bg} → ${changed.theme}, plain font, ${changed.size}, ${changed.bg}; the same after opening the text again`);
  }

  // ---------------------------------------------------------------- a Japanese EPUB: vertical, ruby
  if (h.wants('epub')) {
    h.step = 'epub';
    await h.open(`${origin}${PAGE}`);
    await h.until(() => h.evaluate(PAGE, () => document.querySelector('input[type="file"]') && 1), 'the start screen did not draw');
    await h.evaluate(PAGE, PUT_BYTES, [Buffer.from(japaneseEpub()).toString('base64'), 'ruby.epub']);
    const state = await h.until(async () => {
      const s = await h.evaluate(PAGE, STATE);
      return s.words > 5 ? s : null;
    }, 'the EPUB did not open with its words analysed', 60);
    assert.equal(state.title, 'ルビの本');
    assert.ok(state.vertical, 'a right-to-left Japanese book should open in vertical text');
    assert.equal(state.writingMode, 'vertical-rl');
    const chapters = await h.evaluate(PAGE, () => document.querySelector('.chapters [data-slot="select-trigger"]')?.textContent ?? null);
    assert.match(chapters ?? '', /第一章/);
    const pageTitle = await h.evaluate(PAGE, () => document.title);
    assert.ok(!/pwned/.test(pageTitle), 'a script in the book ran');
    // READ-18: 生物 under なまもの is the "raw food" entry, not せいぶつ "living thing".
    const word = await h.until(async () => {
      const w = await h.evaluate(PAGE, () => [...document.querySelectorAll('.reader-content ruby span.w')].map((x) => x.dataset.k));
      return w.some((k) => k?.startsWith('生物')) ? w : null;
    }, 'no word under the furigana');
    assert.ok(word.includes('生物|なまもの'), `生物 read as ${word}`);
    const box = await h.evaluate(PAGE, HOVER, [null, '生物|なまもの']);
    const popup = await h.until(async () => {
      const p = await h.evaluate(PAGE, POPUP);
      return p?.open ? p : null;
    }, 'pointing at 生物 did not show the popup');
    // Beside the column, not over it.
    assert.ok(popup.left >= box.right - 1 || popup.right <= box.left + 1, `popup ${JSON.stringify(popup)} over the word ${JSON.stringify(box)}`);
    assert.match(popup.text, /raw|perishable|uncooked/i);
    await h.shot(PAGE, 'epub-vertical');
    await h.evaluate(PAGE, CLICK_WORD, [null, '生物|なまもの']);
    await sleep(200);
    await h.evaluate(PAGE, KEY, 'k');
    const hidden = await h.until(async () => {
      const r = await h.evaluate(PAGE, () => {
        const ruby = [...document.querySelectorAll('.reader-content ruby')].find((x) => x.querySelector('span.w')?.dataset.k === '生物|なまもの');
        return ruby ? { known: ruby.classList.contains('known'), visibility: getComputedStyle(ruby.querySelector('rt')).visibility } : null;
      });
      return r?.known && r.visibility === 'hidden' ? r : null;
    }, 'marking 生物 known did not hide its furigana');
    await h.evaluate(PAGE, KEY, 'Escape');
    await h.shot(PAGE, 'epub-known');
    h.say('epub', `“${state.title}” in vertical-rl columns, chapters “${chapters}”, 生物 read as 生物|なまもの (${popup.text.slice(0, 50)}…), popup beside the column, furigana ${hidden.visibility} once known; book script did not run`);

    // The list shows the book; removing it asks first, then it is gone.
    await h.evaluate(PAGE, CLICK, ['^Back to your books and texts$|Your books']);
    await h.until(() => h.evaluate(PAGE, () => (document.querySelector('.library li') ? 1 : null)), 'the list did not draw');
    await h.evaluate(PAGE, CLICK, ['^Remove “ルビの本”$']);
    await h.evaluate(PAGE, CLICK, ['^Remove it$']);
    await h.until(async () => ((await h.evaluate(PAGE, () => document.querySelector('.library')?.textContent ?? '')).includes('ルビの本') ? null : 1), 'the book was not removed');
    h.say('remove', 'the book is gone from the list after confirming');
  }

  // ---------------------------------------------------------------- 300 KB of Japanese
  if (h.wants('timing')) {
    h.step = 'timing';
    await h.open(`${origin}${PAGE}`);
    await h.until(() => h.evaluate(PAGE, () => document.querySelector('input[type="file"]') && 1), 'the start screen did not draw');
    const text = longJapanese();
    const bytes = Buffer.byteLength(text, 'utf8');
    await h.evaluate(PAGE, () => { window.__putAt = 0; return 1; });
    await h.evaluate(PAGE, PUT_BYTES, [Buffer.from(text, 'utf8').toString('base64'), 'long.txt']);
    const first = await h.until(async () => h.evaluate(PAGE, () => {
      const words = document.querySelector('.reader-content span.w');
      if (!words) return null;
      return { ms: Math.round(performance.now() - window.__putAt), blocks: document.querySelectorAll('.rblock').length, wrapped: document.querySelectorAll('.rblock[data-wrapped]').length };
    }), 'the long text did not show coloured words', 90);
    await sleep(1500);
    const settled = await h.evaluate(PAGE, () => ({ blocks: document.querySelectorAll('.rblock').length, wrapped: document.querySelectorAll('.rblock[data-wrapped]').length, sinceLoad: Math.round(performance.now()) }));
    const jump = await h.evaluate(PAGE, async () => {
      const blocks = document.querySelectorAll('.rblock');
      const middle = blocks[Math.floor(blocks.length / 2)];
      const t0 = performance.now();
      middle.scrollIntoView({ block: 'start' });
      return new Promise((resolve) => {
        const tick = () => (middle.dataset.wrapped ? resolve({ ms: Math.round(performance.now() - t0), index: Number(middle.dataset.b) }) : performance.now() - t0 > 20000 ? resolve({ error: 'not analysed after 20 s' }) : requestAnimationFrame(tick));
        tick();
      });
    });
    assert.ok(!jump.error, jump.error);
    // Scrolling: the longest frame while scrolling through 40 screens.
    const scroll = await h.evaluate(PAGE, async () => {
      const s = document.querySelector('.reader-scroller');
      let last = performance.now();
      let worst = 0;
      let frames = 0;
      for (let i = 0; i < 40; i++) {
        s.scrollBy(0, s.clientHeight);
        await new Promise((r) => requestAnimationFrame(r));
        const now = performance.now();
        worst = Math.max(worst, now - last);
        last = now;
        frames++;
      }
      return { frames, worstFrameMs: Math.round(worst) };
    });
    facts.timing = { bytes, ...first, settled, jump, scroll };
    assert.ok(settled.wrapped < settled.blocks / 4, `analysed ${settled.wrapped} of ${settled.blocks} paragraphs up front`);
    h.say('timing', `${Math.round(bytes / 1024)} KB, ${settled.blocks} paragraphs: first coloured words ${first.ms} ms after choosing the file (${first.wrapped} paragraphs analysed then, ${settled.wrapped} after 1.5 s); jump to paragraph ${jump.index}: coloured in ${jump.ms} ms; 40 screens scrolled, worst frame ${scroll.worstFrameMs} ms`);
    await h.shot(PAGE, 'long-japanese');
  }

  console.log(`\nAll checks passed in ${b.version}: ${h.results.join(", ")}`);
  console.log(JSON.stringify(facts));
} catch (error) {
  console.error(`\n✗ ${h.step}: ${error.stack ?? error.message}`);
  process.exitCode = 1;
} finally {
  await b.close();
  h.site.close();
}
