/**
 * Importing Mokuro's output (MANGA-14), so volumes the learner already ran through Mokuro have their text
 * at once. Two formats, read from Mokuro's own source:
 *
 * - `.mokuro` (Mokuro 0.2.x; checked against v0.2.5, `mokuro/mokuro_generator.py` and
 *   `mokuro/manga_page_ocr.py`): JSON `{ version, title, title_uuid, volume, volume_uuid, pages }`, each
 *   page `{ version, img_width, img_height, blocks, img_path }` with `img_path` relative to the volume
 *   folder (forward slashes), each block `{ box: [xmin, ymin, xmax, ymax], vertical, font_size,
 *   lines_coords: [[[x, y] ×4] per line], lines }`. The per-page cache files (`_ocr/<volume>/<page>.json`)
 *   are the same page objects without `img_path`.
 * - the HTML page of Mokuro 0.1.x (checked against v0.1.7, `mokuro/overlay_generator.py`): one
 *   `div.page` per page holding `div.pageContainer` (style `width`, `height` and
 *   `background-image:url("<img path>")`), and in it one `div.textBox` per block (style `left`, `top`,
 *   `width`, `height` without units, `font-size:<n>px`, `writing-mode:vertical-rl` for vertical blocks)
 *   with one `<p>` per line. It has no line outlines: they are made by dividing the box evenly.
 *
 * Mokuro itself is GPL-3.0; nothing of its code is used here, only its file formats.
 */
import type { MangaBlock, MangaPageText, MangaPoint, MangaQuad, MangaRuby } from './types.ts';

export interface MokuroPage {
  /** The picture's path as Mokuro wrote it (relative to the volume folder); empty when unknown. */
  path: string;
  text: MangaPageText;
  /** W65: the page was not read yet when mitaii saved it. */
  unread?: boolean;
}

export interface MokuroVolume {
  /** The series title (Mokuro: the parent folder's name). */
  title?: string;
  /** The volume's name (Mokuro: the volume folder's name). */
  volume?: string;
  /** The Mokuro version that wrote it. */
  version?: string;
  pages: MokuroPage[];
  /** W65 (MANGA-20): what mitaii wrote beside Mokuro's own fields (save.ts), as it was in the file. */
  mitaii?: unknown;
}

export class MokuroError extends Error {
  constructor(readonly reason: 'notMokuro') {
    super(`Mokuro: ${reason}`);
  }
}

const num = (v: unknown, fallback = 0): number => (typeof v === 'number' && Number.isFinite(v) ? v : typeof v === 'string' && v.trim() && Number.isFinite(Number(v)) ? Number(v) : fallback);

function point(v: unknown): MangaPoint | undefined {
  return Array.isArray(v) && v.length >= 2 ? [num(v[0]), num(v[1])] : undefined;
}

/** A line outline from Mokuro's `lines_coords` entry: four points (any extra are dropped). */
function quad(v: unknown): MangaQuad | undefined {
  if (!Array.isArray(v) || v.length < 4) return undefined;
  const pts = v.slice(0, 4).map(point);
  return pts.every(Boolean) ? (pts as MangaQuad) : undefined;
}

/** Line outlines made by dividing a block's box evenly: columns right to left, or rows top to bottom. */
export function evenLines(box: [number, number, number, number], count: number, vertical: boolean): MangaQuad[] {
  const [x1, y1, x2, y2] = box;
  const out: MangaQuad[] = [];
  for (let i = 0; i < count; i++) {
    if (vertical) {
      const w = (x2 - x1) / count;
      const right = x2 - i * w;
      const left = right - w;
      out.push([[left, y1], [right, y1], [right, y2], [left, y2]]);
    } else {
      const h = (y2 - y1) / count;
      const top = y1 + i * h;
      out.push([[x1, top], [x2, top], [x2, top + h], [x1, top + h]]);
    }
  }
  return out;
}

function block(v: unknown): MangaBlock | undefined {
  if (!v || typeof v !== 'object') return undefined;
  const b = v as Record<string, unknown>;
  const box = Array.isArray(b.box) && b.box.length >= 4 ? (b.box.slice(0, 4).map((x) => num(x)) as [number, number, number, number]) : undefined;
  const lines = Array.isArray(b.lines) ? b.lines.map((l) => (typeof l === 'string' ? l : String(l ?? ''))) : [];
  if (!box || !lines.some((l) => l.trim())) return undefined;
  const vertical = b.vertical === true || b.vertical === 1 || b.vertical === 'true';
  let coords = Array.isArray(b.lines_coords) ? b.lines_coords.map(quad) : [];
  if (coords.length !== lines.length || coords.some((c) => !c)) coords = evenLines(box, lines.length, vertical);
  return { box, vertical, fontSize: num(b.font_size), linesCoords: coords as MangaQuad[], lines, ...ownFields(b, lines) };
}

/** W65 (MANGA-20): a block's fields that Mokuro does not have: furigana, a correction, doubt, side text. */
function ownFields(b: Record<string, unknown>, lines: readonly string[]): Pick<MangaBlock, 'ruby' | 'corrected' | 'confidence' | 'side'> {
  const texts = (v: unknown) => Array.isArray(v) && v.length > 0 && v.every((x) => typeof x === 'string');
  const ruby = Array.isArray(b.ruby)
    ? (b.ruby as Partial<MangaRuby>[]).filter((r): r is MangaRuby => typeof r?.reading === 'string' && Number.isInteger(r.line) && lines[r.line!] !== undefined && Number.isInteger(r.start) && Number.isInteger(r.end) && r.start! >= 0 && r.end! > r.start! && r.end! <= lines[r.line!]!.length)
    : [];
  return {
    ...(ruby.length > 0 && { ruby: ruby.map(({ line, start, end, reading }) => ({ line, start, end, reading })) }),
    ...(texts(b.corrected) && { corrected: b.corrected as string[] }),
    ...(typeof b.confidence === 'number' && b.confidence >= 0 && b.confidence <= 1 && { confidence: b.confidence }),
    ...(b.side === true && { side: true }),
  };
}

/** One page object of a `.mokuro` file or an `_ocr` cache file. */
export function mokuroPage(v: unknown, engine?: string): MokuroPage | undefined {
  if (!v || typeof v !== 'object') return undefined;
  const p = v as Record<string, unknown>;
  if (!Array.isArray(p.blocks)) return undefined;
  const blocks = p.blocks.map(block).filter((b): b is MangaBlock => Boolean(b));
  const version = typeof p.version === 'string' ? p.version : undefined;
  return {
    path: typeof p.img_path === 'string' ? p.img_path : '',
    ...(p.unread === true && { unread: true }),
    text: {
      width: num(p.img_width),
      height: num(p.img_height),
      blocks,
      source: p.source === 'ocr' ? 'ocr' : 'mokuro',
      engine: (typeof p.engine === 'string' && p.engine.slice(0, 80)) || engine || (version ? `mokuro ${version}` : 'mokuro'),
      ...(typeof p.at === 'number' && { at: p.at }),
      ...(p.sideText === true && { sideText: true }),
    },
  };
}

/** Reads a `.mokuro` file. */
export function parseMokuro(text: string): MokuroVolume {
  let json: unknown;
  try {
    json = JSON.parse(text.replace(/^﻿/, ''));
  } catch {
    throw new MokuroError('notMokuro');
  }
  if (!json || typeof json !== 'object') throw new MokuroError('notMokuro');
  const o = json as Record<string, unknown>;
  // A single page cache file (`_ocr/<volume>/<page>.json`) has blocks but no pages.
  if (!Array.isArray(o.pages)) {
    const page = mokuroPage(o);
    if (!page) throw new MokuroError('notMokuro');
    return { pages: [page], version: typeof o.version === 'string' ? o.version : undefined };
  }
  const version = typeof o.version === 'string' ? o.version : undefined;
  const engine = version ? `mokuro ${version}` : 'mokuro';
  return {
    title: typeof o.title === 'string' ? o.title : undefined,
    volume: typeof o.volume === 'string' ? o.volume : undefined,
    version,
    ...(o.mitaii !== undefined && { mitaii: o.mitaii }),
    pages: o.pages.map((p) => mokuroPage(p, engine)).filter((p): p is MokuroPage => Boolean(p)),
  };
}

/** A number from an inline style value ("123", "123px", "12.5px"). */
const styleNumber = (style: Record<string, string>, name: string): number => num(String(style[name] ?? '').replace(/px$/i, '').trim());

function styleOf(el: Element): Record<string, string> {
  const out: Record<string, string> = {};
  for (const part of (el.getAttribute('style') ?? '').split(';')) {
    const i = part.indexOf(':');
    if (i > 0) out[part.slice(0, i).trim().toLowerCase()] = part.slice(i + 1).trim();
  }
  return out;
}

/** The picture path in `background-image:url("…")`, decoded (Mokuro quotes it with `urllib.parse.quote`). */
function backgroundPath(value: string | undefined): string {
  const m = /url\(\s*(?:&quot;|["'])?(.*?)(?:&quot;|["'])?\s*\)/i.exec(value ?? '');
  if (!m) return '';
  try {
    return decodeURIComponent(m[1]!);
  } catch {
    return m[1]!;
  }
}

/** Reads the HTML page Mokuro 0.1.x wrote; undefined when it is not one (no `pageContainer`). */
export function parseMokuroHtml(html: string, parser: DOMParser = new DOMParser()): MokuroVolume | undefined {
  const doc = parser.parseFromString(html, 'text/html');
  const containers = [...doc.querySelectorAll('div.pageContainer')];
  if (!containers.length) return undefined;
  const pages: MokuroPage[] = [];
  for (const container of containers) {
    const style = styleOf(container);
    const blocks: MangaBlock[] = [];
    for (const boxEl of container.querySelectorAll('div.textBox')) {
      const s = styleOf(boxEl);
      const left = styleNumber(s, 'left');
      const top = styleNumber(s, 'top');
      const box: [number, number, number, number] = [left, top, left + styleNumber(s, 'width'), top + styleNumber(s, 'height')];
      const lines = [...boxEl.querySelectorAll('p')].map((p) => (p.textContent ?? '').trim()).filter(Boolean);
      if (!lines.length) continue;
      const vertical = /vertical/i.test(s['writing-mode'] ?? '');
      blocks.push({ box, vertical, fontSize: styleNumber(s, 'font-size'), linesCoords: evenLines(box, lines.length, vertical), lines });
    }
    pages.push({ path: backgroundPath(style['background-image']), text: { width: styleNumber(style, 'width'), height: styleNumber(style, 'height'), blocks, source: 'mokuro', engine: 'mokuro 0.1' } });
  }
  const title = (doc.querySelector('title')?.textContent ?? '').replace(/\s*\|\s*mokuro\s*$/i, '').trim();
  return { title: title || undefined, volume: title || undefined, version: '0.1', pages };
}

const norm = (path: string) => path.replace(/\\/g, '/').replace(/^(\.\/)+/, '').toLowerCase();
const stem = (path: string) => (norm(path).split('/').pop() ?? '').replace(/\.[^.]+$/, '');

/**
 * Which page picture each Mokuro page belongs to: by path inside the volume (the end of the picture's
 * path), then by file name, then by file name without its extension (pictures converted to another
 * kind), and by position when the counts agree and nothing else matched. Returns page index → text.
 */
export function matchMokuroPages(pictures: readonly string[], pages: readonly MokuroPage[]): Map<number, MangaPageText> {
  const out = new Map<number, MangaPageText>();
  const taken = new Set<number>();
  const paths = pictures.map(norm);
  const tries: ((picture: string, page: string) => boolean)[] = [
    (pic, page) => pic === page || pic.endsWith(`/${page}`),
    (pic, page) => pic.split('/').pop() === page.split('/').pop(),
    (pic, page) => stem(pic) === stem(page) && stem(page) !== '',
  ];
  const unmatched: MokuroPage[] = [];
  for (const page of pages) {
    const p = norm(page.path);
    let found = -1;
    if (p) {
      for (const test of tries) {
        found = paths.findIndex((pic, i) => !taken.has(i) && test(pic, p));
        if (found >= 0) break;
      }
    }
    if (found >= 0) {
      taken.add(found);
      out.set(found, page.text);
    } else unmatched.push(page);
  }
  if (unmatched.length && !out.size && pages.length === pictures.length) pages.forEach((page, i) => out.set(i, page.text));
  return out;
}
