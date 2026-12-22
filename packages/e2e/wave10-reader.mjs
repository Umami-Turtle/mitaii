// The reader, wave 10 (W52), on a fresh test build and a local test site:
//
// - menu      READ-20: the right-click items are there; "Read selection in mitaii" on a page of the
//             local site (page lookup off there) opens the selected paragraph in the reader, with its
//             source; the page itself is left exactly as it was.
// - article   READ-02: "Open this page in mitaii's reader" on a news page: the article alone (title,
//             headings, paragraphs), no menu, advert or footer; its picture only when the learner
//             turns pictures from the web on; listed as a web article from its site.
// - cursor    READ-19: `]` moves a word cursor from word to word, D to the next sentence; the cursor
//             word is said to screen readers and its popup opens; E makes a card of it.
// - marks     READ-07: selected words highlighted with a note (the note field takes focus, saved as
//             typed), B bookmarks the place; both listed, drawn again after reopening, "Go there"
//             brings a highlight back on screen.
// - paged     READ-05: a long German text in pages: Page Down, the wheel and the page edge turn
//             pages; a larger text size and back to scrolling keep the same word on screen; a
//             Japanese text in vertical pages turns too.
// - analysis  READ-08, READ-09: a generated German EPUB of three chapters is looked through in the
//             background: share known, the most recurring new words, words worth learning before
//             the chapter, each chapter's estimate; "Make a card" from the list.
// - aloud     READ-11: reading aloud lights the sentence and the word being said, goes on to the next
//             sentence, skips, pauses and goes on, starts from the word cursor and from a clicked
//             word, uses the chosen speed. The hidden browsers have no voices, so the page gets a
//             stand-in device voice that reports word boundaries as a real one does.
// - pdf       READ-04: a generated PDF opens as text with its pages; a scan says it has no text.
// - backup    READ-21: a backup is taken, a book removed and a note dropped, the backup restored:
//             the books, chapters, pictures, marks and notes are back exactly; the export zip has
//             the books as files.
//
//   node wave10-reader.mjs <chromium|firefox> [--shots dir] [--only menu,article,...] [--no-build]
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { CATCH_DOWNLOADS, CLICK, setUp, sleep } from './lib/harness.mjs';

const require = createRequire(new URL('../extension/package.json', import.meta.url));
const { zipSync, unzipSync, strToU8, strFromU8 } = await import(require.resolve('fflate'));

const h = await setUp('wave10-reader.mjs');
const { b } = h;
const facts = {};

// ------------------------------------------------------------------ fixtures

const GERMAN = [
  'Am Morgen sitzt die Katze auf dem Dach. Der Hund schläft noch im Garten, und die Sonne scheint warm.',
  'Später kommt der Briefträger. Er bringt einen Brief von meiner Schwester, die in Berlin wohnt.',
  'Wir trinken zusammen Kaffee und sprechen über die Ferien. Das Wetter ist schön, aber kalt.',
];

const page = (title, body, lang = 'de') => `<!doctype html><html lang="${lang}"><head><meta charset="utf-8"><title>${title}</title></head><body>${body}</body></html>`;
// A 1 × 1 blue PNG.
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==', 'base64');

function writeSite() {
  const dir = path.join(h.site.dir, 'reader-site');
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'bridge.png'), PNG);
  fs.writeFileSync(path.join(dir, 'selection.html'), page('Ein kleiner Text', `<h1>Ein kleiner Text</h1>${GERMAN.map((p, i) => `<p id="p${i}">${p}</p>`).join('')}`));
  const paragraphs = [
    'Die Stadt hat am Montag eine neue Brücke über den Fluss eröffnet. Hunderte Menschen kamen schon am frühen Morgen, um als Erste über die Brücke zu gehen. Der Bürgermeister sprach von einem großen Tag für die ganze Region.',
    'Die Arbeiten an der Brücke haben fast drei Jahre gedauert. Wegen des Hochwassers im letzten Frühling mussten die Arbeiter zwei Monate lang warten. Trotzdem ist die Brücke nur wenig teurer geworden als geplant.',
    'Viele Familien wohnen auf der anderen Seite des Flusses. Bisher mussten sie jeden Tag einen Umweg von zwanzig Minuten fahren. Jetzt können die Kinder mit dem Fahrrad zur Schule fahren.',
    'Eine Frau sagte, sie habe lange auf diesen Tag gewartet. Ihr Mann arbeitet in der Altstadt und braucht nun nur noch zehn Minuten. Ein älterer Herr erzählte, dass es früher an dieser Stelle eine Fähre gab.',
    'Am Abend gab es ein Fest mit Musik am Ufer. Die Brücke wurde mit bunten Lichtern beleuchtet, und viele Menschen blieben bis spät in die Nacht.',
  ];
  fs.writeFileSync(path.join(dir, 'article.html'), page('Neue Brücke über den Fluss – Stadtzeitung', `
<header><nav><a href="/">Startseite</a> <a href="/politik">Politik</a> <a href="/sport">Sport</a> <a href="/login">Anmelden</a></nav></header>
<aside class="ad">Werbung: Jetzt günstige Reisen buchen!</aside>
<main><article>
<h1>Neue Brücke über den Fluss</h1>
<p class="byline">Von Anna Schmidt</p>
<p>${paragraphs[0]}</p><p>${paragraphs[1]}</p>
<h2>Was die Menschen sagen</h2>
<figure><img src="bridge.png" alt="Die neue Brücke am Abend" width="120" height="80"><figcaption>Die neue Brücke am Abend.</figcaption></figure>
<p>${paragraphs[2]}</p><p>${paragraphs[3]}</p><p>${paragraphs[4]}</p>
</article></main>
<footer>© Stadtzeitung · Impressum · Datenschutz</footer>`));
  return dir;
}

const XHTML = (lang, title, body) => `<?xml version="1.0" encoding="UTF-8"?><html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops" lang="${lang}"><head><title>${title}</title></head><body>${body}</body></html>`;
/** A German book of three chapters in which a few less common words come back again and again. */
function germanEpub() {
  const chapters = [
    ['Am Hafen', [
      'Der alte Fischer wohnt in einem kleinen Haus am Hafen. Jeden Morgen sieht er den Leuchtturm und die Möwen über dem Wasser.',
      'Die Möwen schreien laut, wenn der Fischer mit seinem Boot hinausfährt. Der Leuchtturm steht seit hundert Jahren auf dem Felsen.',
      'Am Abend sitzt der Fischer vor dem Haus und schaut auf den Leuchtturm. Er erzählt den Kindern Geschichten über die Möwen.',
    ]],
    ['Der Sturm', [
      'In der Nacht kommt ein Sturm. Die Wellen schlagen gegen den Felsen, und das Licht vom Leuchtturm wandert über das Meer.',
      'Der Fischer kann nicht schlafen. Er hört den Sturm und denkt an die Boote im Hafen.',
      'Am Morgen ist der Sturm vorbei. Die Möwen fliegen wieder, und der Fischer geht zum Hafen.',
    ]],
    ['Ein neuer Tag', [
      'Das Boot des Fischers liegt noch am Steg. Der Leuchtturm hat in der Nacht viele Boote gerettet.',
      'Die Kinder laufen zum Hafen und bringen dem Fischer Brot und Kaffee. Die Sonne scheint, und das Meer ist ruhig.',
    ]],
  ];
  const files = {
    mimetype: [strToU8('application/epub+zip'), { level: 0 }],
    'META-INF/container.xml': strToU8('<?xml version="1.0"?><container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container"><rootfiles><rootfile full-path="OPS/book.opf" media-type="application/oebps-package+xml"/></rootfiles></container>'),
    'OPS/book.opf': strToU8(`<?xml version="1.0" encoding="UTF-8"?><package xmlns="http://www.idpf.org/2007/opf" version="3.0" unique-identifier="id"><metadata xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:identifier id="id">w52</dc:identifier><dc:title>Der Leuchtturm</dc:title><dc:creator>Test</dc:creator><dc:language>de</dc:language></metadata><manifest><item id="nav" href="nav.xhtml" media-type="application/xhtml+xml" properties="nav"/><item id="pic" href="cover.png" media-type="image/png"/>${chapters.map((_, i) => `<item id="c${i}" href="c${i}.xhtml" media-type="application/xhtml+xml"/>`).join('')}</manifest><spine>${chapters.map((_, i) => `<itemref idref="c${i}"/>`).join('')}</spine></package>`),
    'OPS/nav.xhtml': strToU8(XHTML('de', 'Inhalt', `<nav epub:type="toc"><ol>${chapters.map(([title], i) => `<li><a href="c${i}.xhtml">${title}</a></li>`).join('')}</ol></nav>`)),
    'OPS/cover.png': PNG,
  };
  chapters.forEach(([title, paragraphs], i) => {
    files[`OPS/c${i}.xhtml`] = strToU8(XHTML('de', title, `<h1>${title}</h1>${i === 0 ? '<p><img src="cover.png" alt="Der Leuchtturm"/></p>' : ''}${paragraphs.map((p) => `<p>${p}</p>`).join('')}`));
  });
  return zipSync(files);
}

/** Japanese paragraphs for vertical pages. */
const JAPANESE = Array.from({ length: 30 }, (_, i) => `${i + 1}。今日は天気がいいので、友達と公園へ行きました。公園には大きな木があって、子供たちが遊んでいました。私たちはベンチに座って、お茶を飲みながら話しました。`).join('\n\n');

const pdfString = (text) => `(${[...text].map((c) => {
  const code = c.charCodeAt(0);
  if (c === '(' || c === ')' || c === '\\') return `\\${c}`;
  return code > 126 ? `\\${code.toString(8).padStart(3, '0')}` : c;
}).join('')})`;
/** A small PDF (Helvetica, WinAnsi): each page a list of paragraphs of lines; `scan` draws boxes, no text. */
function makePdf(pages, { title, scan = false } = {}) {
  const objects = [];
  const add = (body) => objects.push(body) && objects.length;
  const catalog = add('');
  const pagesObj = add('');
  const font = add('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>');
  const pageIds = [];
  pages.forEach((paragraphs, index) => {
    let content;
    if (scan) content = `0.2 g 72 ${600 - index * 10} 400 100 re f\n`;
    else {
      content = 'BT /F1 12 Tf 72 720 Td 14 TL\n';
      paragraphs.forEach((lines, p) => {
        if (p > 0) content += '0 -30 Td\n';
        lines.forEach((line, l) => { if (l > 0) content += 'T*\n'; content += `${pdfString(line)} Tj\n`; });
      });
      content += `ET\nBT /F1 10 Tf 300 40 Td ${pdfString(String(index + 1))} Tj ET\n`;
    }
    const stream = add(`<< /Length ${content.length} >>\nstream\n${content}endstream`);
    pageIds.push(add(`<< /Type /Page /Parent ${pagesObj} 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 ${font} 0 R >> >> /Contents ${stream} 0 R >>`));
  });
  objects[pagesObj - 1] = `<< /Type /Pages /Kids [${pageIds.map((id) => `${id} 0 R`).join(' ')}] /Count ${pageIds.length} >>`;
  objects[catalog - 1] = `<< /Type /Catalog /Pages ${pagesObj} 0 R >>`;
  const info = title ? add(`<< /Title ${pdfString(title)} >>`) : 0;
  let out = '%PDF-1.4\n';
  const offsets = [];
  objects.forEach((body, i) => { offsets.push(out.length); out += `${i + 1} 0 obj\n${body}\nendobj\n`; });
  const xref = out.length;
  out += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n${offsets.map((o) => `${String(o).padStart(10, '0')} 00000 n \n`).join('')}`;
  out += `trailer\n<< /Size ${objects.length + 1} /Root ${catalog} 0 R${info ? ` /Info ${info} 0 R` : ''} >>\nstartxref\n${xref}\n%%EOF\n`;
  return Buffer.from(out, 'latin1');
}

// ------------------------------------------------------------------ page-side helpers

const PUT_BYTES = async ([base64, name]) => {
  const raw = atob(base64);
  const bytes = new Uint8Array(raw.length);
  for (let i = 0; i < raw.length; i++) bytes[i] = raw.charCodeAt(i);
  const input = document.querySelector('input[type="file"]');
  if (!input) throw new Error('no file input');
  const dt = new DataTransfer();
  dt.items.add(new File([bytes], name));
  input.files = dt.files;
  input.dispatchEvent(new Event('input', { bubbles: true }));
  input.dispatchEvent(new Event('change', { bubbles: true }));
  return bytes.length;
};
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
    words: words.length,
    text: content?.innerText.replace(/\s+/g, ' ').trim().slice(0, 400) ?? '',
    headings: [...(content?.querySelectorAll('h1, h2, h3') ?? [])].map((x) => x.textContent.trim()),
    toast: document.querySelector('.reader-toast')?.innerText.replace(/\s+/g, ' ').trim() ?? null,
    title: document.querySelector('.reader-title')?.textContent ?? null,
    source: document.querySelector('.source-link')?.getAttribute('href') ?? null,
    alert: document.querySelector('[role="alert"]')?.textContent ?? null,
    pageCount: document.querySelector('.page-count')?.textContent ?? null,
    paged: document.querySelector('.reader-scroller')?.classList.contains('paged') ?? false,
    vertical: document.querySelector('.reader-scroller')?.classList.contains('vertical') ?? false,
    chapter: document.querySelector('.chapters [data-slot="select-trigger"]')?.textContent ?? null,
    url: location.href,
  };
};
const KEY = (key) => {
  document.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }));
  return 1;
};
const POPUP = () => {
  const p = document.querySelector('[data-mitaii="reader-popup"]')?.shadowRoot?.querySelector('.popup');
  return p ? { open: p.classList.contains('open'), pinned: p.classList.contains('pinned'), text: p.innerText.replace(/\s+/g, ' ').slice(0, 200) } : null;
};
/** The word cursor: its word, the paragraph's text before it, and what screen readers are told. */
const CURSOR = () => {
  const w = document.querySelector('.reader-content span.w.cursor');
  if (!w) return null;
  const block = w.closest('.rblock');
  const range = document.createRange();
  range.setStart(block, 0);
  range.setEndBefore(w);
  const r = w.getBoundingClientRect();
  const view = document.querySelector('.reader-scroller').getBoundingClientRect();
  return {
    word: w.textContent,
    block: Number(block.dataset.b),
    before: range.toString().trim().slice(-40),
    live: (() => { const s = document.querySelector('p[aria-live] span[lang]'); return s ? `${s.textContent} (lang ${s.lang})` : null; })(),
    onScreen: r.bottom > view.top && r.top < view.bottom && r.right > view.left && r.left < view.right,
  };
};
const SWITCH = (label) => {
  const field = [...document.querySelectorAll('.setting')].find((x) => x.querySelector('[data-slot="field-label"], label')?.textContent.trim() === label);
  const s = field?.querySelector('[role="switch"]');
  if (!s) throw new Error(`no switch “${label}”`);
  s.click();
  return 1;
};
/** The custom highlights drawn in the text: name → the texts of their ranges. */
const HIGHLIGHTS = () => Object.fromEntries([...(CSS.highlights ?? new Map())].map(([name, hl]) => [name, [...hl].map((r) => r.toString())]));
/** The first word wholly on screen, and where it is. */
const FIRST_WORD = () => {
  const view = document.querySelector('.reader-scroller').getBoundingClientRect();
  const words = [...document.querySelectorAll('.reader-content span.w')];
  const w = words.find((x) => { const r = x.getBoundingClientRect(); return r.width && r.top >= view.top - 1 && r.bottom <= view.bottom + 1 && r.left >= view.left - 1 && r.right <= view.right + 1; });
  return w ? { word: w.textContent, block: Number(w.closest('.rblock').dataset.b), index: words.indexOf(w) } : null;
};
/** Whether the word at `index` (among all the text's words) is on screen. */
const WORD_ON_SCREEN = (index) => {
  const view = document.querySelector('.reader-scroller').getBoundingClientRect();
  const w = document.querySelectorAll('.reader-content span.w')[index];
  if (!w) return null;
  const r = w.getBoundingClientRect();
  return { word: w.textContent, on: r.width > 0 && r.top >= view.top - 1 && r.bottom <= view.bottom + 1 && r.left >= view.left - 1 && r.right <= view.right + 1 };
};
/** A stand-in for the device's voice: lists the voice, says each word's start as a real voice does. */
const FAKE_VOICE = () => {
  if (window.__spoken) return 1;
  window.__spoken = [];
  const voice = { name: 'Testvoice', lang: 'de-DE', localService: true, default: true, voiceURI: 'test' };
  class Utterance extends EventTarget {
    constructor(text) {
      super();
      Object.assign(this, { text, lang: '', voice: null, rate: 1, pitch: 1, volume: 1, onboundary: null, onend: null, onerror: null, onstart: null });
    }
  }
  let timers = [];
  let current = null;
  const fire = (u, type, extra = {}) => { const e = Object.assign(new Event(type), extra); u[`on${type}`]?.(e); u.dispatchEvent(e); };
  const synth = {
    getVoices: () => [voice],
    addEventListener() {},
    removeEventListener() {},
    speak(u) {
      current = u;
      window.__spoken.push({ text: u.text, rate: u.rate, lang: u.lang });
      const words = [...u.text.matchAll(/\p{L}+/gu)];
      const step = 300 / (u.rate || 1);
      words.forEach((m, i) => timers.push(setTimeout(() => current === u && fire(u, 'boundary', { name: 'word', charIndex: m.index, charLength: m[0].length }), 40 + i * step)));
      timers.push(setTimeout(() => { if (current === u) { current = null; fire(u, 'end'); } }, 80 + words.length * step));
    },
    cancel() {
      timers.forEach(clearTimeout);
      timers = [];
      if (current) { const u = current; current = null; fire(u, 'error', { error: 'canceled' }); }
    },
    pause() {},
    resume() {},
  };
  Object.defineProperty(window, 'speechSynthesis', { value: synth, configurable: true });
  window.SpeechSynthesisUtterance = Utterance;
  return 1;
};
const SPEECH = () => {
  const get = (n) => (CSS.highlights?.get(n) ? [...CSS.highlights.get(n)].map((r) => r.toString()) : []);
  return { sentence: get('mitaii-speech')[0] ?? null, word: get('mitaii-speech-word')[0] ?? null, spoken: (window.__spoken ?? []).map((s) => s.text), rates: (window.__spoken ?? []).map((s) => s.rate), bar: document.querySelector('.reader-tools [role="toolbar"]')?.innerText.replace(/\s+/g, ' ').trim() ?? null };
};
/** A summary of everything in the reader's database, to compare before and after a restore. */
const READER_DUMP = async () => {
  const db = await new Promise((res, rej) => { const r = indexedDB.open('mitaii-reader'); r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });
  const all = (store) => new Promise((res, rej) => { const r = db.transaction(store).objectStore(store).getAll(); r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });
  try {
    const [docs, chapters, files, reading] = await Promise.all(['docs', 'chapters', 'files', 'reading'].map(all));
    const sizeOf = async (f) => (f.blob ? f.blob.size : f.data?.byteLength ?? f.data?.length ?? 0);
    const out = {};
    for (const d of docs.sort((a, b) => a.id.localeCompare(b.id))) {
      const mine = chapters.filter((c) => c.doc === d.id);
      const pics = files.filter((f) => f.doc === d.id);
      const r = reading.find((x) => x.id === d.id);
      out[d.id] = {
        title: d.title, kind: d.kind, lang: d.lang, chars: d.chars,
        chapters: mine.length, html: mine.reduce((n, c) => n + (c.html?.length ?? 0), 0),
        files: pics.length, bytes: (await Promise.all(pics.map(sizeOf))).reduce((a, b) => a + b, 0),
        marks: (r?.marks ?? []).map((m) => `${m.kind}:${m.text.slice(0, 30)}:${m.colour ?? ''}:${m.note ?? ''}`).sort(),
        position: r?.position ? `${r.position.chapter}/${r.position.block}` : null,
      };
    }
    return out;
  } finally { db.close(); }
};
const CLOSE_TAB = async () => { const api = globalThis.browser ?? chrome; const tab = await api.tabs.getCurrent(); setTimeout(() => api.tabs.remove(tab.id), 50); return 1; };

const PAGE = '/reader.html';
const docIdOf = (url) => new URL(url).searchParams.get('doc');
const ITEMS = '[data-slot="button"], [data-slot="toolbar-button"], button';

/**
 * Makes a page's tab the one shown (as ocr-ahead.mjs does): closing the welcome tab can leave the
 * helper tab in front, and a background tab gets about one frame a second, which stalls the reader's
 * frame-by-frame work (holding a place while the text is laid out) and the screenshots.
 */
const front = (part) => h.inExtension(async (p) => {
  const api = globalThis.browser ?? chrome;
  const tab = (await api.tabs.query({})).find((t) => t.url?.includes(p));
  if (tab) await api.tabs.update(tab.id, { active: true });
  return Boolean(tab);
}, part);
const plainOpen = h.open.bind(h);
h.open = async (url) => {
  await plainOpen(url);
  await front(url.replace(/^[a-z-]+:\/\/[^/]+/, '').replace(/[?#].*/, '')).catch(() => {});
  await sleep(200);
};
/** Presses a key on a slider's thumb, one step at a time (`index`: which slider, from the end when negative). */
const slide = async (index, key, times, scope = 'body') => {
  for (let i = 0; i < times; i++) {
    await h.evaluate(PAGE, ([index, key, scope]) => {
      const thumbs = [...document.querySelectorAll(`${scope} [data-slot="slider-thumb"]`)];
      const thumb = thumbs.at(index);
      const target = thumb.querySelector('input') ?? thumb;
      target.focus();
      target.dispatchEvent(new KeyboardEvent('keydown', { key, code: key, bubbles: true }));
      return 1;
    }, [index, key, scope]);
    await sleep(250);
  }
};

try {
  // The welcome page stays open (as in wave10-review.mjs): Firefox has been seen to drop the helper
  // tab, and the welcome page is the extension page it is opened again from.
  const origin = await h.extensionOrigin();
  writeSite();
  const site = `${h.site.origin}/reader-site`;
  // The welcome tab closing can detach the frame of the driver's tab (Chromium): drive a fresh tab then.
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
  /** The reader opened by the menu in its own tab: waits for it to show the text, returns its state. */
  const menuReader = async (what) => {
    await h.until(async () => ((await b.tabs()).some((u) => u.includes('/reader.html')) ? 1 : null), `${what}: no reader tab opened`);
    await front('/reader.html').catch(() => {});
    return h.until(async () => {
      const s = await h.evaluate(PAGE, STATE);
      return s.words > 5 && s.url.includes('doc=') ? s : null;
    }, `${what}: the reader did not show the text`, 40);
  };
  const closeReaderTabs = async () => {
    for (let i = 0; i < 4 && (await b.tabs()).some((u) => u.includes('/reader.html')); i++) {
      await h.evaluate(PAGE, CLOSE_TAB).catch(() => {});
      await sleep(500);
    }
  };
  const openDoc = async (id) => {
    await h.open(`${origin}${PAGE}?doc=${id}`);
    return h.until(async () => { const s = await h.evaluate(PAGE, STATE); return s.words > 5 ? s : null; }, `the text ${id} did not open`);
  };
  const openStart = async () => {
    await h.open(`${origin}${PAGE}`);
    await h.until(() => h.evaluate(PAGE, () => document.querySelector('textarea') && 1), 'the start screen did not draw');
  };
  const pasteAndRead = async (text, minWords = 10) => {
    await openStart();
    await h.evaluate(PAGE, PASTE, text);
    await sleep(200);
    await h.evaluate(PAGE, CLICK, ['^Read this text$']);
    return h.until(async () => { const s = await h.evaluate(PAGE, STATE); return s.words > minWords ? s : null; }, 'the pasted text was not analysed');
  };
  const toastMatching = (re, what) => h.until(async () => { const s = await h.evaluate(PAGE, STATE); return s.toast && re.test(s.toast) ? s.toast : null; }, what);

  // ---------------------------------------------------------------- READ-20: right-click, selection
  if (h.wants('menu')) {
    h.step = 'menu';
    const items = await h.message({ type: 'readerMenu:items' });
    const titles = items.map((x) => x.title);
    assert.deepEqual(titles, ['Read selection in mitaii', 'Open this page in mitaii’s reader', 'Read this link in mitaii', 'Watch or read later with mitaii']);
    assert.deepEqual(items[0].contexts, ['selection']);
    await h.open(`${site}/selection.html`);
    const before = await h.evaluate('/selection.html', () => ({ html: document.documentElement.outerHTML.length, body: document.body.innerHTML, mitaii: document.querySelectorAll('[data-mitaii]').length }));
    const selected = await h.evaluate('/selection.html', () => { const s = getSelection(); s.removeAllRanges(); s.selectAllChildren(document.getElementById('p1')); return s.toString(); });
    await h.message({ type: 'readerMenu:click', id: 'mitaii-read-selection', url: '*://127.0.0.1/reader-site/selection.html*', selectionText: selected });
    const state = await menuReader('read selection');
    assert.equal(state.blocks, 1, `one paragraph selected, ${state.blocks} shown`);
    assert.ok(state.text.startsWith('Später kommt der Briefträger.'), state.text);
    assert.ok(state.source?.endsWith('/reader-site/selection.html'), `source ${state.source}`);
    const after = await h.evaluate('/selection.html', () => ({ html: document.documentElement.outerHTML.length, body: document.body.innerHTML, mitaii: document.querySelectorAll('[data-mitaii]').length }));
    assert.deepEqual(after, before, 'the page changed');
    await h.shot(PAGE, 'menu-selection');
    facts.selectionDoc = docIdOf(state.url);
    h.say('menu', `items “${titles.join('”, “')}”; the selection opened in a new tab: “${state.text.slice(0, 50)}…”, from ${state.source}; the page itself unchanged (no mitaii element, same HTML)`);
    await closeReaderTabs();
  }

  // ---------------------------------------------------------------- READ-02: article mode
  if (h.wants('article')) {
    h.step = 'article';
    await h.open(`${site}/article.html`);
    await h.message({ type: 'readerMenu:click', id: 'mitaii-read-page', url: '*://127.0.0.1/reader-site/article.html*' });
    const state = await menuReader('open this page');
    assert.equal(state.title, 'Neue Brücke über den Fluss');
    assert.deepEqual(state.headings.slice(0, 2), ['Neue Brücke über den Fluss', 'Was die Menschen sagen']);
    for (const junk of ['Startseite', 'Werbung', 'Impressum', 'Anmelden']) assert.ok(!state.text.includes(junk), `“${junk}” is in the article: ${state.text}`);
    assert.ok(state.text.includes('Die Stadt hat am Montag'), state.text);
    assert.ok(state.source?.endsWith('/reader-site/article.html'), `source ${state.source}`);
    const id = docIdOf(state.url);
    facts.articleDoc = id;
    await closeReaderTabs();
    await openDoc(id);
    const remoteBefore = await h.evaluate(PAGE, () => [...document.querySelectorAll('.reader-content img')].filter((i) => /^https?:/.test(i.getAttribute('src') ?? '')).length);
    await h.evaluate(PAGE, CLICK, ['^Text settings$', 'body', '[data-slot="collapsible-trigger"]']);
    await h.until(() => h.evaluate(PAGE, () => document.querySelector('.setting') && 1), 'Text settings did not open');
    await h.evaluate(PAGE, SWITCH, 'Show pictures from the web');
    const picture = await h.until(() => h.evaluate(PAGE, () => {
      const img = [...document.querySelectorAll('.reader-content img')].find((i) => (i.getAttribute('src') ?? '').endsWith('/reader-site/bridge.png'));
      return img?.complete && img.naturalWidth > 0 ? { src: img.getAttribute('src'), alt: img.alt } : null;
    }), 'the picture did not show after turning pictures from the web on');
    await h.evaluate(PAGE, CLICK, ['^Text settings$', 'body', '[data-slot="collapsible-trigger"]']);
    await h.shot(PAGE, 'article');
    await h.open(`${origin}${PAGE}`);
    const listed = await h.until(() => h.evaluate(PAGE, () => [...document.querySelectorAll('.library li')].map((li) => li.innerText.replace(/\s+/g, ' ')).find((x) => x.includes('Neue Brücke')) ?? null), 'the article is not listed');
    assert.match(listed, /Web article/);
    assert.match(listed, /127\.0\.0\.1/);
    h.say('article', `“${state.title}”, headings ${JSON.stringify(state.headings)}, no menu, advert or footer; picture hidden at first (${remoteBefore} loaded), shown when turned on (${picture.src.replace(h.site.origin, '')}); listed as “${listed.slice(0, 110)}”`);
  }

  // ---------------------------------------------------------------- READ-19: the word cursor
  if (h.wants('cursor')) {
    h.step = 'cursor';
    if (facts.articleDoc) await openDoc(facts.articleDoc);
    else await pasteAndRead(GERMAN.join('\n\n'));
    await h.evaluate(PAGE, KEY, ']');
    const first = await h.until(() => h.evaluate(PAGE, CURSOR), '] did not put the word cursor on a word');
    const moves = [first.word];
    for (let i = 0; i < 3; i++) {
      await h.evaluate(PAGE, KEY, ']');
      await sleep(150);
      moves.push((await h.evaluate(PAGE, CURSOR)).word);
    }
    await h.evaluate(PAGE, KEY, '[');
    await sleep(150);
    const back = await h.evaluate(PAGE, CURSOR);
    assert.equal(back.word, moves[2], `[ went back to ${back.word}, not ${moves[2]}`);
    assert.match(back.live ?? '', new RegExp(`^${back.word} \\(lang \\w+\\)$`), `screen readers are told “${back.live}”`);
    const popup = await h.until(async () => { const p = await h.evaluate(PAGE, POPUP); return p?.open ? p : null; }, 'the cursor word has no popup');
    await h.evaluate(PAGE, KEY, 'd');
    await sleep(200);
    const sentence = await h.evaluate(PAGE, CURSOR);
    assert.ok(sentence.before === '' || /[.!?:]$/.test(sentence.before), `D did not go to a sentence start: “…${sentence.before}” ${sentence.word}`);
    assert.ok(sentence.onScreen, 'the cursor word is off screen');
    await h.shot(PAGE, 'cursor');
    const cardsBefore = (await h.records('cards')).length;
    await h.evaluate(PAGE, KEY, 'e');
    const toast = await toastMatching(/Card saved/, 'E did not make a card of the cursor word');
    const card = await h.until(async () => { const all = await h.records('cards'); return all.length > cardsBefore ? all.find((c) => c.scenes?.some((s) => s.source?.site === 'reader' && s.sentence.includes(sentence.word))) : null; }, 'no card for the cursor word');
    await h.evaluate(PAGE, KEY, 'Escape');
    h.say('cursor', `] ${moves.join(' → ')}, [ back to ${back.word} (“${back.live}”, popup “${popup.text.slice(0, 40)}…”); D to the sentence start “${sentence.word}” after “…${sentence.before.slice(-20)}”; E: ${toast} — card ${card.headword}`);
  }

  // ---------------------------------------------------------------- READ-07: highlights, notes, bookmarks
  if (h.wants('marks')) {
    h.step = 'marks';
    const id = facts.articleDoc ?? docIdOf((await pasteAndRead(GERMAN.join('\n\n'))).url);
    facts.marksDoc = id;
    await openDoc(id);
    // Select three words of a paragraph, as dragging would.
    const chosen = await h.evaluate(PAGE, () => {
      const block = [...document.querySelectorAll('.reader-content p.rblock')].find((p) => p.querySelectorAll('span.w').length > 10);
      const words = block.querySelectorAll('span.w');
      const range = document.createRange();
      range.setStartBefore(words[2]);
      range.setEndAfter(words[4]);
      const s = getSelection();
      s.removeAllRanges();
      s.addRange(range);
      return { text: s.toString(), block: Number(block.dataset.b) };
    });
    await h.until(() => h.evaluate(PAGE, () => document.querySelector('.selection-bar') && 1), 'selecting words did not offer highlighting');
    await h.evaluate(PAGE, CLICK, ['^Highlight with a note$', '.selection-bar', ITEMS]);
    const focused = await h.until(() => h.evaluate(PAGE, () => (document.activeElement?.tagName === 'TEXTAREA' && document.activeElement.closest('#reader-panel-marks') ? 1 : null)), 'the note field did not take focus');
    assert.ok(focused);
    await h.evaluate(PAGE, (note) => {
      const area = document.activeElement;
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set.call(area, note);
      area.dispatchEvent(new Event('input', { bubbles: true }));
      return 1;
    }, 'Wichtig für morgen');
    await sleep(1200);
    await h.evaluate(PAGE, KEY, 'Escape');
    await h.evaluate(PAGE, () => { document.activeElement?.blur(); return 1; });
    await h.evaluate(PAGE, KEY, 'b');
    const toast = await toastMatching(/Bookmark added/, 'B did not bookmark the place');
    const stored = await h.until(async () => {
      const dump = await h.inExtension(READER_DUMP);
      const marks = dump[id]?.marks ?? [];
      return marks.length === 2 && marks.some((m) => m.includes('Wichtig für morgen')) ? marks : null;
    }, 'the highlight with its note and the bookmark were not stored with the text');
    const drawn = await h.evaluate(PAGE, HIGHLIGHTS);
    assert.ok(Object.entries(drawn).some(([name, texts]) => name.startsWith('mitaii-mark-') && texts.includes(chosen.text)), `“${chosen.text}” is not drawn: ${JSON.stringify(drawn)}`);
    await h.shot(PAGE, 'marks');
    // Opened again: drawn again, listed; scrolled away, "Go there" brings it back.
    await openDoc(id);
    await sleep(800);
    const again = await h.until(async () => { const d = await h.evaluate(PAGE, HIGHLIGHTS); return Object.entries(d).some(([n, t]) => n.startsWith('mitaii-mark-') && t.includes(chosen.text)) ? d : null; }, 'the highlight was not drawn after opening the text again');
    assert.ok(again);
    await h.evaluate(PAGE, CLICK, ['^Bookmarks and notes', 'body', '[data-slot="collapsible-trigger"]']);
    const listed = await h.until(() => h.evaluate(PAGE, () => { const l = [...document.querySelectorAll('#reader-panel-marks li.mark')].map((li) => li.innerText.replace(/\s+/g, ' ')); return l.length ? { list: l, stats: document.querySelector('#reader-panel-marks .stats')?.textContent ?? '' } : null; }), 'the marks are not listed');
    assert.equal(listed.list.length, 2);
    await h.evaluate(PAGE, () => { const s = document.querySelector('.reader-scroller'); s.scrollTop = s.scrollHeight; return 1; });
    await sleep(500);
    await h.evaluate(PAGE, CLICK, [`^Go there: “${chosen.text}`, '#reader-panel-marks']);
    const shown = await h.until(() => h.evaluate(PAGE, (b) => {
      const el = document.querySelector(`.rblock[data-b="${b}"]`);
      const view = document.querySelector('.reader-scroller').getBoundingClientRect();
      const r = el?.getBoundingClientRect();
      return r && r.bottom > view.top && r.top < view.bottom ? 1 : null;
    }, chosen.block), '"Go there" did not bring the highlight on screen');
    assert.ok(shown);
    h.say('marks', `“${chosen.text}” highlighted with a note (the note field took focus), ${toast}; stored ${JSON.stringify(stored)}; drawn again after reopening; listed (${listed.list.length}), “${listed.stats}”; Go there brought it back on screen`);
  }

  // ---------------------------------------------------------------- READ-05: pages
  if (h.wants('paged')) {
    h.step = 'paged';
    const long = Array.from({ length: 60 }, (_, i) => `Absatz ${i + 1}. ${GERMAN[i % 3]}`).join('\n\n');
    const opened = await pasteAndRead(long, 20);
    facts.longDoc = docIdOf(opened.url);
    await h.evaluate(PAGE, CLICK, ['^Text settings$', 'body', '[data-slot="collapsible-trigger"]']);
    await h.until(() => h.evaluate(PAGE, () => document.querySelector('.setting') && 1), 'Text settings did not open');
    await h.evaluate(PAGE, SWITCH, 'Pages');
    const count = (s) => s.pageCount?.match(/Page (\d+) of (\d+)/)?.slice(1).map(Number) ?? null;
    const first = await h.until(async () => { const s = await h.evaluate(PAGE, STATE); return s.paged && count(s) ? count(s) : null; }, 'Pages did not turn the text into pages');
    assert.equal(first[0], 1);
    assert.ok(first[1] >= 3, `only ${first[1]} pages`);
    await h.evaluate(PAGE, CLICK, ['^Text settings$', 'body', '[data-slot="collapsible-trigger"]']);
    await sleep(500);
    const pageNow = async () => count(await h.evaluate(PAGE, STATE))[0];
    const at = await pageNow();
    await h.evaluate(PAGE, KEY, 'PageDown');
    await h.until(async () => ((await pageNow()) === at + 1 ? 1 : null), 'Page Down did not turn the page');
    await sleep(700);
    await h.evaluate(PAGE, () => { document.querySelector('.reader-scroller').dispatchEvent(new WheelEvent('wheel', { deltaY: 1, deltaMode: 2, bubbles: true, cancelable: true })); return 1; });
    await h.until(async () => ((await pageNow()) === at + 2 ? 1 : null), 'the wheel did not turn the page');
    await sleep(700);
    await h.evaluate(PAGE, CLICK, ['^Next page$', '.reader-stage']);
    await h.until(async () => ((await pageNow()) === at + 3 ? 1 : null), 'the page edge did not turn the page');
    await sleep(700);
    const word = await h.evaluate(PAGE, FIRST_WORD);
    await h.shot(PAGE, 'paged');
    // A larger text: more pages, the same word still on the page shown.
    await h.evaluate(PAGE, CLICK, ['^Text settings$', 'body', '[data-slot="collapsible-trigger"]']);
    await h.until(() => h.evaluate(PAGE, () => document.querySelector('[data-slot="slider-thumb"]') && 1), 'Text settings did not open');
    await slide(0, 'ArrowRight', 6);
    const bigger = await h.until(async () => { const c = count(await h.evaluate(PAGE, STATE)); return c && c[1] > first[1] ? c : null; }, 'a larger text did not make more pages');
    await sleep(800);
    const kept = await h.evaluate(PAGE, WORD_ON_SCREEN, word.index);
    assert.ok(kept.on, `after a larger text, “${word.word}” (word ${word.index}) is not on page ${bigger[0]}`);
    await h.evaluate(PAGE, SWITCH, 'Pages');
    await h.until(async () => (!(await h.evaluate(PAGE, STATE)).paged ? 1 : null), 'Pages did not turn off');
    await sleep(800);
    const scrolled = await h.evaluate(PAGE, WORD_ON_SCREEN, word.index);
    assert.ok(scrolled.on, `back to scrolling, “${word.word}” is not on screen`);
    h.say('paged', `${first[1]} pages; Page Down, the wheel and the page edge turned to page ${at + 3}; first word “${word.word}” (paragraph ${word.block}); larger text: ${bigger[1]} pages, on page ${bigger[0]} the same word; back to scrolling: still on screen`);

    // Japanese in vertical pages.
    await pasteAndRead(JAPANESE, 20);
    await h.evaluate(PAGE, CLICK, ['^Text settings$', 'body', '[data-slot="collapsible-trigger"]']);
    await h.until(() => h.evaluate(PAGE, () => document.querySelector('.setting') && 1), 'Text settings did not open');
    const vertical = (await h.evaluate(PAGE, STATE)).vertical;
    if (!vertical) await h.evaluate(PAGE, SWITCH, 'Vertical text');
    await h.until(async () => ((await h.evaluate(PAGE, STATE)).vertical ? 1 : null), 'the Japanese text is not vertical');
    await h.evaluate(PAGE, SWITCH, 'Pages');
    const vfirst = await h.until(async () => { const s = await h.evaluate(PAGE, STATE); return s.paged && s.vertical && count(s) ? count(s) : null; }, 'vertical text did not turn into pages');
    await h.evaluate(PAGE, CLICK, ['^Text settings$', 'body', '[data-slot="collapsible-trigger"]']);
    await sleep(500);
    const vword = await h.evaluate(PAGE, FIRST_WORD);
    await h.evaluate(PAGE, KEY, 'PageDown');
    await h.until(async () => ((await pageNow()) === vfirst[0] + 1 ? 1 : null), 'Page Down did not turn the vertical page');
    await sleep(600);
    const vnext = await h.evaluate(PAGE, FIRST_WORD);
    assert.ok(vnext.index > vword.index, `the next vertical page starts at word ${vnext.index}, not after ${vword.index}`);
    await h.shot(PAGE, 'paged-vertical');
    h.say('paged vertical', `Japanese in vertical pages: ${vfirst[1]} pages; Page Down from “${vword.word}” (word ${vword.index}) to “${vnext.word}” (word ${vnext.index})`);
  }

  // ---------------------------------------------------------------- READ-08, READ-09: what is in the book
  if (h.wants('analysis')) {
    h.step = 'analysis';
    await openStart();
    await h.evaluate(PAGE, PUT_BYTES, [Buffer.from(germanEpub()).toString('base64'), 'leuchtturm.epub']);
    const state = await h.until(async () => { const s = await h.evaluate(PAGE, STATE); return s.words > 5 ? s : null; }, 'the EPUB did not open', 60);
    assert.equal(state.title, 'Der Leuchtturm');
    facts.bookDoc = docIdOf(state.url);
    await h.evaluate(PAGE, CLICK, ['^Words in this text$', 'body', '[data-slot="collapsible-trigger"]']);
    const panel = await h.until(() => h.evaluate(PAGE, () => {
      const p = document.querySelector('#reader-panel-words');
      if (!p || !/You know/.test(p.textContent) || p.querySelector('.analysis-progress')) return null;
      const lists = [...p.querySelectorAll('.word-list')].map((ul) => [...ul.querySelectorAll('.word-row')].map((li) => li.querySelector('.word-head')?.textContent.trim()));
      return { summary: p.querySelector('.words-summary')?.innerText.replace(/\s+/g, ' ') ?? '', text: p.innerText.replace(/\s+/g, ' ').slice(0, 600), lists };
    }), 'the book was not looked through', 60);
    const [before, recurring] = panel.lists.length >= 2 ? panel.lists : [[], panel.lists[0] ?? []];
    assert.ok(recurring.some((w) => /leuchtturm/i.test(w)), `Leuchtturm is not among the recurring words: ${recurring}`);
    assert.ok(before.length > 0, 'no words worth learning before the chapter');
    assert.match(panel.text, /This chapter: \d+ ?% known/);
    await h.evaluate(PAGE, CLICK, ['^Each chapter$', '#reader-panel-words', '[data-slot="collapsible-trigger"]']);
    const chapters = await h.until(() => h.evaluate(PAGE, () => { const rows = [...document.querySelectorAll('#reader-panel-words .chapter-list li')].map((li) => li.innerText.replace(/\s+/g, ' ')); return rows.length ? rows : null; }), 'the chapters are not listed');
    assert.ok(chapters.some((r) => /Der Sturm: \d+ ?% known/.test(r)), JSON.stringify(chapters));
    await h.shot(PAGE, 'analysis');
    const word = recurring.find((w) => /leuchtturm/i.test(w));
    const cardsBefore = (await h.records('cards')).length;
    await h.evaluate(PAGE, CLICK, [`^Make a card for ${word}$`, '#reader-panel-words']);
    const card = await h.until(async () => { const all = await h.records('cards'); return all.length > cardsBefore ? all.find((c) => /leuchtturm/i.test(c.headword)) : null; }, 'Make a card made no card');
    const scene = card.scenes.find((s) => s.source?.site === 'reader');
    assert.ok(scene?.sentence.includes('Leuchtturm'), `scene ${JSON.stringify(scene)}`);
    h.say('analysis', `“${panel.summary.slice(0, 160)}”; worth learning first: ${before.slice(0, 5).join(', ')}; recurring: ${recurring.slice(0, 6).join(', ')}; chapters ${JSON.stringify(chapters.slice(0, 3))}; card ${card.headword} from “${scene.sentence}”`);
  }

  // ---------------------------------------------------------------- READ-11: reading aloud
  if (h.wants('aloud')) {
    h.step = 'aloud';
    const opened = await pasteAndRead(GERMAN.join('\n\n'));
    facts.aloudDoc = docIdOf(opened.url);
    await h.evaluate(PAGE, FAKE_VOICE);
    await h.evaluate(PAGE, CLICK, ['^Read aloud$', '.reader-tools']);
    const lit = new Set();
    const first = await h.until(async () => {
      const s = await h.evaluate(PAGE, SPEECH);
      if (s.word) lit.add(s.word);
      return s.sentence && lit.size >= 3 ? s : null;
    }, 'reading aloud did not light the sentence and its words', 20);
    assert.equal(first.sentence, 'Am Morgen sitzt die Katze auf dem Dach.');
    assert.equal(first.spoken[0], 'Am Morgen sitzt die Katze auf dem Dach.');
    for (const w of lit) assert.ok(first.sentence.includes(w), `“${w}” lit outside the sentence`);
    await h.shot(PAGE, 'aloud');
    const second = await h.until(async () => { const s = await h.evaluate(PAGE, SPEECH); return s.sentence?.startsWith('Der Hund') ? s : null; }, 'reading did not go on to the next sentence', 20);
    await h.evaluate(PAGE, CLICK, ['^Next sentence$', '.reader-tools', ITEMS]);
    const skipped = await h.until(async () => { const s = await h.evaluate(PAGE, SPEECH); return s.sentence?.startsWith('Später kommt') ? s : null; }, 'Next sentence did not skip');
    await h.evaluate(PAGE, CLICK, ['^Pause$', '.reader-tools', ITEMS]);
    await sleep(300);
    const paused = await h.evaluate(PAGE, SPEECH);
    await sleep(1000);
    const still = await h.evaluate(PAGE, SPEECH);
    assert.equal(still.spoken.length, paused.spoken.length, 'it went on speaking while paused');
    assert.match(still.bar, /Go on/);
    await h.evaluate(PAGE, CLICK, ['^Go on$', '.reader-tools', ITEMS]);
    const resumed = await h.until(async () => { const s = await h.evaluate(PAGE, SPEECH); return s.spoken.length > paused.spoken.length ? s : null; }, 'Go on did not go on');
    // A click on a word while reading goes on from there.
    await h.evaluate(PAGE, () => { const w = [...document.querySelectorAll('.reader-content span.w')].find((x) => x.textContent === 'trinken'); w.dispatchEvent(new MouseEvent('click', { bubbles: true })); return 1; });
    const clicked = await h.until(async () => { const s = await h.evaluate(PAGE, SPEECH); return s.spoken.at(-1)?.startsWith('trinken') && s.sentence?.startsWith('Wir trinken') ? s : null; }, 'a click on a word did not go on from there');
    // A faster speed for what is said next.
    await slide(-1, 'ArrowRight', 3, '.reader-tools');
    const faster = await h.until(async () => { const s = await h.evaluate(PAGE, SPEECH); return s.rates.at(-1) > 1.05 ? s : null; }, 'a faster speed was not used', 20);
    await h.evaluate(PAGE, CLICK, ['^Stop reading aloud$', '.reader-tools', ITEMS]);
    await h.until(async () => { const s = await h.evaluate(PAGE, SPEECH); return !s.sentence && !s.word ? 1 : null; }, 'stopping did not take the light away');
    const speed = await h.inExtension(async () => (await (globalThis.browser ?? chrome).storage.local.get('reader')).reader ?? null);
    // From the word cursor.
    await h.evaluate(PAGE, () => { const s = document.querySelector('.reader-scroller'); s.scrollTop = 0; return 1; });
    await h.evaluate(PAGE, KEY, ']');
    for (let i = 0; i < 2; i++) { await h.evaluate(PAGE, KEY, ']'); await sleep(120); }
    const cursorWord = (await h.evaluate(PAGE, CURSOR)).word;
    await h.evaluate(PAGE, KEY, 'Escape');
    await h.evaluate(PAGE, CLICK, ['^Read aloud$', '.reader-tools']);
    const fromCursor = await h.until(async () => { const s = await h.evaluate(PAGE, SPEECH); return s.spoken.length > faster.spoken.length && s.sentence ? s : null; }, 'reading aloud from the cursor did not start');
    assert.ok(fromCursor.spoken.at(-1).startsWith(cursorWord), `from the cursor “${cursorWord}” it said “${fromCursor.spoken.at(-1)}”`);
    await h.evaluate(PAGE, CLICK, ['^Stop reading aloud$', '.reader-tools', ITEMS]);
    h.say('aloud', `“${first.sentence}” lit, words ${[...lit].join(', ')}; on to “${second.sentence.slice(0, 30)}…”; Next sentence → “${skipped.sentence.slice(0, 30)}…”; paused (nothing said for 1 s), Go on said “${resumed.spoken.at(-1).slice(0, 30)}…”; a click on “trinken” went on from there; speed ${faster.rates.at(-1).toFixed(1)} used (stored ${JSON.stringify(speed?.aloudSpeed ?? null)}); from the cursor “${cursorWord}”: “${fromCursor.spoken.at(-1).slice(0, 40)}”`);
  }

  // ---------------------------------------------------------------- READ-04: PDF
  if (h.wants('pdf')) {
    h.step = 'pdf';
    const pdf = makePdf([
      [['Die Reise nach Hamburg'], ['Am Freitag fahren wir mit dem Zug nach Hamburg. Die Fahrt', 'dauert ungefähr drei Stunden, und wir lesen unterwegs.']],
      [['In Hamburg besuchen wir den Hafen und essen Fisch.', 'Am Abend gehen wir an der Elbe spazieren.']],
      [['Am Sonntag fahren wir müde, aber glücklich nach Hause.']],
      ...Array.from({ length: 9 }, (_, i) => [[`Auf Seite ${i + 4} lesen wir weiter, und das Buch wird spannender.`]]),
    ], { title: 'Die Reise' });
    await openStart();
    await h.evaluate(PAGE, PUT_BYTES, [pdf.toString('base64'), 'reise.pdf']);
    const state = await h.until(async () => { const s = await h.evaluate(PAGE, STATE); return s.words > 10 ? s : s.alert ? { error: s.alert } : null; }, 'the PDF did not open', 60);
    assert.equal(state.title, 'Die Reise');
    assert.ok(state.text.includes('Die Fahrt dauert ungefähr drei Stunden'), `lines not joined: ${state.text}`);
    const numbers = await h.evaluate(PAGE, () => [...document.querySelectorAll('.rblock')].map((x) => x.textContent.trim()).filter((x) => /^\d+$/.test(x)));
    assert.deepEqual(numbers, [], 'page numbers were kept as paragraphs');
    assert.match(state.chapter ?? '', /Pages 1–10/);
    await h.shot(PAGE, 'pdf');
    facts.pdfDoc = docIdOf(state.url);
    await openStart();
    await h.evaluate(PAGE, PUT_BYTES, [makePdf([[], [], []], { scan: true }).toString('base64'), 'scan.pdf']);
    // Since READ-24 a scan is read on the manga page (wave12-read.mjs and wave11-manga.mjs check that in
    // full); here it is enough that the reader notices it and asks for its language.
    const alert = await h.until(async () => {
      const heading = await h.evaluate(PAGE, () => document.querySelector('.scan-question h2')?.textContent ?? null);
      return heading ?? ((a) => (a ? { error: a } : null))((await h.evaluate(PAGE, STATE)).alert);
    }, 'a scan was not noticed', 60);
    assert.match(alert, /pages of “.*” are pictures/i);
    h.say('pdf', `“${state.title}”, chapter “${state.chapter}”, “${state.text.slice(0, 80)}…”; a scan: “${alert.slice(0, 60)}…”`);
  }

  // ---------------------------------------------------------------- READ-21: backup, restore, export
  if (h.wants('backup')) {
    h.step = 'backup';
    const before = await h.inExtension(READER_DUMP);
    const ids = Object.keys(before);
    assert.ok(ids.length >= 1, 'no texts to back up');
    const book = facts.bookDoc ?? ids.find((id) => before[id].files > 0) ?? ids[0];
    const marked = facts.marksDoc ?? ids.find((id) => before[id].marks.length) ?? null;
    const info = await h.message({ type: 'backup:now' });
    // Remove the book from the list, as the learner would, and drop the note from the database.
    await openStart();
    const title = before[book].title;
    await h.evaluate(PAGE, CLICK, [`^Remove “${title.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}”$`]);
    await h.evaluate(PAGE, CLICK, ['^Remove it$']);
    await h.until(async () => (!(await h.inExtension(READER_DUMP))[book] ? 1 : null), 'the book was not removed');
    if (marked) {
      await h.inExtension(async (id) => {
        const db = await new Promise((res) => { const r = indexedDB.open('mitaii-reader'); r.onsuccess = () => res(r.result); });
        const tx = db.transaction('reading', 'readwrite');
        const store = tx.objectStore('reading');
        const row = await new Promise((res) => { const r = store.get(id); r.onsuccess = () => res(r.result); });
        store.put({ ...row, marks: [] });
        await new Promise((res) => (tx.oncomplete = res));
        db.close();
        return 1;
      }, marked);
    }
    const changed = await h.inExtension(READER_DUMP);
    assert.notDeepEqual(changed, before);
    const restored = await h.message({ type: 'backup:restore', id: info.id });
    const after = await h.inExtension(READER_DUMP);
    assert.deepEqual(after, before, 'the reader is not as it was when backed up');
    const reopened = await openDoc(book);
    assert.equal(reopened.title, title);
    if (marked) {
      await openDoc(marked);
      await h.until(async () => { const d = await h.evaluate(PAGE, HIGHLIGHTS); return Object.entries(d).some(([n, t]) => n.startsWith('mitaii-mark-') && t.length) ? 1 : null; }, 'the restored highlight is not drawn');
    }
    await h.shot(PAGE, 'restored');
    h.say('backup', `backup ${info.id}; removed “${title}” and a note; restored (${JSON.stringify(restored.restored ?? restored).slice(0, 160)}): ${ids.length} texts with their chapters, ${Object.values(after).reduce((n, d) => n + d.files, 0)} pictures and ${Object.values(after).reduce((n, d) => n + d.marks.length, 0)} marks exactly as before`);

    // The export: the books as files.
    await h.open(`${origin}/options.html#data`);
    await h.evaluate('/options.html', CATCH_DOWNLOADS);
    await h.until(() => h.evaluate('/options.html', () => ([...document.querySelectorAll('[data-slot="button"], button')].some((x) => /Download everything/.test(x.textContent)) ? 1 : null)), 'no Download everything button');
    await h.evaluate('/options.html', CLICK, ['Download everything']);
    const exported = await h.until(() => h.evaluate('/options.html', () => { const d = window.__downloads.find((x) => x.name.endsWith('.zip')); return d?.done ? d : null; }), 'no export download', 60);
    const files = unzipSync(new Uint8Array(Buffer.from(exported.base64, 'base64')));
    const names = Object.keys(files).filter((n) => n.startsWith('reader/'));
    const index = JSON.parse(strFromU8(files['reader/index.json']));
    assert.ok(names.some((n) => n.startsWith(`reader/${book}/chapter-`)), `the book's chapters are not in the export: ${names.slice(0, 10)}`);
    assert.ok(Array.isArray(index.docs ?? index) || typeof index === 'object');
    h.say('export', `${exported.name}: ${names.length} reader files (${names.filter((n) => n.includes(book)).slice(0, 4).join(', ')} …)`);
  }

  console.log(`\nAll checks passed in ${b.version}: ${h.results.join(', ')}`);
  console.log(JSON.stringify(facts));
} catch (error) {
  console.error(`\n✗ ${h.step}: ${error.stack ?? error.message}`);
  process.exitCode = 1;
} finally {
  await b.close();
  h.site.close();
}
