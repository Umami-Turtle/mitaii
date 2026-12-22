/**
 * W65 (DICT-06): dictionaries in two other openly described formats, read as if they were Yomitan's, so
 * the importer, its progress, Stop and the search index work for them unchanged.
 *
 * - StarDict (`.ifo`, `.idx`, `.dict` or `.dict.dz`, `.syn`), after "Format for StarDict dictionary
 *   files" (doc/StarDictFileFormat in StarDict's sources): versions 2.4.2 and 3.0.0, every text type;
 *   sounds, pictures and resources are left out.
 * - DSL (`.dsl`, `.dsl.dz`), ABBYY Lingvo's text format, after the "DSL compiler" chapters of Lingvo's
 *   help: headwords with optional and unsorted parts, cards with tags, comments and `~`.
 *
 * MDict (`.mdx`) is not here: its makers never described it, what is known comes from taking files apart.
 *
 * A definition becomes plain lines, as with Yomitan's structured content.
 */
import { t } from '../i18n/index.ts'; // (only the settings page loads this file)
import { normalizeLanguage } from '../language-guess.ts';
import type { Archive } from './importer.ts';

export interface NamedFile {
  name: string;
  read(): Uint8Array | Promise<Uint8Array>;
}

/** Entries per made-up bank: small enough that none holds the page up. */
const BANK = 1000;
/** Lines of one definition kept: a word's popup is no place for an encyclopedia article. */
const MAX_LINES = 60;
/** With more alternative spellings than this, they only point to their word instead of repeating it. */
const MAX_COPIED = 300_000;

/** The dictionary these files are, or undefined when they are neither format (`.ifo` first). */
export async function otherArchive(files: readonly NamedFile[]): Promise<Archive | undefined> {
  const ifo = files.find((f) => /\.ifo$/i.test(f.name));
  if (ifo) return stardict(ifo, files);
  const dsls = files.filter((f) => /\.dsl(\.dz)?$/i.test(f.name));
  // (a dictionary often comes with a second file that only explains its abbreviations)
  const dsl = dsls.find((f) => !/_abrv\.dsl(\.dz)?$/i.test(f.name)) ?? dsls[0];
  if (dsl) return dslArchive(dslText(await unpacked(dsl)), baseName(dsl.name));
  // parts of a StarDict dictionary without the file that describes it
  if (files.some((f) => /\.(idx|dict|syn)(\.(gz|dz))?$/i.test(f.name))) throw new Error(t('readMore.dictFormat.parts'));
  if (files.some((f) => /\.(mdx|mdd)$/i.test(f.name))) throw new Error(t('readMore.dictFormat.mdict'));
  return undefined;
}

const baseName = (path: string) => (path.split('/').pop() ?? path).replace(/\.dz$/i, '').replace(/\.[^.]+$/, '');

/** A file's bytes; `.gz` and `.dz` (dictzip, which is gzip with a table of places) unpacked. */
async function unpacked(file: NamedFile): Promise<Uint8Array> {
  const bytes = await file.read();
  if (!(bytes[0] === 0x1f && bytes[1] === 0x8b)) return bytes;
  try {
    const stream = new Blob([bytes as Uint8Array<ArrayBuffer>]).stream().pipeThrough(new DecompressionStream('gzip'));
    return new Uint8Array(await new Response(stream).arrayBuffer());
  } catch {
    throw damaged(file.name);
  }
}

const damaged = (name: string) => new Error(t('dict.import.badBank', { name }));

/** A row in Yomitan's order: term, reading, tags, rules, score, meanings, sequence, term tags. */
type Row = [string, string, '', '', 0, unknown[], number, ''];
const row = (term: string, reading: string, meanings: unknown[], sequence: number): Row => {
  // 食べる【たべる】, as Japanese dictionaries in these formats often write their headwords
  const m = /^([^【】]+)【([\p{Script=Hiragana}\p{Script=Katakana}ー・]+)】$/u.exec(term);
  return [m ? m[1]!.trim() : term, reading || (m?.[2] ?? ''), '', '', 0, meanings, sequence, ''];
};

const encoder = new TextEncoder();

/** An archive with Yomitan's files, each made when it is read. */
function madeArchive(index: Record<string, string>, count: number, bytes: number, rows: (from: number, to: number) => Row[]): Archive {
  const banks = Math.ceil(count / BANK);
  return {
    list: () => [{ name: 'index.json', size: 1, isSubtitle: false }, ...Array.from({ length: banks }, (_, i) => ({ name: `term_bank_${i + 1}.json`, size: Math.max(1, Math.round(bytes / banks)), isSubtitle: false }))],
    read: (name) => {
      if (name === 'index.json') return encoder.encode(JSON.stringify({ ...index, format: 3 }));
      const n = Number(/_(\d+)\.json$/.exec(name)?.[1]) - 1;
      return encoder.encode(JSON.stringify(rows(n * BANK, Math.min(count, (n + 1) * BANK))));
    },
  };
}

// ------------------------------------------------------------------ StarDict

async function stardict(ifo: NamedFile, files: readonly NamedFile[]): Promise<Archive> {
  const text = new TextDecoder().decode(await ifo.read()).replace(/^\uFEFF/, '');
  if (!text.startsWith("StarDict's dict ifo file")) throw damaged(ifo.name);
  const facts = Object.fromEntries(text.split(/\r?\n/).flatMap((l) => (l.includes('=') ? [[l.slice(0, l.indexOf('=')).trim(), l.slice(l.indexOf('=') + 1).trim()]] : [])));
  const stem = ifo.name.replace(/\.ifo$/i, '');
  const part = (endings: RegExp) => files.find((f) => f.name.startsWith(`${stem}.`) && endings.test(f.name.slice(stem.length)));
  const idxFile = part(/^\.idx(\.gz)?$/i);
  const dictFile = part(/^\.dict(\.dz)?$/i);
  if (!idxFile || !dictFile) throw new Error(t('readMore.dictFormat.parts'));
  const synFile = part(/^\.syn(\.dz|\.gz)?$/i);
  const idx = await unpacked(idxFile);
  const dict = await unpacked(dictFile);

  const wide = facts.idxoffsetbits === '64';
  const words: string[] = [];
  const starts: number[] = [];
  const sizes: number[] = [];
  const decoder = new TextDecoder();
  const view = new DataView(idx.buffer, idx.byteOffset, idx.byteLength);
  for (let at = 0; at < idx.length; ) {
    const end = idx.indexOf(0, at);
    const after = end + 1 + (wide ? 12 : 8);
    if (end < 0 || after > idx.length) throw damaged(idxFile.name);
    const start = wide ? Number(view.getBigUint64(end + 1)) : view.getUint32(end + 1);
    const size = view.getUint32(end + (wide ? 9 : 5));
    if (start + size > dict.length) throw damaged(dictFile.name);
    words.push(decoder.decode(idx.subarray(at, end)));
    starts.push(start);
    sizes.push(size);
    at = after;
  }
  const others: string[] = [];
  const of: number[] = [];
  if (synFile) {
    const syn = await unpacked(synFile);
    const v = new DataView(syn.buffer, syn.byteOffset, syn.byteLength);
    for (let at = 0; at < syn.length; ) {
      const end = syn.indexOf(0, at);
      if (end < 0 || end + 5 > syn.length) break;
      const n = v.getUint32(end + 1);
      const word = decoder.decode(syn.subarray(at, end));
      if (n < words.length && word && word !== words[n]) {
        others.push(word);
        of.push(n);
      }
      at = end + 5;
    }
  }
  const types = facts.sametypesequence ?? '';
  const meaning = (n: number) => stardictText(dict.subarray(starts[n]!, starts[n]! + sizes[n]!), types);
  return madeArchive(
    {
      title: facts.bookname || baseName(ifo.name),
      revision: facts.date || facts.version || String(words.length),
      ...(facts.author && { author: facts.author }),
      ...(facts.website && { url: facts.website }),
      ...(facts.description && { description: linesOf(facts.description).join('\n') }),
    },
    words.length + others.length,
    dict.length,
    (from, to) => {
      const out: Row[] = [];
      for (let i = from; i < to; i++) {
        const other = i >= words.length;
        const n = other ? of[i - words.length]! : i;
        const word = (other ? others[i - words.length]! : words[n]!).trim();
        if (!word) continue;
        if (other && others.length > MAX_COPIED) {
          out.push(row(word, '', [[words[n], []]], n));
          continue;
        }
        const { lines, reading } = meaning(n);
        out.push(row(word, reading, lines, n));
      }
      return out;
    },
  );
}

/** One entry's data as lines: a run of fields, each with a type, the types given once for all when they are the same. */
export function stardictText(data: Uint8Array, sameTypes: string): { lines: string[]; reading: string } {
  const lines: string[] = [];
  let reading = '';
  const view = new DataView(data.buffer, data.byteOffset, data.byteLength);
  const decoder = new TextDecoder();
  const add = (type: string, bytes: Uint8Array) => {
    if (type !== type.toLowerCase() || type === 'r') return; // sounds, pictures, resources
    const text = decoder.decode(bytes);
    if (type === 'y') reading ||= /^[\p{Script=Hiragana}\p{Script=Katakana}ー・\s]+$/u.test(text) ? text.trim() : '';
    else if (type === 't') lines.unshift(...linesOf(text).map((l) => (/^[[/]/.test(l) ? l : `[${l}]`)));
    else lines.push(...(type === 'm' || type === 'l' ? plainLines(text) : linesOf(text)));
  };
  let at = 0;
  for (let i = 0; sameTypes ? i < sameTypes.length : at < data.length; i++) {
    const type = sameTypes ? sameTypes[i]! : String.fromCharCode(data[at++]!);
    const last = Boolean(sameTypes) && i === sameTypes.length - 1;
    let end: number;
    if (type === type.toLowerCase()) {
      end = last ? data.length : data.indexOf(0, at);
      if (end < 0) end = data.length;
      add(type, data.subarray(at, end));
      at = end + 1;
    } else {
      if (!last && at + 4 > data.length) break;
      end = last ? data.length : at + 4 + view.getUint32(at);
      at = end;
    }
  }
  return { lines: lines.slice(0, MAX_LINES), reading };
}

const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', ndash: '–', mdash: '—', hellip: '…', middot: '·', laquo: '«', raquo: '»', shy: '' };
const unescaped = (text: string) =>
  text.replace(/&(#x[\da-f]+|#\d+|\w+);/gi, (whole, name: string) => {
    if (name[0] !== '#') return ENTITIES[name.toLowerCase()] ?? whole;
    const code = /^#x/i.test(name) ? Number.parseInt(name.slice(2), 16) : Number(name.slice(1));
    return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : '';
  });

const plainLines = (text: string) =>
  text
    .split(/\r?\n/)
    .map((l) => l.replace(/\s+/g, ' ').trim())
    .filter(Boolean);

/** Marked-up text (HTML, XDXF, Pango, KingSoft's) as lines. By patterns: a parser for each of 200,000 entries takes minutes. */
export function linesOf(text: string): string[] {
  return plainLines(
    unescaped(
      text
        .replace(/<(script|style|rref|k|rp|rt)\b[^>]*>[\s\S]*?<\/\1\s*>/gi, '')
        .replace(/<\/?(br|p|div|li|ul|ol|tr|table|h[1-6]|def|ex|blockquote|dd|dt|dl|hr)\b[^>]*>/gi, '\n')
        .replace(/<\/(td|th)\s*>/gi, ' ')
        .replace(/<\/?[a-z!][^>]*>/gi, ''),
    ),
  );
}

// ------------------------------------------------------------------ DSL

/** The text of a DSL file: UTF-16 as Lingvo writes it, or UTF-8. */
export function dslText(bytes: Uint8Array): string {
  const utf16 = (bytes[0] === 0xff && bytes[1] === 0xfe) || (bytes[0] === 0x23 && bytes[1] === 0) ? 'utf-16le' : (bytes[0] === 0xfe && bytes[1] === 0xff) || (bytes[0] === 0 && bytes[1] === 0x23) ? 'utf-16be' : undefined;
  return new TextDecoder(utf16 ?? 'utf-8').decode(bytes).replace(/^\uFEFF/, '');
}

/** The headwords a headword line stands for: unsorted parts left out, an optional part with and without. */
export function dslHeadwords(line: string): string[] {
  const held: string[] = [];
  const hold = (text: string) => text.replace(/\\(.)/g, (_, c: string) => `\uE000${held.push(c) - 1}\uE001`);
  const back = (text: string) => text.replace(/\uE000(\d+)\uE001/g, (_, n: string) => held[Number(n)]!);
  const plain = hold(line).replace(/\{\{[\s\S]*?\}\}/g, '').replace(/\{[^{}]*\}/g, '');
  const both = plain.includes('(') ? [plain.replace(/\([^()]*\)/g, ''), plain.replace(/[()]/g, '')] : [plain];
  return [...new Set(both.map((w) => back(w).replace(/\s+/g, ' ').trim()).filter(Boolean))];
}

/** A card's body as lines. `~` is the headword; pictures and sounds are left out. */
export function dslLines(body: readonly string[], headword: string): string[] {
  const held: string[] = [];
  const text = body
    .join('\n')
    .replace(/\\(.)/g, (_, c: string) => `\uE000${held.push(c) - 1}\uE001`)
    .replace(/\[s\][\s\S]*?\[\/s\]/g, '')
    .replace(/<<|>>/g, '')
    .replace(/\[\/?[a-z'*!][^\]\n]*\]/gi, '')
    .replace(/[~^]+/g, (m) => (m.includes('~') ? headword : m))
    .replace(/\uE000(\d+)\uE001/g, (_, n: string) => held[Number(n)]!);
  return plainLines(text).slice(0, MAX_LINES);
}

function dslArchive(source: string, name: string): Archive {
  const header: Record<string, string> = {};
  const cards: { words: string[]; body: string[] }[] = [];
  let card: { words: string[]; body: string[] } | undefined;
  for (const line of source.replace(/\{\{[\s\S]*?\}\}/g, '').split(/\r?\n/)) {
    if (!cards.length && !card && line.startsWith('#')) {
      const m = /^#(\w+)\s+"?(.*?)"?\s*$/.exec(line);
      if (m) header[m[1]!.toUpperCase()] = m[2]!;
      continue;
    }
    if (/^\s/.test(line)) {
      if (line.trim()) card?.body.push(line);
      continue;
    }
    if (!line) continue;
    // several headword lines in a row share the card after them
    if (!card || card.body.length) cards.push((card = { words: [], body: [] }));
    card.words.push(...dslHeadwords(line));
  }
  const heads = cards.flatMap((c, n) => c.words.map((word) => [word, n] as const));
  // "GermanNewSpelling", "SpanishModernSort"
  const said = (header.INDEX_LANGUAGE ?? '').replace(/(New|Modern|Traditional|Old|Simplified)\w*$/i, '');
  const lang = normalizeLanguage(said);
  return madeArchive({ title: header.NAME || name, revision: String(cards.length), ...(lang && /^[a-z]{2,3}$/.test(lang) && { sourceLanguage: lang }) }, heads.length, source.length, (from, to) =>
    heads.slice(from, to).map(([word, n]) => row(word, '', dslLines(cards[n]!.body, word), n)),
  );
}
