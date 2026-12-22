// The manga page (wave 10, W48), on a fresh test build, with a volume drawn for the test: six pages
// with panels and bubbles holding Japanese in vertical columns (drawn on a canvas with the system's
// Noto Sans CJK), packed as a CBZ, with a hand-made `.mokuro` file (Mokuro 0.2.5's format) giving the
// text of every bubble.
//
// - import    MANGA-01, MANGA-14: the CBZ and the .mokuro chosen together become one volume "テスト 1"
//             with text on every page; page sizes and natural order kept; storage shown.
// - drop      MANGA-01: two loose pictures dropped on the page become a volume of their own.
// - views     MANGA-07: one page, two pages (right page first in a right-to-left volume, the cover
//             alone), the strip; arrow keys follow the reading direction, the wheel and a click on the
//             page's left part turn pages; the place is kept after opening the volume again.
// - hover     MANGA-03, MANGA-06: the text layer sits over the bubbles in vertical-rl columns, its ink
//             transparent; pointing at 天気 shows the word popup; the bubble keys go through the bubbles
//             in reading order (right to left), with the focus on the bubble.
// - mine      MINE-17: E saves a card whose sentence is the bubble's text, whose picture is the panel
//             around the bubble with an orange outline, and whose link opens the page with the bubble shown.
// - correct   MANGA-09: a bubble's text corrected in place; the card from it follows; Undo puts it back.
// - mark      "Mark page as read" counts the page's words as met once; again counts nothing.
// - words     MANGA-10: the volume's word list, with how hard it is, and a card saved from the list.
// - big       MANGA-01: a 300-page volume of about 150 MB: stopping halfway keeps nothing; the whole
//             import's time and the longest frame while it ran (the page must not freeze).
//
//   node wave10-manga.mjs <chromium|firefox> [--shots dir] [--only import,views,...] [--no-build]
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { CLICK, setUp, sleep } from './lib/harness.mjs';

const require = createRequire(new URL('../extension/package.json', import.meta.url));
const { zipSync } = await import(require.resolve('fflate'));

const h = await setUp('wave10-manga.mjs');
const { b, site } = h;
const facts = {};
const PAGE = '/manga.html';

// ------------------------------------------------------------------ the test volume

const W = 1000;
const H = 1500;
const SIZE = 40;
/** Each page's bubbles: columns of Japanese, the first column on the right. */
const SCRIPT = [
  [[['テスト']]],
  [
    [['今日は', 'いい天気'], 640, 120],
    [['公園へ', '行こう'], 200, 160],
    [['猫が', 'いる'], 660, 860],
  ],
  [
    [['本を', '読みます'], 600, 140],
    [['明日も', '学校'], 160, 900],
  ],
  [
    [['水を', '飲みたい'], 620, 200],
    [['友達と', '話した'], 180, 860],
  ],
  [[['雨が', '降って', 'きた'], 520, 300]],
  [[['おやすみ'], 460, 500]],
];

/** Boxes and columns for each bubble, as Mokuro would give them. */
function layout() {
  return SCRIPT.map((bubbles) =>
    bubbles.map(([lines, x = 420, y = 500]) => {
      const longest = Math.max(...lines.map((l) => [...l].length));
      const width = lines.length * SIZE * 1.25;
      const height = longest * SIZE * 1.05;
      const box = [x, y, Math.round(x + width), Math.round(y + height)];
      const col = width / lines.length;
      const coords = lines.map((l, i) => {
        const x2 = box[2] - col * i;
        const x1 = x2 - col;
        const y2 = y + [...l].length * SIZE * 1.05;
        return [[x1, y], [x2, y], [x2, y2], [x1, y2]].map((p) => p.map(Math.round));
      });
      return { box, lines, coords };
    }),
  );
}

function mokuro(pages) {
  return {
    version: '0.2.5',
    title: 'テスト',
    title_uuid: '00000000-0000-4000-8000-000000000001',
    volume: 'テスト 1',
    volume_uuid: '00000000-0000-4000-8000-000000000002',
    pages: pages.map((bubbles, i) => ({
      version: '0.2.5',
      img_width: W,
      img_height: H,
      blocks: bubbles.map((bb) => ({ box: bb.box, vertical: true, font_size: SIZE, lines_coords: bb.coords, lines: bb.lines })),
      img_path: `${String(i + 1).padStart(3, '0')}.png`,
    })),
  };
}

/** The older Mokuro output (0.1.x `overlay_generator.py`): one HTML page with a text box per bubble. */
function mokuroHtml(name, pictures, pageLayouts) {
  const pagesHtml = pageLayouts.map((bubbles, i) => {
    const boxes = bubbles.map((bb) => {
      const [x1, y1, x2, y2] = bb.box;
      return `<div class="textBox" style="left:${x1}; top:${y1}; width:${x2 - x1}; height:${y2 - y1}; font-size:${SIZE}px; z-index:${11 + i}; writing-mode:vertical-rl;">${bb.lines.map((l) => `<p>${l}</p>`).join('')}</div>`;
    });
    return `<div id="page${i}" class="page"><div class="pageContainer" style="width:${W}; height:${H}; background-image:url(&quot;${name}/${pictures[i]}&quot;)">${boxes.join('')}</div></div>`;
  });
  return `<!DOCTYPE html><html><head><meta charset="utf-8"><title>${name} | mokuro</title></head><body><div id="pagesContainer">${pagesHtml.join('')}</div></body></html>`;
}

/** A PDF with one JPEG picture per page (as scanned comics are), written by hand. */
function pdfOf(jpegs, width, height) {
  const objects = [];
  const add = (body) => objects.push(body) && objects.length;
  const catalog = add(null);
  const pagesObj = add(null);
  const kids = [];
  for (const jpeg of jpegs) {
    const image = add(Buffer.concat([Buffer.from(`<< /Type /XObject /Subtype /Image /Width ${width * 2} /Height ${height * 2} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${jpeg.length} >>\nstream\n`), jpeg, Buffer.from('\nendstream')]));
    const draw = `q ${width} 0 0 ${height} 0 0 cm /Im0 Do Q`;
    const content = add(Buffer.from(`<< /Length ${draw.length} >>\nstream\n${draw}\nendstream`));
    kids.push(add(Buffer.from(`<< /Type /Page /Parent ${pagesObj} 0 R /MediaBox [0 0 ${width} ${height}] /Resources << /XObject << /Im0 ${image} 0 R >> >> /Contents ${content} 0 R >>`)));
  }
  objects[catalog - 1] = Buffer.from(`<< /Type /Catalog /Pages ${pagesObj} 0 R >>`);
  objects[pagesObj - 1] = Buffer.from(`<< /Type /Pages /Kids [${kids.map((k) => `${k} 0 R`).join(' ')}] /Count ${kids.length} >>`);
  const parts = [Buffer.from('%PDF-1.4\n')];
  const offsets = [];
  let at = parts[0].length;
  objects.forEach((body, i) => {
    const chunk = Buffer.concat([Buffer.from(`${i + 1} 0 obj\n`), body, Buffer.from('\nendobj\n')]);
    offsets.push(at);
    parts.push(chunk);
    at += chunk.length;
  });
  const xref = `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n${offsets.map((o) => `${String(o).padStart(10, '0')} 00000 n \n`).join('')}trailer\n<< /Size ${objects.length + 1} /Root ${catalog} 0 R >>\nstartxref\n${at}\n%%EOF\n`;
  parts.push(Buffer.from(xref));
  return Buffer.concat(parts);
}

// ------------------------------------------------------------------ page-side helpers

/** Draws the pages on a canvas (panels, some hatching, bubbles with vertical text); returns PNGs as base64. */
const DRAW = async ([pages, w, h, size]) => {
  await document.fonts.load(`${size}px "Noto Sans CJK JP"`, '天気').catch(() => {});
  const out = [];
  for (const [i, bubbles] of pages.entries()) {
    const c = document.createElement('canvas');
    c.width = w;
    c.height = h;
    const g = c.getContext('2d');
    g.fillStyle = '#fff';
    g.fillRect(0, 0, w, h);
    g.strokeStyle = '#111';
    g.lineWidth = 6;
    g.strokeRect(30, 30, w - 60, h / 2 - 45);
    g.strokeRect(30, h / 2 + 15, w - 60, h / 2 - 45);
    g.lineWidth = 2;
    for (let k = 0; k < 30; k++) {
      g.beginPath();
      g.moveTo(60 + k * 28, h / 2 - 80);
      g.lineTo(110 + k * 28, h / 2 - 30);
      g.stroke();
    }
    g.font = `22px sans-serif`;
    g.fillStyle = '#555';
    g.fillText(String(i + 1), w / 2 - 6, h - 6);
    for (const bb of bubbles) {
      const [x1, y1, x2, y2] = bb.box;
      g.beginPath();
      g.ellipse((x1 + x2) / 2, (y1 + y2) / 2, (x2 - x1) / 2 + 40, (y2 - y1) / 2 + 40, 0, 0, Math.PI * 2);
      g.fillStyle = '#fff';
      g.fill();
      g.lineWidth = 4;
      g.strokeStyle = '#111';
      g.stroke();
      g.fillStyle = '#000';
      g.font = `${size}px "Noto Sans CJK JP", "Noto Sans JP", sans-serif`;
      g.textAlign = 'center';
      g.textBaseline = 'top';
      bb.coords.forEach((quad, li) => {
        const cx = (quad[0][0] + quad[1][0]) / 2;
        [...bb.lines[li]].forEach((ch, ci) => g.fillText(ch, cx, y1 + ci * size * 1.05));
      });
    }
    const blob = await new Promise((r) => c.toBlob(r, 'image/png'));
    const bytes = new Uint8Array(await blob.arrayBuffer());
    let s = '';
    for (let k = 0; k < bytes.length; k += 0x8000) s += String.fromCharCode(...bytes.subarray(k, k + 0x8000));
    out.push(btoa(s));
  }
  return out;
};

/** Puts files (fetched from the test site) on the page's first file input, as choosing them would. */
const PUT_FILES = async (list) => {
  const input = document.querySelector('input[type="file"]');
  if (!input) throw new Error('no file input');
  const dt = new DataTransfer();
  for (const [url, name] of list) dt.items.add(new File([await (await fetch(url)).blob()], name));
  window.__putAt = performance.now();
  input.files = dt.files;
  input.dispatchEvent(new Event('input', { bubbles: true }));
  input.dispatchEvent(new Event('change', { bubbles: true }));
  return dt.files.length;
};

/** Drops files (fetched from the test site) on the page, as dragging them in would. */
const DROP_FILES = async (list) => {
  const dt = new DataTransfer();
  for (const [url, name] of list) dt.items.add(new File([await (await fetch(url)).blob()], name, { type: 'image/png' }));
  for (const type of ['dragenter', 'dragover', 'drop']) document.body.dispatchEvent(new DragEvent(type, { dataTransfer: dt, bubbles: true, cancelable: true }));
  return dt.files.length;
};

const LIBRARY = () => ({
  volumes: [...document.querySelectorAll('.volume')].map((v) => ({ title: v.querySelector('.volume-title')?.textContent ?? '', facts: v.querySelector('.volume-text .muted')?.textContent ?? '' })),
  storage: document.querySelector('.storage')?.textContent ?? '',
  outcome: document.querySelector('.import-outcome')?.innerText.replace(/\s+/g, ' ').trim() ?? '',
  progress: document.querySelector('.import-progress')?.innerText.replace(/\s+/g, ' ').trim() ?? '',
});

const READING = () => {
  const stage = document.querySelector('.manga-stage');
  const pages = [...document.querySelectorAll('.mpage')].map((p) => {
    const r = p.getBoundingClientRect();
    const img = p.querySelector('img');
    return { p: Number(p.dataset.p), left: Math.round(r.left), top: Math.round(r.top), width: Math.round(r.width), height: Math.round(r.height), loaded: Boolean(img?.complete && img.naturalWidth), blocks: p.querySelectorAll('.mblock').length, words: p.querySelectorAll('span.w').length };
  });
  return {
    number: document.querySelector('.page-number')?.textContent ?? '',
    view: [...(document.querySelector('.manga-reader')?.classList ?? [])].find((c) => c.startsWith('view-')) ?? null,
    pages,
    stage: stage ? { width: stage.clientWidth, height: stage.clientHeight } : null,
    toast: document.querySelector('.manga-toast')?.innerText.replace(/\s+/g, ' ').trim() ?? null,
    cursor: document.querySelector('.mblock.cursor')?.dataset.rank ?? null,
    focused: document.activeElement?.classList.contains('mblock') ? document.activeElement.dataset.rank : null,
    url: location.href,
  };
};

/** A key press where the learner's keyboard is: on the bubble with the focus, else on the pages. */
const KEY = (key) => {
  const active = document.activeElement;
  const target = active?.classList.contains('mblock') ? active : document.querySelector('.manga-stage') ?? document.body;
  target.dispatchEvent(new KeyboardEvent('keydown', { key, code: key.length === 1 ? `Key${key.toUpperCase()}` : key, bubbles: true, cancelable: true }));
  return 1;
};

/** Points at a word (by text) in a page's text layer; returns its box and the bubble's look. */
const HOVER = (text) => {
  const w = [...document.querySelectorAll('.mblock span.w')].find((x) => x.textContent === text);
  if (!w) throw new Error(`no word ${text} in ${[...document.querySelectorAll('.mblock span.w')].map((x) => x.textContent)}`);
  w.dispatchEvent(new MouseEvent('mouseover', { bubbles: true }));
  const r = w.getBoundingClientRect();
  const block = w.closest('.mblock');
  const line = w.closest('.mline');
  return { key: w.dataset.k ?? null, left: r.left, right: r.right, top: r.top, bottom: r.bottom, lang: block.lang, writingMode: getComputedStyle(line).writingMode, color: getComputedStyle(block).color, rank: block.dataset.rank, isNew: block.dataset.new ?? null };
};
const CLICK_WORD = (text) => {
  const w = [...document.querySelectorAll('.mblock span.w')].find((x) => x.textContent === text);
  if (!w) throw new Error(`no word ${text}`);
  w.dispatchEvent(new MouseEvent('click', { bubbles: true }));
  return 1;
};
const POPUP = () => {
  const p = document.querySelector('[data-mitaii="manga-popup"]')?.shadowRoot?.querySelector('.popup');
  if (!p) return null;
  const r = p.getBoundingClientRect();
  return { open: p.classList.contains('open'), pinned: p.classList.contains('pinned'), text: p.innerText.replace(/\s+/g, ' ').slice(0, 300), left: r.left, right: r.right, top: r.top, bottom: r.bottom };
};

/** Opens a store of the manga database and returns all its records (no pictures). */
const MANGA_RECORDS = async (store) => {
  const db = await new Promise((res, rej) => { const r = indexedDB.open('mitaii-manga'); r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });
  try {
    const rows = await new Promise((res, rej) => { const r = db.transaction(store).objectStore(store).getAll(); r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });
    return rows.map((row) => (row.blob ? { ...row, blob: { size: row.blob.size, type: row.blob.type } } : row));
  } finally {
    db.close();
  }
};

/** The stored picture of a scene: its size, how much of it is the orange outline, and the picture itself. */
const FRAME_OF = async (id) => {
  const db = await new Promise((res, rej) => { const r = indexedDB.open('mitaii'); r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });
  const row = await new Promise((res, rej) => { const r = db.transaction('media').objectStore('media').get(id); r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });
  db.close();
  const blob = row?.frame instanceof Blob ? row.frame : row?.data ? await (await fetch(row.data)).blob() : null;
  if (!blob) return null;
  const bitmap = await createImageBitmap(blob);
  const c = new OffscreenCanvas(bitmap.width, bitmap.height);
  const g = c.getContext('2d');
  g.drawImage(bitmap, 0, 0);
  const { data } = g.getImageData(0, 0, c.width, c.height);
  let orange = 0;
  for (let i = 0; i < data.length; i += 4) if (data[i] > 200 && data[i + 1] > 60 && data[i + 1] < 130 && data[i + 2] < 60) orange++;
  const bytes = new Uint8Array(await blob.arrayBuffer());
  let s = '';
  for (let k = 0; k < bytes.length; k += 0x8000) s += String.fromCharCode(...bytes.subarray(k, k + 0x8000));
  return { width: bitmap.width, height: bitmap.height, orange, type: blob.type, base64: btoa(s) };
};

/** Sets the value of the page's textarea as typing would (React listens to `input`). */
const TYPE = (text) => {
  const area = document.querySelector('.manga-editor textarea');
  if (!area) throw new Error('no editor');
  Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set.call(area, text);
  area.dispatchEvent(new Event('input', { bubbles: true }));
  return area.value;
};

/** Picks a segmented-control item by its text. */
const SEGMENT = (label) => {
  const item = [...document.querySelectorAll('[data-slot="segmented-control-item"]')].find((x) => x.textContent.trim() === label);
  if (!item) throw new Error(`no item ${label}`);
  item.click();
  return label;
};

/** Measures the longest gap between animation frames until `window.__stopFrames` is set. */
const WATCH_FRAMES = () => {
  window.__worstFrame = 0;
  window.__stopFrames = false;
  let last = performance.now();
  const tick = (now) => {
    window.__worstFrame = Math.max(window.__worstFrame, now - last);
    last = now;
    if (!window.__stopFrames) requestAnimationFrame(tick);
  };
  requestAnimationFrame(tick);
  return 1;
};

try {
  const origin = await h.extensionOrigin();
  await h.closeWelcome();
  // The welcome tab closing can detach the frame of the driver's tab (Chromium): drive a fresh tab
  // then (as wave9-read.mjs does).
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

  const dir = fs.mkdtempSync(path.join(site.dir, 'manga-'));
  const url = (name) => `${site.origin}/${path.basename(dir)}/${name}`;
  // On a timeout the error shows the last state seen (view, page count, page number), not just null.
  const reading = async (check, what, seconds = 30) => h.until(async () => {
    const s = await h.evaluate(PAGE, READING);
    return check(s) ?? { error: JSON.stringify({ view: s.view, pages: s.pages.map((p) => p.p), number: s.number, toast: s.toast }) };
  }, what, seconds);

  // ---------------------------------------------------------------- draw and import the volume
  await h.open(`${origin}${PAGE}`);
  await h.until(() => h.evaluate(PAGE, () => document.querySelector('input[type="file"]') && 1), 'the library did not draw');
  const pages = layout();
  const pngs = await h.evaluate(PAGE, DRAW, [pages, W, H, SIZE]);
  assert.equal(pngs.length, 6);
  // Stored entries in a random order: the import must sort them by name.
  const entries = pngs.map((p, i) => [`テスト 1/${String(i + 1).padStart(3, '0')}.png`, [Buffer.from(p, 'base64'), { level: 0 }]]).sort(() => 0.5 - Math.random());
  fs.writeFileSync(path.join(dir, 'test1.cbz'), zipSync(Object.fromEntries(entries)));
  fs.writeFileSync(path.join(dir, 'test1.mokuro'), JSON.stringify(mokuro(pages)));
  fs.writeFileSync(path.join(dir, 'drop-01.png'), Buffer.from(pngs[2], 'base64'));
  fs.writeFileSync(path.join(dir, 'drop-02.png'), Buffer.from(pngs[3], 'base64'));
  fs.writeFileSync(path.join(dir, 'drop.html'), mokuroHtml('drop', ['drop-01.png', 'drop-02.png'], [pages[2], pages[3]]));
  for (const i of [1, 2]) {
    fs.writeFileSync(path.join(dir, `p${i}.png`), Buffer.from(pngs[i], 'base64'));
    execFileSync('ffmpeg', ['-y', '-loglevel', 'error', '-i', path.join(dir, `p${i}.png`), '-q:v', '3', path.join(dir, `p${i}.jpg`)]);
  }
  fs.writeFileSync(path.join(dir, 'comic.pdf'), pdfOf([1, 2].map((i) => fs.readFileSync(path.join(dir, `p${i}.jpg`))), W / 2, H / 2));
  if (h.shots) {
    fs.mkdirSync(h.shots, { recursive: true });
    fs.writeFileSync(path.join(h.shots, `${h.prefix}-${h.browserName}-drawn-page-2.png`), Buffer.from(pngs[1], 'base64'));
  }

  // Always: every later step reads this volume.
  {
    h.step = 'import';
    await h.evaluate(PAGE, PUT_FILES, [[url('test1.cbz'), 'テスト 1.cbz'], [url('test1.mokuro'), 'テスト 1.mokuro']]);
    const lib = await h.until(async () => {
      const l = await h.evaluate(PAGE, LIBRARY);
      return l.volumes.some((v) => v.title === 'テスト 1') ? l : { error: JSON.stringify(l) };
    }, 'the volume did not appear in the library', 60);
    const vol = lib.volumes.find((v) => v.title === 'テスト 1');
    assert.match(vol.facts, /6 pages/);
    assert.match(vol.facts, /text on every page/);
    assert.match(vol.facts, /Japanese/);
    const volumes = await h.evaluate(PAGE, MANGA_RECORDS, 'volumes');
    const v = volumes.find((x) => x.title === 'テスト 1');
    facts.volume = v.id;
    assert.equal(v.direction, 'rtl');
    assert.equal(v.number, 1);
    const stored = (await h.evaluate(PAGE, MANGA_RECORDS, 'pages')).filter((p) => p.volume === v.id).sort((a, b) => a.index - b.index);
    assert.deepEqual(stored.map((p) => p.name.split('/').pop()), ['001.png', '002.png', '003.png', '004.png', '005.png', '006.png']);
    assert.ok(stored.every((p) => p.width === W && p.height === H), 'page sizes');
    const texts = (await h.evaluate(PAGE, MANGA_RECORDS, 'texts')).filter((t) => t.volume === v.id);
    assert.equal(texts.length, 6);
    assert.ok(texts.every((t) => t.text.source === 'mokuro' && t.text.engine === 'mokuro 0.2.5'));
    h.say('import', `CBZ (entries shuffled) + .mokuro → “${vol.title}”: ${vol.facts}; pages in natural order, ${W}×${H}; ${texts.length} pages of Mokuro text; ${lib.storage}`);
    await sleep(500);
    await h.shot(PAGE, 'library');
  }

  // ---------------------------------------------------------------- dropped pictures
  if (h.wants('drop')) {
    h.step = 'drop';
    await h.evaluate(PAGE, DROP_FILES, [[url('drop-01.png'), 'drop-01.png'], [url('drop-02.png'), 'drop-02.png']]);
    const lib = await h.until(async () => {
      const l = await h.evaluate(PAGE, LIBRARY);
      return l.volumes.length >= 2 ? l : null;
    }, 'dropped pictures did not become a volume');
    const dropped = lib.volumes.find((v) => v.title !== 'テスト 1');
    assert.match(dropped.facts, /2 pages/);
    h.say('drop', `two pictures dropped → “${dropped.title}”: ${dropped.facts}`);
  }

  // ---------------------------------------------------------------- the older Mokuro HTML, alone
  if (h.wants('drop') && h.wants('html')) {
    h.step = 'html';
    await h.evaluate(PAGE, PUT_FILES, [[url('drop.html'), 'drop.html']]);
    const lib = await h.until(async () => {
      const l = await h.evaluate(PAGE, LIBRARY);
      const v = l.volumes.find((x) => x.title === 'drop');
      return v && /text on every page/.test(v.facts) ? { l, v } : { error: JSON.stringify(l) };
    }, 'the Mokuro HTML did not add text to “drop”');
    const v = (await h.evaluate(PAGE, MANGA_RECORDS, 'volumes')).find((x) => x.title === 'drop');
    const texts = (await h.evaluate(PAGE, MANGA_RECORDS, 'texts')).filter((t) => t.volume === v.id).sort((a, b) => a.index - b.index);
    assert.deepEqual(texts.map((t) => t.text.blocks[0].lines), [['本を', '読みます'], ['水を', '飲みたい']]);
    assert.ok(texts.every((t) => t.text.engine === 'mokuro 0.1'));
    assert.equal(v.lang, 'ja');
    h.say('html', `drop.html (Mokuro 0.1) alone → text on both pages of “drop” (${lib.v.facts}); first bubbles ${texts.map((t) => t.text.blocks[0].lines.join('')).join(', ')}`);
  }

  // ---------------------------------------------------------------- a PDF
  if (h.wants('pdf')) {
    h.step = 'pdf';
    await h.evaluate(PAGE, PUT_FILES, [[url('comic.pdf'), 'Comic 2.pdf']]);
    const lib = await h.until(async () => {
      const l = await h.evaluate(PAGE, LIBRARY);
      return l.volumes.some((x) => x.title === 'Comic 2') ? l : { error: JSON.stringify(l) };
    }, 'the PDF did not become a volume', 60);
    const v = (await h.evaluate(PAGE, MANGA_RECORDS, 'volumes')).find((x) => x.title === 'Comic 2');
    const stored = (await h.evaluate(PAGE, MANGA_RECORDS, 'pages')).filter((p) => p.volume === v.id).sort((a, b) => a.index - b.index);
    assert.equal(stored.length, 2);
    assert.ok(stored.every((p) => p.width === W && p.height === H && p.blob.type === 'image/jpeg'), JSON.stringify(stored.map((p) => [p.width, p.height, p.blob])));
    await h.evaluate(PAGE, CLICK, ['^Read Comic 2$']);
    await reading((s) => (s.pages[0]?.loaded ? s : null), 'the PDF volume did not open');
    await h.shot(PAGE, 'pdf-page');
    h.say('pdf', `“Comic 2.pdf” (2 pages, a JPEG each) → ${lib.volumes.find((x) => x.title === 'Comic 2').facts}; pages drawn at the scans' size ${stored[0].width}×${stored[0].height}, ${Math.round(stored[0].blob.size / 1024)} KB JPEG`);
    await h.open(`${origin}${PAGE}`);
    await h.until(() => h.evaluate(PAGE, () => document.querySelector('.volume') && 1), 'the library did not draw');
  }

  // ---------------------------------------------------------------- views and turning pages
  if (h.wants('views')) {
    h.step = 'views';
    await h.evaluate(PAGE, CLICK, ['^Read テスト 1$']);
    let r = await reading((s) => (s.pages[0]?.loaded && s.pages[0].blocks ? s : null), 'the first page did not show with its text layer');
    assert.equal(r.number, 'Page 1 of 6');
    assert.equal(r.view, 'view-single');
    // Right to left: the left arrow is the next page.
    await h.evaluate(PAGE, KEY, 'ArrowLeft');
    r = await reading((s) => (s.number === 'Page 2 of 6' && s.pages[0]?.loaded ? s : null), 'ArrowLeft did not go to page 2 in a right-to-left volume');
    await h.evaluate(PAGE, KEY, 'ArrowRight');
    await reading((s) => (s.number === 'Page 1 of 6' && s.pages[0]?.loaded ? s : null), 'ArrowRight did not go back');
    // The wheel turns once the page cannot scroll further.
    await h.evaluate(PAGE, () => { document.querySelector('.manga-stage').dispatchEvent(new WheelEvent('wheel', { deltaY: 120, bubbles: true, cancelable: true })); return 1; });
    await reading((s) => (s.number === 'Page 2 of 6' ? s : null), 'the wheel did not turn the page');
    // A click on the left part of the page: the next page (right to left).
    await h.evaluate(PAGE, () => {
      const r = document.querySelector('.manga-stage').getBoundingClientRect();
      document.querySelector('.mpage img').dispatchEvent(new MouseEvent('click', { bubbles: true, clientX: r.left + r.width * 0.1, clientY: r.top + r.height / 2 }));
      return 1;
    });
    r = await reading((s) => (s.number === 'Page 3 of 6' ? s : null), 'a click on the left part did not turn the page');
    const single = r.pages[0];
    await h.shot(PAGE, 'single');

    // Two pages: the cover alone, then 2–3 with page 2 on the right.
    await h.evaluate(PAGE, CLICK, ['^Page settings$', 'body', '[data-slot="collapsible-trigger"]']);
    await h.until(() => h.evaluate(PAGE, () => document.querySelector('[data-slot="segmented-control-item"]') && 1), 'Page settings did not open');
    await h.evaluate(PAGE, SEGMENT, 'Two');
    r = await reading((s) => (s.view === 'view-spread' && s.pages.length === 2 && s.pages.every((p) => p.loaded) ? s : null), 'two pages were not shown side by side');
    const [right, left] = [r.pages.find((p) => p.p === 1), r.pages.find((p) => p.p === 2)];
    assert.ok(right && left && right.left > left.left, `page 2 should be on the right: ${JSON.stringify(r.pages)}`);
    assert.equal(r.number, 'Pages 2–3 of 6');
    await h.shot(PAGE, 'spread');
    await h.evaluate(PAGE, KEY, 'Home');
    r = await reading((s) => (s.pages.length === 1 && s.pages[0].p === 0 ? s : null), 'the cover was not alone');
    await h.evaluate(PAGE, KEY, 'ArrowLeft');
    await reading((s) => (s.pages.map((p) => p.p).sort().join() === '1,2' ? s : null), 'the spread after the cover was not 2–3');
    h.say('views', `one page ${single.width}×${single.height} in a ${r.stage.width}×${r.stage.height} stage; ← next, → back, wheel and a click on the left turn; two pages: 2 right of 3, the cover alone`);

    // The strip: every page under the other.
    await h.evaluate(PAGE, SEGMENT, 'Strip');
    r = await reading((s) => (s.view === 'view-scroll' && s.pages.length === 6 ? s : null), 'the strip did not show every page');
    assert.ok(r.pages.every((p, i) => i === 0 || p.top > r.pages[i - 1].top), 'strip pages are not one under the other');
    await h.shot(PAGE, 'strip');
    await h.evaluate(PAGE, SEGMENT, 'Fit width');
    await sleep(400);
    const wide = await h.evaluate(PAGE, READING);
    assert.ok(wide.pages[0].width > r.pages[0].width, 'fit width did not widen the pages');
    await h.evaluate(PAGE, SEGMENT, 'Fit height');
    await h.evaluate(PAGE, SEGMENT, 'One');
    await h.evaluate(PAGE, KEY, 'Home');
    await h.evaluate(PAGE, KEY, 'ArrowLeft');
    await h.evaluate(PAGE, KEY, 'ArrowLeft');
    await reading((s) => (s.number === 'Page 3 of 6' && s.view === 'view-single' ? s : null), 'back to one page at page 3');
    await sleep(800);
    // Opened again: the same page.
    await h.open(`${origin}${PAGE}?v=${facts.volume}`);
    r = await reading((s) => (s.pages[0]?.loaded ? s : null), 'the volume did not open again');
    assert.equal(r.number, 'Page 3 of 6');
    h.say('place', `strip of 6 pages one under the other, fit width ${wide.pages[0].width} px wide vs ${r.pages[0]?.width}; opened again at “${r.number}”`);
  }

  // ---------------------------------------------------------------- the text layer, popup and bubble keys
  if (h.wants('hover')) {
    h.step = 'hover';
    await h.open(`${origin}${PAGE}?v=${facts.volume}&p=1`);
    let r = await reading((s) => (s.pages[0]?.p === 1 && s.pages[0].words > 3 ? s : null), 'page 2 was not analysed');
    const box = await h.evaluate(PAGE, HOVER, '天気');
    assert.equal(box.lang, 'ja');
    assert.equal(box.writingMode, 'vertical-rl');
    assert.equal(box.color, 'rgba(0, 0, 0, 0)', 'the text layer covers the lettering');
    const popup = await h.until(async () => {
      const p = await h.evaluate(PAGE, POPUP);
      return p?.open && /weather/i.test(p.text) ? p : null;
    }, 'pointing at 天気 did not show its meaning');
    assert.ok(popup.left >= box.right - 1 || popup.right <= box.left + 1, `popup ${JSON.stringify(popup)} over the column ${JSON.stringify(box)}`);
    await h.shot(PAGE, 'popup');
    // Bubble keys: D goes through the bubbles right to left, top to bottom.
    await h.evaluate(PAGE, KEY, 'Escape');
    const ranks = [];
    for (let i = 0; i < 3; i++) {
      await h.evaluate(PAGE, KEY, 'd');
      const s = await reading((x) => (x.cursor ? x : null), 'the bubble key did not move');
      ranks.push(`${s.cursor}${s.focused === s.cursor ? '(focused)' : ''}`);
    }
    const order = await h.evaluate(PAGE, () => [...document.querySelectorAll('.mpage[data-p="1"] .mblock')].sort((a, b) => a.dataset.rank - b.dataset.rank).map((x) => x.innerText.replace(/\s+/g, '')));
    assert.deepEqual(order, ['今日はいい天気', '公園へ行こう', '猫がいる']);
    assert.deepEqual(ranks, ['1(focused)', '2(focused)', '3(focused)']);
    await h.evaluate(PAGE, KEY, 'd');
    r = await reading((s) => (s.number === 'Page 3 of 6' && s.cursor === '1' ? s : null), 'the bubble key did not go on to the next page');
    await h.shot(PAGE, 'bubble-keys');
    // MANGA-04: a bubble's furigana choose the reading: 生物 under なまもの is "raw food", not せいぶつ.
    await h.evaluate(PAGE, async (id) => {
      const db = await new Promise((res, rej) => { const r = indexedDB.open('mitaii-manga'); r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });
      const tx = db.transaction('texts', 'readwrite');
      const box = [400, 400, 480, 640];
      tx.objectStore('texts').put({ volume: id, index: 5, text: { width: 1000, height: 1500, source: 'ocr', blocks: [{ box, vertical: true, fontSize: 40, linesCoords: [[[400, 400], [480, 400], [480, 640], [400, 640]]], lines: ['生物を食べた'], ruby: [{ line: 0, start: 0, end: 2, reading: 'なまもの' }] }] } });
      await new Promise((res) => { tx.oncomplete = res; });
      db.close();
      return 1;
    }, facts.volume);
    await h.open(`${origin}${PAGE}?v=${facts.volume}&p=5`);
    const ruby = await h.until(() => h.evaluate(PAGE, () => {
      const keys = [...document.querySelectorAll('.mpage[data-p="5"] span.w')].map((w) => w.dataset.k);
      return keys.some((k) => k?.startsWith('生物')) ? keys : null;
    }), 'the bubble with furigana was not analysed');
    assert.ok(ruby.includes('生物|なまもの'), `生物 read as ${ruby}`);
    h.say('hover', `天気 (${box.key}) in a vertical-rl column, lang ${box.lang}, ink transparent; popup “${popup.text.slice(0, 50)}…” beside the column; D: bubbles ${ranks.join(', ')} in order ${order.join(' → ')}, then page 3; 生物 under なまもの read as 生物|なまもの`);
  }

  // ---------------------------------------------------------------- mining a bubble
  if (h.wants('mine')) {
    h.step = 'mine';
    await h.open(`${origin}${PAGE}?v=${facts.volume}&p=1`);
    await reading((s) => (s.pages[0]?.p === 1 && s.pages[0].words > 3 ? s : null), 'page 2 was not analysed');
    await h.evaluate(PAGE, HOVER, '天気');
    await h.until(async () => ((await h.evaluate(PAGE, POPUP))?.open ? 1 : null), 'no popup');
    await h.evaluate(PAGE, CLICK_WORD, '天気');
    await h.until(async () => ((await h.evaluate(PAGE, POPUP))?.pinned ? 1 : null), 'a click did not pin the popup');
    await h.evaluate(PAGE, KEY, 'e');
    const toast = await reading((s) => (s.toast && /saved as a card/.test(s.toast) ? s.toast : null), 'E did not save a card');
    const card = await h.until(async () => (await h.records('cards')).find((c) => c.scenes?.some((s) => s.source?.site === 'manga')), 'no card from the manga page');
    const scene = card.scenes.find((s) => s.source.site === 'manga');
    assert.equal(scene.sentence, '今日はいい天気');
    // 天気, or the expression いい天気 it is part of (marked word by word), as on video.
    const marked = scene.marks.map((m) => scene.sentence.slice(...m)).join('');
    assert.ok(marked.endsWith('天気'), `marked ${marked}`);
    assert.ok(scene.hasFrame, 'no picture');
    assert.ok(scene.source.url.includes(`manga.html?v=${facts.volume}&p=1&b=0`), scene.source.url);
    const frame = await h.inExtension(FRAME_OF, scene.id);
    assert.ok(frame && frame.width >= 250 && frame.orange > 200, `picture ${JSON.stringify({ ...frame, base64: undefined })}`);
    if (h.shots) fs.writeFileSync(path.join(h.shots, `${h.prefix}-${h.browserName}-card-picture.jpg`), Buffer.from(frame.base64, 'base64'));
    facts.card = card.id;
    facts.sceneUrl = scene.source.url;
    await h.evaluate(PAGE, KEY, 'Escape');
    // The card's link opens the page with the bubble shown.
    await h.open(scene.source.url);
    const shown = await h.until(() => h.evaluate(PAGE, () => {
      const t = document.querySelector('.mblock.target');
      return t ? { page: t.closest('.mpage').dataset.p, block: t.dataset.b, focused: document.activeElement === t } : null;
    }), 'the card link did not show the bubble');
    assert.deepEqual(shown, { page: '1', block: '0', focused: true });
    await h.shot(PAGE, 'card-link');
    h.say('mine', `${toast}; card ${card.headword} (${card.itemKey}), sentence “${scene.sentence}”, picture ${frame.width}×${frame.height} ${frame.type} with ${frame.orange} outline pixels; its link shows page 2 bubble 1`);
  }

  // ---------------------------------------------------------------- correcting a bubble
  if (h.wants('correct')) {
    h.step = 'correct';
    await h.open(`${origin}${PAGE}?v=${facts.volume}&p=1`);
    await reading((s) => (s.pages[0]?.p === 1 && s.pages[0].words > 3 ? s : null), 'page 2 was not analysed');
    await h.evaluate(PAGE, () => { document.querySelector('.mpage[data-p="1"] .mblock[data-b="0"]').dispatchEvent(new MouseEvent('click', { bubbles: true })); return 1; });
    await h.evaluate(PAGE, CLICK, ['^Correct a bubble$']);
    const before = await h.until(() => h.evaluate(PAGE, () => document.querySelector('.manga-editor textarea')?.value ?? null), 'the editor did not open');
    assert.equal(before, '今日は\nいい天気');
    await h.evaluate(PAGE, TYPE, '今日は\nいい天気だ');
    await h.shot(PAGE, 'correct');
    await h.evaluate(PAGE, CLICK, ['^Save$', '.manga-editor']);
    const toast = await reading((s) => (s.toast && /corrected/.test(s.toast) ? s.toast : null), 'saving did not say the bubble was corrected');
    const stored = (await h.evaluate(PAGE, MANGA_RECORDS, 'texts')).find((t) => t.volume === facts.volume && t.index === 1);
    assert.deepEqual(stored.text.blocks[0].corrected, ['今日は', 'いい天気だ']);
    assert.deepEqual(stored.text.blocks[0].lines, ['今日は', 'いい天気']);
    const layer = await h.until(() => h.evaluate(PAGE, () => {
      const b = document.querySelector('.mpage[data-p="1"] .mblock[data-b="0"]');
      return b?.classList.contains('corrected') && b.innerText.replace(/\s+/g, '') === '今日はいい天気だ' ? b.innerText.replace(/\s+/g, '') : null;
    }), 'the text layer did not show the correction');
    let fixedSentence = null;
    if (facts.card) {
      fixedSentence = await h.until(async () => {
        const c = (await h.records('cards')).find((x) => x.id === facts.card);
        const s = c?.scenes.find((x) => x.source.site === 'manga');
        return s?.sentence === '今日はいい天気だ' && s.marks.map((m) => s.sentence.slice(...m)).join('').endsWith('天気') ? s.sentence : null;
      }, 'the card from the bubble did not follow the correction');
    }
    // Undo.
    await h.evaluate(PAGE, CLICK, ['^Undo$', '.manga-toast']);
    await h.until(async () => {
      const t = (await h.evaluate(PAGE, MANGA_RECORDS, 'texts')).find((x) => x.volume === facts.volume && x.index === 1);
      return t && !t.text.blocks[0].corrected ? 1 : null;
    }, 'Undo did not put the text back');
    if (facts.card) {
      await h.until(async () => {
        const c = (await h.records('cards')).find((x) => x.id === facts.card);
        return c?.scenes.find((x) => x.source.site === 'manga')?.sentence === '今日はいい天気' ? 1 : null;
      }, 'Undo did not put the card back');
    }
    h.say('correct', `${toast}; stored as corrected, read text kept; layer shows “${layer}”; card sentence → “${fixedSentence ?? 'no card in this run'}”; Undo put both back`);
  }

  // ---------------------------------------------------------------- mark page as read
  if (h.wants('mark')) {
    h.step = 'mark';
    await h.open(`${origin}${PAGE}?v=${facts.volume}&p=2`);
    await reading((s) => (s.pages[0]?.p === 2 && s.pages[0].words > 3 ? s : null), 'page 3 was not analysed');
    const before = (await h.records('events')).filter((e) => e.type === 'exposure').length;
    await h.evaluate(PAGE, CLICK, ['^Mark page as read$']);
    const toast = await reading((s) => (s.toast && /counted as met/.test(s.toast) ? s.toast : null), 'marking the page did not say how many words counted');
    const counted = Number(toast.match(/(\d+) words?/)[1]);
    const added = (await h.records('events')).filter((e) => e.type === 'exposure').length - before;
    assert.equal(added, counted);
    assert.ok(counted >= 3, `only ${counted} words`);
    await h.evaluate(PAGE, CLICK, ['^Mark page as read$']);
    const again = await reading((s) => (s.toast && /already marked/.test(s.toast) ? s.toast : null), 'marking again did not say it was already marked');
    const after = (await h.records('events')).filter((e) => e.type === 'exposure').length;
    assert.equal(after - before, added);
    h.say('mark', `${toast} (${added} exposure events); again: “${again}”`);
  }

  // ---------------------------------------------------------------- word list
  if (h.wants('words')) {
    h.step = 'words';
    await h.open(`${origin}${PAGE}?words=${facts.volume}`);
    const list = await h.until(() => h.evaluate(PAGE, () => {
      const rows = [...document.querySelectorAll('.manga-table tbody tr')];
      if (rows.length < 5) return null;
      return {
        facts: [...document.querySelectorAll('.manga-facts div')].map((d) => `${d.querySelector('dt').textContent}: ${d.querySelector('dd').textContent}`),
        first: rows.slice(0, 6).map((r) => r.querySelector('.headword')?.textContent),
        rows: rows.length,
      };
    }), 'the word list did not draw', 60);
    assert.ok(list.facts.some((f) => /^Different words: \d+/.test(f)), list.facts.join('; '));
    await h.shot(PAGE, 'words');
    const cardsBefore = (await h.records('cards')).length;
    const word = await h.evaluate(PAGE, () => {
      const row = [...document.querySelectorAll('.manga-table tbody tr')].find((r) => r.querySelector('.headword')?.textContent === '本') ?? document.querySelector('.manga-table tbody tr:last-child');
      row.querySelector('[aria-label^="Save "]').click();
      return row.querySelector('.headword').textContent;
    });
    const toast = await h.until(() => h.evaluate(PAGE, () => document.querySelector('.manga-toast')?.innerText.replace(/\s+/g, ' ').trim() ?? null), 'saving from the list said nothing');
    const added = await h.until(async () => {
      const cards = await h.records('cards');
      return cards.length > cardsBefore ? cards.find((c) => c.headword === word || c.scenes.some((s) => s.source.site === 'manga' && c.headword === word)) ?? cards.at(-1) : null;
    }, 'no card from the word list');
    const s = added.scenes.find((x) => x.source.site === 'manga');
    assert.ok(s?.hasFrame, 'the card from the list has no picture');
    h.say('words', `${list.facts.join('; ')}; ${list.rows} rows, first ${list.first.join(' ')}; “${toast}”, card ${added.headword} with the picture of “${s.sentence}”`);
  }

  // ---------------------------------------------------------------- a large volume
  if (h.wants('big')) {
    h.step = 'big';
    const bigDir = path.join(dir, 'big');
    fs.mkdirSync(path.join(bigDir, 'Big 1'), { recursive: true });
    execFileSync('ffmpeg', ['-y', '-loglevel', 'error', '-f', 'lavfi', '-i', 'color=c=white:s=1400x2000:r=10', '-vf', 'noise=alls=45:allf=t+u,drawgrid=w=200:h=250:t=4:c=black', '-frames:v', '300', '-q:v', '7', path.join(bigDir, 'Big 1', 'p%d.jpg')]);
    execFileSync('zip', ['-0', '-q', '-r', path.join(dir, 'big1.cbz'), 'Big 1'], { cwd: bigDir });
    fs.rmSync(bigDir, { recursive: true, force: true });
    const size = fs.statSync(path.join(dir, 'big1.cbz')).size;
    await h.open(`${origin}${PAGE}`);
    await h.until(() => h.evaluate(PAGE, () => document.querySelector('input[type="file"]') && 1), 'the library did not draw');
    const countBefore = (await h.evaluate(PAGE, LIBRARY)).volumes.length;

    // Stopped part way: nothing kept.
    await h.evaluate(PAGE, PUT_FILES, [[url('big1.cbz'), 'Big 1.cbz']]);
    await h.until(async () => (/Page (\d{2,}) of 300/.test((await h.evaluate(PAGE, LIBRARY)).progress) ? 1 : null), 'the import did not start', 120);
    await h.evaluate(PAGE, CLICK, ['^Stop$']);
    await h.until(async () => (/Stopped/.test((await h.evaluate(PAGE, LIBRARY)).outcome) ? 1 : null), 'stopping did not say so', 60);
    const left = (await h.evaluate(PAGE, MANGA_RECORDS, 'pages')).filter((p) => !p.name.startsWith('テスト') && /^Big 1\//.test(p.name)).length;
    assert.equal(left, 0, `${left} pages of the stopped import were kept`);
    assert.equal((await h.evaluate(PAGE, LIBRARY)).volumes.length, countBefore);

    // The whole volume, timed, with the longest frame while it ran.
    await h.evaluate(PAGE, WATCH_FRAMES);
    await h.evaluate(PAGE, PUT_FILES, [[url('big1.cbz'), 'Big 1.cbz']]);
    const done = await h.until(() => h.evaluate(PAGE, () => {
      const v = [...document.querySelectorAll('.volume')].find((x) => x.querySelector('.volume-title')?.textContent === 'Big 1');
      if (!v) return null;
      window.__stopFrames = true;
      return { ms: Math.round(performance.now() - window.__putAt), worstFrame: Math.round(window.__worstFrame), facts: v.querySelector('.volume-text .muted')?.textContent };
    }), 'the large volume was not added', 600);
    assert.match(done.facts, /300 pages/);
    facts.big = { bytes: size, ...done };
    await h.shot(PAGE, 'big-library');
    // It opens quickly at its middle.
    const id = (await h.evaluate(PAGE, MANGA_RECORDS, 'volumes')).find((v) => v.title === 'Big 1').id;
    const t0 = Date.now();
    await h.open(`${origin}${PAGE}?v=${id}&p=150`);
    await reading((s) => (s.pages[0]?.loaded ? s : null), 'page 151 did not show', 60);
    const openMs = Date.now() - t0;
    facts.big.openMs = openMs;
    h.say('big', `${Math.round(size / 1e6)} MB, 300 pages: stopping part way kept nothing; whole import ${(done.ms / 1000).toFixed(1)} s (longest frame ${done.worstFrame} ms); opened at page 151 in ${openMs} ms`);
    // Free the space again.
    await h.open(`${origin}${PAGE}`);
    await h.until(() => h.evaluate(PAGE, () => document.querySelector('.volume') && 1), 'the library did not draw');
    await sleep(800);
    await h.shot(PAGE, 'library-end');
    await h.evaluate(PAGE, CLICK, ['^Remove Big 1$']);
    await h.evaluate(PAGE, CLICK, ['^Remove$', '.confirm']);
    await h.until(async () => ((await h.evaluate(PAGE, LIBRARY)).volumes.some((v) => v.title === 'Big 1') ? null : 1), 'the large volume was not removed');
  }

  console.log(`\nAll checks passed in ${b.version}: ${h.results.join(', ')}`);
  console.log(JSON.stringify(facts));
} catch (error) {
  console.error(`\n✗ ${h.step}: ${error.stack ?? error.message}`);
  process.exitCode = 1;
} finally {
  await b.close();
  site.close();
}
