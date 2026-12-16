/**
 * The lines of one subtitle band, as the learner should get them (W40):
 *
 * - **reading order:** pieces on the same row (a Chinese subtitle with wide gaps between phrases is
 *   detected as several boxes) are joined left to right, rows top to bottom. The detector's own
 *   grouping orders by height only, so two pieces of one row could come out swapped;
 * - **cleaned:** each row through `normaliseLine` (width, strays, lookalikes, punctuation);
 * - **the subtitle, not its translation:** bilingual subtitles put the translation on its own row.
 *   A row with no character of the language's script (an English line under Chinese, the romaji
 *   under Japanese) or, in a Latin-script language other than English, a row that reads as English
 *   while another does not, goes to `other`. When every row is like that, nothing is the subtitle.
 * - **no scenery:** beside confident lines, a piece read with little confidence or a box far taller
 *   than the others (lettering on a shirt behind the line) is set aside;
 * - **no logos or banners:** subtitles are centred. With the band's width known, a piece standing
 *   well off to the side (a channel's mark in the corner, a "follow us" banner) is set aside when a
 *   centred line is there too, or when it is only a few characters far out.
 */
import type { OcrLine, Rect } from '../types.ts';
import { normaliseLine } from './normalise.ts';
import { countScripts, familyOf, isCjk } from './script.ts';

export interface SplitLines {
  /** The subtitle's own lines, top to bottom. */
  lines: OcrLine[];
  /** Rows set aside: translations, logos. */
  other: OcrLine[];
}

export interface SplitOptions {
  /** The band's width in the boxes' pixels; with it, logos off to the side are recognised. */
  width?: number;
}

const union = (a: Rect, b: Rect): Rect => {
  const x = Math.min(a.x, b.x);
  const y = Math.min(a.y, b.y);
  return { x, y, width: Math.max(a.x + a.width, b.x + b.width) - x, height: Math.max(a.y + a.height, b.y + b.height) - y };
};

const overlapY = (a: Rect, b: Rect): number => Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y);

/** Pieces sharing a row (half the smaller height overlaps), each row left to right; rows top to bottom. */
export function rows(lines: readonly OcrLine[]): OcrLine[][] {
  const out: { box: Rect; parts: OcrLine[] }[] = [];
  for (const l of [...lines].sort((a, b) => a.box.y + a.box.height / 2 - (b.box.y + b.box.height / 2))) {
    // Same row: overlapping by half the smaller height, and centred alike (a box swollen by the
    // scenery behind it must not swallow the next line down).
    const centre = (b: Rect) => b.y + b.height / 2;
    const row = out.find((r) => {
      const h = Math.min(r.parts[r.parts.length - 1]!.box.height, l.box.height);
      return overlapY(r.box, l.box) >= 0.5 * h && Math.abs(centre(r.parts[r.parts.length - 1]!.box) - centre(l.box)) <= 0.5 * h;
    });
    if (row) {
      row.parts.push(l);
      row.box = union(row.box, l.box);
    } else out.push({ box: { ...l.box }, parts: [l] });
  }
  return out.sort((a, b) => a.box.y - b.box.y).map((r) => r.parts.sort((a, b) => a.box.x - b.box.x));
}

/** One row's pieces as one line: CJK pieces touch unless a real gap separates them. */
function joinRow(parts: readonly OcrLine[], cjk: boolean): OcrLine {
  let text = parts[0]!.text;
  let box = parts[0]!.box;
  for (let i = 1; i < parts.length; i++) {
    const p = parts[i]!;
    const gap = p.box.x - (box.x + box.width);
    text += cjk && gap < 0.3 * Math.min(p.box.height, box.height) ? p.text : ` ${p.text}`;
    box = union(box, p.box);
  }
  return { text, score: Math.min(...parts.map((p) => p.score)), box };
}

// Small words that are English and not German. Words both languages write (`in`, `was`, `so`, `an`,
// `her`, `see`) are in neither list.
const EN = new Set(
  ("the and is are were i you he she it we they to of on that this what my your our their not do does did don't doesn't didn't " +
    "it's i'm i've i'd i'll you're we're we'll they're that's there's what's let's can't isn't wasn't won't " +
    "have has had with for but be been just like yes yeah how why when where which who there from at or if can would could " +
    "me us him them very really think know because about a again too all some more most now said say says sat down erm um uh " +
    "two three different each once people great goodbye little last first old new other than then here out up go got get going " +
    "make made take took ask asked want sure well thing things time always never every something nothing anything").split(' '),
);
const DE = new Set(
  ("der die das und ist ich nicht du wir sie es ein eine einen einem einer mit auf zu den dem des war sehr auch aber noch wie mein " +
    "meine dein ja nein schon mal hab habe bin bist sind im ins vom zum zur oder wenn dass weil man hat haben wird also " +
    "jetzt dann doch nur hier da gar kein keine eigentlich genau gerade halt äh ähm").split(' '),
);

/** Whether a Latin-script row reads as English rather than `lang`. */
export function looksEnglish(text: string, lang: string): boolean {
  const words = text.toLowerCase().match(/[\p{L}']+/gu) ?? [];
  if (words.length < 2) return false;
  const en = words.filter((w) => EN.has(w)).length;
  const own = lang.toLowerCase().startsWith('de') ? words.filter((w) => DE.has(w)).length : 0;
  // Short lines need fewer hits: a translation line is often only a few words.
  return en >= (words.length <= 4 ? 1 : 2) && en / words.length >= 0.25 && en > own;
}

/** Whether a cleaned row holds the language's own writing. */
function isOwn(text: string, lang: string): boolean {
  const family = familyOf(lang);
  const n = countScripts(text);
  if (family === 'zh') return n.han > 0;
  if (family === 'ja') return n.han + n.kana > 0;
  if (family === 'ko') return n.hangul > 0;
  if (family === 'latin') return n.latin > 0 && (lang.toLowerCase().startsWith('en') || !looksEnglish(text, lang));
  return true;
}

/** Splits a band's reading into the subtitle's lines and the rest (see the file's comment). */
export function splitLines(read: readonly OcrLine[], lang: string, options: SplitOptions = {}): SplitLines {
  const family = familyOf(lang);
  const cjk = isCjk(family);
  const other: OcrLine[] = [];
  // Rows, each cut where a wide gap separates its pieces (a logo beside the line is not part of it).
  let pieces = read.filter((l) => l.text.trim());
  if (pieces.length > 1) {
    // Beside lines read with confidence, an unsure read or a box far taller than the rest is the
    // scenery (a print on a shirt, a sign), not the subtitle.
    // A piece holding the language's own writing stays when no other piece does: the detector can
    // join the subtitle and a print behind it into one tall box (はいはい… with a shirt's letters).
    const sure = pieces.some((l) => l.score >= 0.9);
    const heights = pieces.map((l) => l.box.height).sort((a, b) => a - b);
    const typical = heights[Math.floor((heights.length - 1) / 2)]!;
    const own = (l: OcrLine) => isOwn(normaliseLine(l.text, lang), lang);
    const scenery = (l: OcrLine) => (sure && l.score < 0.7) || l.box.height > 2.5 * typical;
    pieces = pieces.filter((l) => {
      const aside = scenery(l) && !(own(l) && !pieces.some((o) => o !== l && !scenery(o) && own(o)));
      if (aside) other.push(l);
      return !aside;
    });
  }
  const blocks = rows(pieces).flatMap((row) => clusters(row)).map((parts) => joinRow(parts, cjk));
  let kept = blocks;
  if (options.width && blocks.length) {
    // Subtitles are centred. Something off to the side is a logo, a caption or a banner when a
    // centred line is there too, or when it is only a few characters.
    const width = options.width;
    const off = (l: OcrLine) => Math.abs(l.box.x + l.box.width / 2 - width / 2) / width;
    const centred = blocks.filter((l) => off(l) <= 0.06);
    const tallest = Math.max(0, ...centred.map((l) => l.box.height));
    kept = blocks.filter((l) => {
      const short = [...l.text.replace(/\s/gu, '')].length <= (cjk ? 4 : 3);
      // A character or two stretched over a box far wider than they are, and read without full
      // confidence: a shape in the picture read as writing (Chinese and Japanese characters are about
      // as wide as they are high). Not the box's height alone: the live reader's boxes come from the
      // text mask and are padded (a sure 对 in a 141 × 51 box is a subtitle).
      const stretched = cjk && l.score < 0.95 && l.box.width > 2.5 * [...l.text.replace(/\s/gu, '')].length * l.box.height;
      // Smaller and not quite centred, beside a centred line: a banner, not a second subtitle line
      // (a bilingual subtitle's smaller line is centred too).
      const smallBeside = off(l) > 0.06 && l.box.height < 0.7 * tallest;
      const aside = (centred.length > 0 && (off(l) > 0.15 || smallBeside)) || (short && off(l) > 0.25) || stretched;
      if (aside) other.push(l);
      return !aside;
    });
  }
  const lines: OcrLine[] = [];
  const normalised = kept.map((block) => ({ ...block, text: normaliseLine(block.text, lang) })).filter((l) => l.text);
  const letters = (text: string) => [...text].filter((c) => /\p{L}/u.test(c)).length;
  const long = normalised.some((l) => letters(l.text) >= 4);
  for (const line of normalised) {
    // A lone letter beside a line of text is a sign in the picture, not a subtitle line.
    const lone = !cjk && long && letters(line.text) <= 1;
    (!lone && isOwn(line.text, lang) ? lines : other).push(line);
  }
  // Pieces of one row that stayed apart (a logo set aside between them) still read as one line.
  return { lines: mergeRows(lines, cjk), other };
}

/** A row's pieces split where the gap is wider than `gap` line heights. */
export function clusters(row: readonly OcrLine[], gap = 2.5): OcrLine[][] {
  const out: OcrLine[][] = [];
  for (const p of row) {
    const last = out[out.length - 1];
    const prev = last?.[last.length - 1];
    if (prev && p.box.x - (prev.box.x + prev.box.width) <= gap * Math.max(prev.box.height, p.box.height)) last!.push(p);
    else out.push([p]);
  }
  return out;
}

function mergeRows(lines: readonly OcrLine[], cjk: boolean): OcrLine[] {
  return rows(lines).map((row) => (row.length === 1 ? row[0]! : joinRow(row, cjk)));
}

/** The subtitle's own lines of a band's reading, cleaned and in reading order. */
export function cleanLines(read: readonly OcrLine[], lang: string, options: SplitOptions = {}): OcrLine[] {
  return splitLines(read, lang, options).lines;
}
