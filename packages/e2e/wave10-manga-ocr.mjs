// The manga page reader (wave 10, W49: lib/ocr/manga) in the test build, on the manga page, with the
// real models downloaded from Hugging Face (WXT_E2E_VOICES grants the host up front: a test cannot
// click the browser's prompt).
//
// - status   MANGA-02: before the download the Japanese reader says how much is to download and
//            under which licence; Korean is not offered.
// - prepare  the models download (about 23 MB, pinned and checked by SHA-256) with progress; then ready.
// - read     MANGA-02, MANGA-04: a generated page with three bubbles of vertical Japanese with furigana
//            (manga-ocr/fixtures/demo-ja.png; make-pages.py --demo) is read in the page's worker: each
//            bubble's text in reading order (right to left, top to bottom), the furigana not in the
//            text but as ruby on the right kanji, columns' corners around their glyphs; the page kept
//            drawing while it read (longest frame).
// - cancel   a read aborted after it started rejects with AbortError; the next read still works.
//
//   node wave10-manga-ocr.mjs <chromium|firefox> [--shots dir] [--only status,prepare,read,cancel] [--no-build]
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { setUp, sleep } from './lib/harness.mjs';
import { inPage as run } from './manga-ocr/in-page.mjs';
import { lev, norm } from './manga-ocr/score.mjs';

const FIXTURE = new URL('./manga-ocr/fixtures/', import.meta.url);
const truth = JSON.parse(fs.readFileSync(new URL('demo-ja.json', FIXTURE), 'utf8'));
const png = fs.readFileSync(new URL('demo-ja.png', FIXTURE)).toString('base64');

const h = await setUp('wave10-manga-ocr.mjs', { env: { WXT_E2E_VOICES: '1' } });
const { b } = h;
const PAGE = '/manga.html';
const facts = {};

const inPage = (key, fn, arg, seconds) => run(h, PAGE, key, fn, arg, seconds);

try {
  const origin = await h.extensionOrigin();
  await h.closeWelcome();
  await h.open(`${origin}${PAGE}`);
  await h.until(() => h.evaluate(PAGE, () => typeof globalThis.mitaiiMangaOcr === 'function' || null), 'the manga page did not expose the page reader (test build only)');

  if (h.wants('status')) {
    const out = await inPage('status', async () => ({ ja: await globalThis.mitaiiMangaOcr().status('ja'), ko: (await globalThis.mitaiiMangaOcr().status('ko')) ?? null }));
    assert.ok(!out.error, out.error);
    const { ja, ko } = out.value;
    assert.equal(ko, null, 'Korean is not offered');
    assert.equal(ja.ready, false);
    assert.ok(ja.downloadBytes > 20e6 && ja.downloadBytes < 30e6, `download size ${ja.downloadBytes}`);
    assert.match(ja.licence, /PaddleOCR PP-OCRv6.*PaddlePaddle.*Apache-2\.0/);
    h.say('status', `${(ja.downloadBytes / 1e6).toFixed(1)} MB to download, “${ja.licence}”`);
  }

  if (h.wants('prepare') || h.wants('read') || h.wants('cancel')) {
    const t0 = Date.now();
    const out = await inPage('prepare', async () => {
      const steps = [];
      await globalThis.mitaiiMangaOcr().prepare('ja', (done, total) => steps.push([done, total]));
      return { steps: steps.length, last: steps.at(-1), status: await globalThis.mitaiiMangaOcr().status('ja') };
    }, undefined, 300);
    assert.ok(!out.error, `download failed: ${out.error}`);
    assert.equal(out.value.status.ready, true);
    assert.equal(out.value.status.downloadBytes, 0);
    assert.ok(out.value.steps >= 3, `progress reported ${out.value.steps} times`);
    assert.equal(out.value.last[0], out.value.last[1]);
    facts.downloadSeconds = (Date.now() - t0) / 1000;
    h.say('prepare', `${(out.value.last[1] / 1e6).toFixed(1)} MB in ${facts.downloadSeconds.toFixed(1)} s, ${out.value.steps} progress steps, then ready`);
  }

  if (h.wants('read')) {
    const run = async (base64) => {
      const bytes = Uint8Array.from(atob(base64), (c) => c.charCodeAt(0));
      const blob = new Blob([bytes], { type: 'image/png' });
      // the page must keep drawing while the worker reads: the longest gap between frames
      let longest = 0;
      let last = performance.now();
      let on = true;
      const frame = (now) => {
        longest = Math.max(longest, now - last);
        last = now;
        if (on) requestAnimationFrame(frame);
      };
      requestAnimationFrame(frame);
      const t0 = performance.now();
      const text = await globalThis.mitaiiMangaOcr().readPage(blob, { lang: 'ja' });
      const ms = performance.now() - t0;
      // a second read: the models are loaded now
      const t1 = performance.now();
      await globalThis.mitaiiMangaOcr().readPage(blob, { lang: 'ja' });
      const again = performance.now() - t1;
      on = false;
      return { text, ms: Math.round(ms), again: Math.round(again), longest: Math.round(longest) };
    };
    const out = await inPage('read', run, png, 180);
    assert.ok(!out.error, `reading failed: ${out.error}`);
    const { text, ms, again, longest } = out.value;
    h.note(`read in ${ms} ms (loading the models included), again in ${again} ms; longest frame while reading ${longest} ms`);
    for (const block of text.blocks) h.note(`${block.lines.join(' / ')}  ruby ${JSON.stringify((block.ruby ?? []).map((r) => `${block.lines[r.line].slice(r.start, r.end)}=${r.reading}`))}  confidence ${block.confidence}`);
    assert.equal(text.source, 'ocr');
    assert.match(text.engine, /^ppocr-v6-small\+manga-/);
    assert.equal(text.width, truth.width);
    assert.equal(text.blocks.length, truth.blocks.length, 'one block per bubble');
    let chars = 0;
    let errors = 0;
    for (const [i, want] of truth.blocks.entries()) {
      const got = text.blocks[i];
      assert.equal(got.vertical, true);
      const w = norm(want.lines.join(''));
      const g = norm(got.lines.join(''));
      chars += w.length;
      errors += lev(w, g);
      // no furigana inside the text
      for (const r of want.ruby) assert.ok(!g.includes(r.reading) || w.includes(r.reading), `the furigana ${r.reading} is in the text: ${g}`);
      // each column's box lies inside the bubble's
      for (const q of got.linesCoords) for (const [x, y] of q) assert.ok(x >= want.box[0] - 12 && x <= want.box[2] + 12 && y >= want.box[1] - 12 && y <= want.box[3] + 12, `a column of bubble ${i} lies outside it`);
    }
    const cer = errors / chars;
    facts.cer = cer;
    assert.ok(cer <= 0.05, `character error rate ${(cer * 100).toFixed(1)} %`);
    // the furigana as ruby: on the right kanji, with the right reading
    const rubies = text.blocks.flatMap((block, i) => (block.ruby ?? []).map((r) => `${i}:${block.lines[r.line].slice(r.start, r.end)}=${r.reading}`));
    const wanted = truth.blocks.flatMap((block, i) => block.ruby.map((r) => `${i}:${block.lines[r.line].slice(r.start, r.end)}=${r.reading}`));
    const right = wanted.filter((r) => rubies.includes(r));
    facts.ruby = `${right.length}/${wanted.length}`;
    // small kana in furigana are often read as large ones (きよう for きょう): known, see docs/manga-ocr.md
    const loose = (r) => r.replace(/[ゃゅょっぁぃぅぇぉ]/gu, (c) => String.fromCharCode(c.charCodeAt(0) + 1));
    for (const must of ['0:今日=きょう', '0:本当=ほんとう', '1:明日=あした', '2:猫=ねこ']) assert.ok(rubies.map(loose).includes(loose(must)), `furigana ${must} missing (read: ${rubies.join(' ')})`);
    assert.ok(right.length >= wanted.length - 3, `only ${right.length} of ${wanted.length} furigana right`);
    assert.ok(longest < 200, `the page stalled for ${longest} ms while reading`);
    facts.ms = ms;
    facts.again = again;
    h.say('read', `3 bubbles in order, CER ${(cer * 100).toFixed(1)} %, furigana ${facts.ruby} right, ${again} ms a page once loaded, longest frame ${longest} ms`);

    // the result drawn over the page, for the screenshot
    await h.evaluate(PAGE, ([base64, text]) => {
      const host = document.createElement('div');
      host.style.cssText = 'position:fixed;inset:0;z-index:99999;background:#fff;overflow:auto';
      const img = document.createElement('img');
      img.src = `data:image/png;base64,${base64}`;
      img.style.cssText = 'position:absolute;left:0;top:0;width:900px;height:1200px';
      host.append(img);
      for (const block of text.blocks) {
        block.linesCoords.forEach((q, i) => {
          const d = document.createElement('div');
          d.style.cssText = `position:absolute;left:${q[0][0]}px;top:${q[0][1]}px;width:${q[1][0] - q[0][0]}px;height:${q[2][1] - q[0][1]}px;outline:2px solid #e05a00`;
          d.title = block.lines[i];
          host.append(d);
        });
        const label = document.createElement('div');
        label.lang = 'ja';
        label.textContent = `${block.lines.join('')} ${(block.ruby ?? []).map((r) => `[${block.lines[r.line].slice(r.start, r.end)}:${r.reading}]`).join('')}`;
        label.style.cssText = `position:absolute;left:${Math.max(0, block.box[0] - 40)}px;top:${block.box[3] + 6}px;font:14px sans-serif;background:#ffe8d6;padding:2px 4px`;
        host.append(label);
      }
      document.body.append(host);
      return 1;
    }, [png, text]);
    await sleep(300);
    await h.shot(PAGE, 'read');
    await h.evaluate(PAGE, () => (document.body.lastElementChild.remove(), 1));
  }

  if (h.wants('cancel')) {
    const out = await inPage('cancel', async (base64) => {
      const bytes = Uint8Array.from(atob(base64), (c) => c.charCodeAt(0));
      const blob = new Blob([bytes], { type: 'image/png' });
      const controller = new AbortController();
      const reading = globalThis.mitaiiMangaOcr().readPage(blob, { lang: 'ja', signal: controller.signal });
      setTimeout(() => controller.abort(), 50);
      let name = 'none';
      try {
        await reading;
      } catch (error) {
        name = error.name;
      }
      const next = await globalThis.mitaiiMangaOcr().readPage(blob, { lang: 'ja' });
      return { name, blocks: next.blocks.length };
    }, png, 120);
    assert.ok(!out.error, out.error);
    assert.equal(out.value.name, 'AbortError');
    assert.equal(out.value.blocks, truth.blocks.length);
    h.say('cancel', 'the aborted read rejected with AbortError; the next read found the 3 bubbles');
  }

  console.log(`\nall checked (${h.browserName}): ${h.results.join(', ')}`);
  console.log(JSON.stringify(facts));
} catch (error) {
  console.error(`✗ ${h.step}: ${error.stack ?? error}`);
  await h.shot(PAGE, 'failure').catch(() => {});
  process.exitCode = 1;
} finally {
  await h.b.close();
  await h.site.close?.();
}
