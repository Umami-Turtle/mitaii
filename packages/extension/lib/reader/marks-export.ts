/**
 * W65 (READ-25): a text's highlights, bookmarks and notes taken out of the reader: as Markdown, as a
 * table (CSV), and as sentence cards with the note on the back.
 *
 * The list of marks keeps only the beginning of what was highlighted (`ReaderMark.text`); here the
 * whole passage is read again from the text itself, so nothing is cut.
 */
import type { MineRequest } from '../cards.ts';
import { toCsv } from '../portability/csv.ts';
import { chapterTexts } from './analysis.ts';
import { sortMarks } from './marks.ts';
import type { ReaderDoc, ReaderMark } from './types.ts';
import { sentenceAround } from './words.ts';

/** A mark with its whole passage. */
export interface MarkOut {
  mark: ReaderMark;
  /** What was highlighted, in full; for a bookmark, the sentence it stands at. */
  passage: string;
  /** The whole sentence or sentences around it, on one line, and where the passage is in them. */
  sentence: string;
  inside?: [number, number];
}

const flat = (text: string) => text.replace(/\s+/g, ' ').trim();

/** One mark's passage from its chapter's paragraphs. */
export function passageOf(mark: ReaderMark, paragraphs: readonly string[]): MarkOut {
  const first = paragraphs[mark.block];
  if (first === undefined) return { mark, passage: mark.text, sentence: flat(mark.text) };
  if (mark.kind === 'bookmark') {
    const at = Math.min(mark.start, Math.max(0, first.length - 1));
    const [from, to] = sentenceAround(first, at, at + 1);
    const sentence = flat(first.slice(from, to)) || flat(mark.text);
    return { mark, passage: sentence, sentence };
  }
  if (mark.endBlock !== undefined && mark.endBlock > mark.block) {
    const parts = [first.slice(mark.start), ...paragraphs.slice(mark.block + 1, mark.endBlock), (paragraphs[mark.endBlock] ?? '').slice(0, mark.end)].map(flat).filter(Boolean);
    return { mark, passage: parts.join('\n\n'), sentence: parts.join(' ') };
  }
  const passage = first.slice(mark.start, mark.end);
  const [from, to] = sentenceAround(first, mark.start, mark.end);
  const lead = first.slice(from, mark.start).replace(/\s+/g, ' ').trimStart();
  const sentence = flat(first.slice(from, to));
  const words = flat(passage);
  const whole = !words || words === sentence || sentence.slice(lead.length, lead.length + words.length) !== words;
  return { mark, passage: flat(passage), sentence, ...(!whole && { inside: [lead.length, lead.length + words.length] as [number, number] }) };
}

/** Every mark in reading order, each with its whole passage. Each chapter is read once. */
export async function collectMarks(marks: readonly ReaderMark[], chapterHtml: (chapter: number) => Promise<string | undefined>): Promise<MarkOut[]> {
  const chapters = new Map<number, string[]>();
  const out: MarkOut[] = [];
  for (const mark of sortMarks(marks)) {
    let paragraphs = chapters.get(mark.chapter);
    if (!paragraphs) chapters.set(mark.chapter, (paragraphs = chapterTexts((await chapterHtml(mark.chapter)) ?? '')));
    out.push(passageOf(mark, paragraphs));
  }
  return out;
}

/** What the files say in the learner's own language. */
export interface MarkWords {
  chapter(index: number): string;
  bookmark: string;
  highlight: string;
  colour(mark: ReaderMark): string;
  note: string;
  date(at: number): string;
  untitled: string;
  /** The table's heading row: text, note, kind, colour, chapter, title, author, date. */
  columns: readonly [string, string, string, string, string, string, string, string];
}

/** Characters Markdown would take as formatting are kept as they are written. */
const plain = (text: string) => text.replace(/[\\`*_[\]<>]/g, '\\$&').replace(/^(\s*)([#+-]|\d+\.)(?=\s)/gm, '$1\\$2');
const quoted = (text: string) =>
  plain(text)
    .split('\n')
    .map((l) => (l ? `> ${l}` : '>'))
    .join('\n');

/** The marks as a Markdown page: a heading per chapter, a quote per mark, its note under it. */
export function marksMarkdown(doc: Pick<ReaderDoc, 'title' | 'author' | 'source' | 'chapters'>, marks: readonly MarkOut[], words: MarkWords): string {
  const out = [`# ${plain(doc.title || words.untitled)}`];
  const facts = [doc.author && plain(doc.author), doc.source && `<${doc.source.url}>`].filter(Boolean);
  if (facts.length) out.push(facts.join(' · '));
  let chapter = -1;
  for (const { mark, passage } of marks) {
    if (mark.chapter !== chapter && doc.chapters.length > 1) out.push(`## ${plain(words.chapter(mark.chapter))}`);
    chapter = mark.chapter;
    out.push(quoted(passage));
    if (mark.note?.trim()) out.push(`**${words.note}:** ${plain(mark.note.trim()).replace(/\n/g, '  \n')}`);
    out.push(`*${[mark.kind === 'bookmark' ? words.bookmark : `${words.highlight} (${words.colour(mark)})`, words.date(mark.created)].join(' · ')}*`);
  }
  return `${out.join('\n\n')}\n`;
}

/** The marks as a table, one row each. */
export function marksCsv(doc: Pick<ReaderDoc, 'title' | 'author'>, marks: readonly MarkOut[], words: MarkWords): string {
  return toCsv([
    [...words.columns],
    ...marks.map(({ mark, passage }) => [
      passage,
      mark.note ?? '',
      mark.kind === 'bookmark' ? words.bookmark : words.highlight,
      mark.kind === 'highlight' ? words.colour(mark) : '',
      words.chapter(mark.chapter),
      doc.title,
      doc.author ?? '',
      new Date(mark.created).toISOString().slice(0, 10),
    ]),
  ]);
}

/** Longest text a sentence card is made of: a whole page highlighted is no card. */
const CARD_CHARS = 400;

/** One card to be made: a sentence, what was highlighted in it, and the notes written to it. */
export interface MarkCard {
  sentence: string;
  marks: [number, number][];
  notes: string;
  chapter: number;
  block: number;
}

/**
 * The cards of a text's marks: highlights, and bookmarks someone wrote a note to. Several highlights
 * in one sentence are one card with all their notes.
 */
export function cardsOf(marks: readonly MarkOut[]): MarkCard[] {
  const out = new Map<string, MarkCard>();
  for (const { mark, sentence, inside } of marks) {
    const note = mark.note?.trim() ?? '';
    if (!sentence || sentence.length > CARD_CHARS || (mark.kind === 'bookmark' && !note)) continue;
    const card = out.get(sentence) ?? { sentence, marks: [], notes: '', chapter: mark.chapter, block: mark.block };
    if (inside && !card.marks.some(([s, e]) => s < inside[1] && e > inside[0])) card.marks = [...card.marks, inside].sort((a, b) => a[0] - b[0]);
    if (note) card.notes = card.notes ? `${card.notes}\n\n${note}` : note;
    out.set(sentence, card);
  }
  return [...out.values()];
}

export interface MarkCardsDeps {
  mine(card: MineRequest): Promise<{ outcome: string; card: { id: string }; undo?: unknown }>;
  /** Writes the note on the card. */
  note(id: string, text: string): Promise<unknown>;
}

export interface MarkCards<U = unknown> {
  made: number;
  /** Sentences that were cards already. */
  there: number;
  /** Takes back each card made. */
  undo: U[];
}

/** Sentence cards of the marks: the sentence with the highlighted words marked, the note on the back. */
export async function marksToCards(doc: Pick<ReaderDoc, 'id' | 'title' | 'lang'>, marks: readonly MarkOut[], placeUrl: (chapter: number, block: number) => string, deps: MarkCardsDeps): Promise<MarkCards> {
  const out: MarkCards = { made: 0, there: 0, undo: [] };
  for (const { sentence, marks: spans, notes, chapter, block } of cardsOf(marks)) {
    const result = await deps.mine({
      lang: doc.lang,
      kind: 'sentence',
      headword: sentence,
      scene: { sentence, marks: spans, source: { site: 'reader', id: doc.id, title: doc.title, url: placeUrl(chapter, block), startMs: 0, endMs: 0 } },
    });
    if (result.outcome === 'duplicate') {
      out.there++;
      continue;
    }
    if (notes) await deps.note(result.card.id, notes);
    out.made++;
    if (result.undo) out.undo.push(result.undo);
  }
  return out;
}

/** A file name from the text's title. */
export function marksFileName(title: string, extension: 'md' | 'csv'): string {
  const name = [...title.replace(/[\\/:*?"<>|\p{Cc}]+/gu, ' ').replace(/\s+/g, ' ').trim()].slice(0, 80).join('').replace(/^\.+|[. ]+$/g, '');
  return `${name || 'mitaii'} – mitaii.${extension}`;
}
