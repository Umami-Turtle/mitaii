// Scores what the manga page reader read against a page's known text (W49): character error rate
// per block, blocks missed and invented, furigana found, sound effects and side text kept apart.
// Plain functions, used by manga-ocr-bench.mjs in Node and by the benchmark page in the browser.

/** Text compared without what layout changes: NFKC, no spaces. */
export const norm = (s) => s.normalize('NFKC').replace(/〜/gu, '~').replace(/\s+/gu, '');

export function lev(a, b) {
  const A = [...a];
  const B = [...b];
  let prev = Array.from({ length: B.length + 1 }, (_, j) => j);
  for (let i = 1; i <= A.length; i++) {
    const cur = [i];
    for (let j = 1; j <= B.length; j++) cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (A[i - 1] === B[j - 1] ? 0 : 1));
    prev = cur;
  }
  return prev[B.length];
}

const area = (b) => Math.max(0, b[2] - b[0]) * Math.max(0, b[3] - b[1]);
const inter = (a, b) => Math.max(0, Math.min(a[2], b[2]) - Math.max(a[0], b[0])) * Math.max(0, Math.min(a[3], b[3]) - Math.max(a[1], b[1]));
const text = (block) => norm((block.corrected ?? block.lines).join(''));
const dialogue = (b) => !b.kind || b.kind === 'bubble' || b.kind === 'caption';
const SIDE = 0.25;

/** Furigana as `base|reading` strings, base taken from the block's own lines. */
function rubyPairs(block) {
  return (block.ruby ?? []).map((r) => `${block.lines[r.line]?.slice(r.start, r.end)}|${r.reading}`);
}

/**
 * A page with boxes (the synthetic set): blocks matched by overlap. Returns counts that add up over
 * pages: `chars` (true characters of dialogue), `errors` (edit distance, missed blocks counted in
 * full), `blocks`, `missed`, `invented`, `exact`, `rubyTrue`, `rubyFound`, `rubyRight`, `sideTrue`,
 * `sideKept` (read but marked as side text), `sideLeaked` (read as dialogue), `lines` and `linesRight`.
 */
export function scoreBoxes(truth, read) {
  const s = { chars: 0, errors: 0, blocks: 0, missed: 0, invented: 0, exact: 0, rubyTrue: 0, rubyFound: 0, rubyRight: 0, sideTrue: 0, sideKept: 0, sideLeaked: 0, lines: 0, linesRight: 0, worst: [] };
  const used = new Set();
  const scaleX = read.width / truth.width;
  const scaleY = read.height / truth.height;
  const box = (b) => [b.box[0] / scaleX, b.box[1] / scaleY, b.box[2] / scaleX, b.box[3] / scaleY];
  const overlapping = (t) => read.blocks.map((b, i) => ({ b, i, o: inter(t.box, box(b)) / Math.max(1, Math.min(area(t.box), area(box(b)))) })).filter((m) => m.o > 0.3);
  for (const t of truth.blocks.filter(dialogue)) {
    const want = text(t);
    s.blocks++;
    s.chars += [...want].length;
    s.rubyTrue += (t.ruby ?? []).length;
    s.lines += t.lines.length;
    const hits = overlapping(t).filter((m) => !used.has(m.i));
    if (!hits.length) {
      s.missed++;
      s.errors += [...want].length;
      s.worst.push({ want, got: '' });
      continue;
    }
    // one bubble read as two blocks (or more): join them in reading order
    for (const h of hits) used.add(h.i);
    const got = hits.map((h) => text(h.b)).join('');
    const e = lev(got, want);
    s.errors += e;
    if (!e) s.exact++;
    else s.worst.push({ want, got });
    const lines = hits.flatMap((h) => h.b.lines.map(norm));
    if (hits.length === 1 && lines.length === t.lines.length) s.linesRight += t.lines.filter((l, i) => norm(l) === lines[i]).length;
    const wantRuby = new Set(rubyPairs(t));
    for (const h of hits) {
      for (const p of rubyPairs(h.b)) {
        s.rubyFound++;
        if (wantRuby.has(p)) s.rubyRight++;
      }
    }
  }
  for (const t of truth.blocks.filter((b) => !dialogue(b))) {
    s.sideTrue++;
    // W65 (MANGA-12): per kind (sfx, side, hand-written note, drawn sound effect): how many were found
    // at all, how many read right, and the characters wrong in those found
    const hits = overlapping(t);
    const want = text(t);
    const got = hits.map((m) => text(m.b)).join('');
    const errors = hits.length ? Math.min(lev(got, want), [...want].length) : 0;
    for (const [k, v] of Object.entries({ true: 1, found: hits.length ? 1 : 0, right: got && got === want ? 1 : 0, chars: hits.length ? [...want].length : 0, errors })) s[`${t.kind}.${k}`] = (s[`${t.kind}.${k}`] ?? 0) + v;
    for (const m of hits) {
      used.add(m.i);
      if ((m.b.confidence ?? 1) <= SIDE) s.sideKept++;
      else s.sideLeaked++;
    }
  }
  s.invented = read.blocks.filter((b, i) => !used.has(i) && (b.confidence ?? 1) > SIDE).length;
  return s;
}

/**
 * W65 (OCR-08): a picture that is not a comic: how many paragraphs came out as one block with the right
 * text (`whole`), and how many of the neighbouring pairs of paragraphs are read in the right order.
 */
export function scoreOrder(truth, read) {
  const got = read.blocks.map(text);
  let from = 0;
  const at = truth.blocks.map((t) => {
    const want = text(t);
    // the nearest block; the same text twice on a page is taken in turn
    const near = got.map((g, i) => ({ i, e: lev(g, want) / Math.max(1, [...want].length) })).filter((m) => m.e < 0.3);
    const best = near.find((m) => m.i >= from) ?? near[0];
    if (best) from = best.i + 1;
    return best?.i ?? -1;
  });
  const pairs = at.slice(1).map((b, i) => [at[i], b]);
  return { paragraphs: at.length, whole: at.filter((i) => i >= 0).length, pairs: pairs.length, inOrder: pairs.filter(([a, b]) => a >= 0 && b >= 0 && a < b).length };
}

/**
 * Pepper&Carrot's sources do not say which text is speech: a block of fewer than five characters, or
 * of capital Latin letters only (sound effects such as SHH and PLOP, the English labels on potion
 * bottles), is counted as side text rather than dialogue.
 */
export const sideByText = (t) => [...t].length < 5 || /^[\p{Lu}\p{N}\p{P}\p{S}]+$/u.test(t);

/**
 * A page with text only (Pepper&Carrot): each true block of dialogue matched to the unused read
 * block nearest in text (normalised edit distance under 0.6), the rest missed or invented; side text
 * (`sideByText`) matched the same way to what is left, kept apart when its block is marked unsure.
 */
export function scoreText(truth, read) {
  const s = { chars: 0, errors: 0, blocks: 0, missed: 0, invented: 0, exact: 0, rubyTrue: 0, rubyFound: 0, rubyRight: 0, sideTrue: 0, sideKept: 0, sideLeaked: 0, lines: 0, linesRight: 0, worst: [] };
  const all = read.blocks.map((b) => ({ text: text(b), side: (b.confidence ?? 1) <= SIDE }));
  const got = all.filter((b) => !b.side).map((b) => b.text);
  const used = new Set();
  const texts = truth.blocks.map(text).filter((t) => /[\p{L}\p{N}]/u.test(t));
  const wanted = texts.filter((t) => !sideByText(t)).sort((a, b) => b.length - a.length);
  const usedAll = new Set();
  for (const want of texts.filter(sideByText)) {
    s.sideTrue++;
    const i = all.findIndex((b, j) => !usedAll.has(j) && lev(b.text, want) / Math.max(1, [...want].length) < 0.5);
    if (i < 0) continue;
    usedAll.add(i);
    if (all[i].side) s.sideKept++;
    else {
      s.sideLeaked++;
      used.add(got.indexOf(all[i].text));
    }
  }
  for (const want of wanted) {
    s.blocks++;
    s.chars += [...want].length;
    let best = -1;
    let bestE = Infinity;
    for (const [i, g] of got.entries()) {
      if (used.has(i)) continue;
      const e = lev(g, want);
      if (e < bestE) {
        bestE = e;
        best = i;
      }
    }
    if (best < 0 || bestE / Math.max(1, [...want].length) >= 0.6) {
      s.missed++;
      s.errors += [...want].length;
      s.worst.push({ want, got: '' });
      continue;
    }
    used.add(best);
    s.errors += bestE;
    if (!bestE) s.exact++;
    else s.worst.push({ want, got: got[best] });
  }
  s.invented = got.length - used.size;
  return s;
}

export function add(total, s) {
  for (const [k, v] of Object.entries(s)) {
    if (k === 'worst') (total.worst ??= []).push(...v);
    else total[k] = (total[k] ?? 0) + v;
  }
  return total;
}

/** One line of figures for a set of pages. */
export function summary(t, ms, pages) {
  const pct = (a, b) => (b ? `${((100 * a) / b).toFixed(1)} %` : '–');
  return {
    pages,
    cer: pct(t.errors, t.chars),
    exactBlocks: `${t.exact}/${t.blocks}`,
    missed: t.missed,
    invented: t.invented,
    ...(t.lines && { linesRight: `${t.linesRight}/${t.lines}` }),
    ...(t.rubyTrue && { ruby: `found ${t.rubyRight}/${t.rubyTrue} right, ${t.rubyFound - t.rubyRight} wrong` }),
    ...(t.sideTrue && { sideText: `${t.sideKept} kept apart, ${t.sideLeaked} read as dialogue, of ${t.sideTrue}` }),
    ...Object.fromEntries(['sfx', 'side', 'hand', 'drawn'].filter((k) => t[`${k}.true`]).map((k) => [k, `${t[`${k}.found`]}/${t[`${k}.true`]} found, ${t[`${k}.right`]} right, CER of those found ${pct(t[`${k}.errors`], t[`${k}.chars`])}`])),
    secondsPerPage: +(ms / 1000 / Math.max(1, pages)).toFixed(2),
  };
}
