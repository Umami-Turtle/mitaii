/**
 * MINE-21 (W51): which part of a mitaii card goes into which field of an Anki note type, with defaults
 * guessed from the field names and the language, and the note's fields built from a card.
 */
import type { Card, Scene } from '../cards.ts';
import { markedRuns } from '../cards.ts';
import { shownPart } from '../mining/trim.ts';
import { articleFor } from '../lang-details/article.ts'; // W62

/** What a field can hold. `answer` is the word, its reading, meaning, picture, sound and source together (for "Basic"). */
export const FIELD_SOURCES = ['none', 'sentence', 'word', 'reading', 'meaning', 'picture', 'sound', 'source', 'translation', 'notes', 'answer'] as const;
export type FieldSource = (typeof FIELD_SOURCES)[number];

export type FieldMapping = Record<string, FieldSource>;

/** Field-name patterns, first match wins (English, German, Japanese and Chinese names, and common Anki decks). */
const GUESSES: [RegExp, FieldSource][] = [
  [/furigana|reading|kana\b|pinyin|zhuyin|bopomofo|lesung|aussprache|読み|拼音/i, 'reading'],
  [/sentence.*(translation|meaning|english|eng)|translation|übersetzung|翻訳|翻译/i, 'translation'],
  [/sentence|satz|beispiel|example|context|例文|文|句/i, 'sentence'],
  [/picture|image|screenshot|bild|photo|画像|图/i, 'picture'],
  [/audio|sound|voice|ton\b|音声|音频|录音/i, 'sound'],
  [/source|url|link|quelle|出典|来源/i, 'source'],
  [/meaning|definition|gloss|bedeutung|english|eng|意味|意思|释义/i, 'meaning'],
  [/note|notiz|anmerkung|メモ|备注/i, 'notes'],
  [/word|expression|vocab|term|front|wort|単語|語彙|词|字/i, 'word'],
  [/back/i, 'answer'],
];

/**
 * A mapping for a note type's fields: by name where it says what it holds, else the first field gets the
 * sentence with the word marked and the second everything else (the "Basic" note type).
 */
export function defaultMapping(fieldNames: string[], lang: string): FieldMapping {
  const out: FieldMapping = {};
  const used = new Set<FieldSource>();
  for (const name of fieldNames) {
    const guess = GUESSES.find(([pattern]) => pattern.test(name))?.[1];
    // A reading field only for languages whose words have one apart from their spelling.
    const source = guess === 'reading' && !/^(ja|zh|yue|ko)/.test(lang) ? 'none' : guess;
    if (source && !used.has(source)) {
      out[name] = source;
      used.add(source);
    } else out[name] = 'none';
  }
  if (!used.size && fieldNames.length) {
    out[fieldNames[0]!] = 'sentence';
    if (fieldNames[1]) out[fieldNames[1]] = 'answer';
  }
  // "Front"/"Back": the front asks with the sentence when nothing else holds it.
  if (!used.has('sentence') && used.has('word') && used.has('answer')) {
    const front = fieldNames.find((n) => out[n] === 'word');
    if (front) out[front] = 'sentence';
  }
  return out;
}

const escapeHtml = (text: string) => text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

/** German, Spanish and French nouns go to Anki with their article ("der Hund", "la casa"), as learners learn them. */
export function wordWithArticle(card: Pick<Card, 'lang' | 'headword' | 'entry' | 'pos'>): string {
  const article = articleFor(card.lang, card.entry?.gender, card.headword); // W62
  return article ? `${article}${article.endsWith('’') ? '' : ' '}${card.headword}` : card.headword; // W75: un’amica
}

/** The reading as Anki's Japanese support writes it (`漢字[かんじ]`), or the plain reading for other languages. */
export function readingField(card: Pick<Card, 'lang' | 'headword' | 'reading'>): string {
  if (!card.reading || card.reading === card.headword) return '';
  return card.lang.startsWith('ja') ? `${card.headword}[${card.reading}]` : card.reading;
}

/** The sentence with the word in bold, trimmed to its clause (MINE-20) when the card has one. */
export function sentenceHtml(scene: Pick<Scene, 'sentence' | 'marks' | 'clause'>): string {
  const part = shownPart(scene);
  return markedRuns(part.text, part.marks).map((run) => (run.marked ? `<b>${escapeHtml(run.text)}</b>` : escapeHtml(run.text))).join('');
}

/** Names of the media files sent with a note. */
export interface NoteMedia {
  picture?: string;
  sound?: string;
}

/** The value of each field of the note for a card's scene. */
export function noteFields(card: Card, scene: Scene, mapping: FieldMapping, media: NoteMedia): Record<string, string> {
  const picture = media.picture ? `<img src="${escapeHtml(media.picture)}">` : '';
  const sound = media.sound ? `[sound:${media.sound}]` : '';
  const source = scene.source.url ? `<a href="${escapeHtml(scene.source.url)}">${escapeHtml(scene.source.title || scene.source.url)}</a>` : escapeHtml(scene.source.title ?? '');
  const meaning = escapeHtml(card.gloss ?? '');
  const word = escapeHtml(card.kind === 'word' ? wordWithArticle(card) : '');
  const values: Record<FieldSource, string> = {
    none: '',
    sentence: sentenceHtml(scene),
    word,
    reading: escapeHtml(readingField(card)),
    meaning,
    picture,
    sound,
    source,
    translation: escapeHtml(scene.translation ?? ''),
    notes: escapeHtml(card.notes ?? ''),
    answer: [card.kind === 'word' ? [word, card.reading && card.reading !== card.headword ? `(${escapeHtml(card.reading)})` : ''].filter(Boolean).join(' ') : '', meaning, scene.translation ? `<i>${escapeHtml(scene.translation)}</i>` : '', picture, sound, source].filter(Boolean).join('<br>'),
  };
  return Object.fromEntries(Object.entries(mapping).map(([field, from]) => [field, values[from] ?? '']));
}

/** The field Anki checks for duplicates (the note type's first): it must not be empty. */
export function firstFieldFilled(fields: Record<string, string>, fieldNames: string[]): boolean {
  const first = fieldNames[0];
  return Boolean(first && fields[first]?.replace(/<[^>]*>/g, '').trim());
}
