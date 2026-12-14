/**
 * From an Anki collection to mitaii: which field holds what (guessed from field names, shown to
 * the learner to correct), and the cards, review history and knowledge that result.
 *
 * - One mitaii card per note: a note with several cards (recognition and production) brings the
 *   scheduling of its most advanced card.
 * - The review log is replayed through mitaii's scheduler (FSRS), so each answer is kept in the
 *   same form as answers given in mitaii; the due date stays the one Anki set, so nothing comes
 *   due early or late because of the move.
 * - A card Anki would show again after 21 days or more counts as known (mitaii's own threshold,
 *   MATURE_DAYS); any other studied card as learning.
 */
import type { CardMemory, Rating } from '@mitaii/engine';
import { cardId, MATURE_DAYS, type Card, type ReviewLogEntry, type Scene } from '../cards.ts';
import type { AnkiCard, AnkiCollection, AnkiNote, AnkiNotetype, AnkiReview } from './apkg-read.ts';
import { fieldMedia, fieldText, findMarks, furiganaReading, plainText } from './anki-text.ts';

export const ROLES = ['word', 'reading', 'meaning', 'sentence', 'translation', 'image', 'audio'] as const;
export type Role = (typeof ROLES)[number];

export const ROLE_LABELS: Record<Role, string> = {
  word: 'Word',
  reading: 'Reading',
  meaning: 'Meaning',
  sentence: 'Example sentence',
  translation: 'Sentence translation',
  image: 'Picture',
  audio: 'Sound',
};

/** Field index for each role; a role without a field is absent. */
export type FieldMap = Partial<Record<Role, number>>;

export interface NotetypeMapping {
  /** Word cards, sentence cards (cloze and sentence decks), or left out. */
  kind: 'word' | 'sentence' | 'skip';
  fields: FieldMap;
}

const norm = (name: string) => name.toLowerCase().replace(/[^a-z0-9À-￿]/g, '');

/** Field names that say what a field holds, best first. Matched whole, then as part of the name. */
const NAMES: Record<Role, string[]> = {
  word: ['word', 'expression', 'vocab', 'vocabulary', 'vocabkanji', 'target', 'targetword', 'term', 'front', 'kanji', 'hanzi', 'simplified', 'traditional', 'wort', 'lemma', 'headword', 'spelling', 'key', 'japanese', 'chinese', 'german', 'deutsch'],
  reading: ['reading', 'vocabfurigana', 'furigana', 'kana', 'vocabkana', 'hiragana', 'pinyin', 'zhuyin', 'pronunciation', 'ipa', 'aussprache'],
  meaning: ['meaning', 'vocabmeaning', 'vocabdef', 'definition', 'glossary', 'gloss', 'english', 'translation', 'back', 'bedeutung', 'def'],
  sentence: ['sentence', 'example', 'examplesentence', 'sentkanji', 'sentencejapanese', 'context', 'satz', 'beispiel', 'text'],
  translation: ['sentencetranslation', 'sentencemeaning', 'sentenceenglish', 'senteng', 'sentmeaning', 'exampletranslation', 'sentencedef'],
  image: ['picture', 'image', 'screenshot', 'pic', 'photo', 'img', 'bild'],
  audio: ['audio', 'wordaudio', 'vocabaudio', 'sound', 'sentaudio', 'sentenceaudio', 'pronunciationaudio'],
};

/** Which field holds what, from the field names and, failing that, from what the fields contain. */
export function guessMapping(notetype: AnkiNotetype, notes: AnkiNote[] = []): NotetypeMapping {
  const names = notetype.fields.map(norm);
  const taken = new Set<number>();
  const fields: FieldMap = {};
  const claim = (role: Role, index: number) => {
    fields[role] = index;
    taken.add(index);
  };
  // Translation before sentence and meaning, so "Sentence translation" is not taken as either.
  const order: Role[] = ['translation', 'reading', 'audio', 'image', 'sentence', 'word', 'meaning'];
  for (const exact of [true, false]) {
    for (const role of order) {
      if (fields[role] !== undefined) continue;
      for (const candidate of NAMES[role]) {
        const index = names.findIndex((n, i) => !taken.has(i) && (exact ? n === candidate : n.includes(candidate)));
        if (index >= 0) {
          claim(role, index);
          break;
        }
      }
    }
  }
  const sample = notes.filter((n) => n.notetypeId === notetype.id).slice(0, 20);
  const cloze = /cloze/i.test(notetype.name) || sample.some((n) => n.fields.some((f) => /\{\{c\d+::/.test(f)));
  if (cloze) {
    const text = names.indexOf('text');
    return { kind: 'sentence', fields: { sentence: text >= 0 ? text : 0, ...(fields.translation !== undefined && { translation: fields.translation }), ...(fields.image !== undefined && { image: fields.image }), ...(fields.audio !== undefined && { audio: fields.audio }) } };
  }
  // Media fields found by content when their names said nothing.
  for (const role of ['image', 'audio'] as const) {
    if (fields[role] !== undefined) continue;
    const index = notetype.fields.findIndex((_, i) => !taken.has(i) && sample.some((n) => {
      const media = fieldMedia(n.fields[i] ?? '');
      return role === 'image' ? media.images.length > 0 : media.sounds.length > 0;
    }));
    if (index >= 0) claim(role, index);
  }
  // A note type with no telling names: first field the word, next free field the meaning.
  if (fields.word === undefined) {
    const first = notetype.fields.findIndex((_, i) => !taken.has(i));
    if (first >= 0) claim('word', first);
  }
  if (fields.meaning === undefined) {
    const next = notetype.fields.findIndex((_, i) => !taken.has(i));
    if (next >= 0) claim('meaning', next);
  }
  const kind = fields.word === undefined && fields.sentence !== undefined ? 'sentence' : 'word';
  return { kind, fields };
}

export interface NoteValues {
  word: string;
  reading?: string;
  meaning?: string;
  sentence?: string;
  marks: [number, number][];
  translation?: string;
  images: string[];
  sounds: string[];
}

/** A note's values under a mapping, as plain text. */
export function noteValues(note: AnkiNote, mapping: NotetypeMapping): NoteValues {
  const raw = (role: Role) => {
    const i = mapping.fields[role];
    return i === undefined ? '' : (note.fields[i] ?? '');
  };
  const word = plainText(raw('word'));
  const sentence = fieldText(raw('sentence'));
  const media = { images: [] as string[], sounds: [] as string[] };
  // Media can sit in any field; the mapped fields come first.
  const order = [mapping.fields.image, mapping.fields.audio, ...note.fields.map((_, i) => i)].filter((i): i is number => i !== undefined);
  for (const i of new Set(order)) {
    const found = fieldMedia(note.fields[i] ?? '');
    media.images.push(...found.images);
    media.sounds.push(...found.sounds);
  }
  const optional = (text: string) => text || undefined;
  return {
    word: mapping.kind === 'sentence' ? sentence.text : word,
    reading: optional(plainText(raw('reading'))) ?? furiganaReading(raw('word')),
    meaning: optional(plainText(raw('meaning'))),
    sentence: optional(sentence.text),
    marks: sentence.text ? (sentence.marks.length ? sentence.marks : findMarks(sentence.text, word)) : [],
    translation: optional(plainText(raw('translation'))),
    images: [...new Set(media.images)],
    sounds: [...new Set(media.sounds)],
  };
}

// ------------------------------------------------------------------- scheduling

const DAY = 86_400_000;

/** The answer a review log line records, or undefined for lines that were not answers. */
export function ratingOf(review: Pick<AnkiReview, 'ease' | 'type'>, schedulerVersion: number): Rating | undefined {
  if (review.ease < 1 || review.ease > 4 || review.type === 4 || review.type === 5) return undefined;
  // The old scheduler had three buttons while learning: again, good, easy.
  if (schedulerVersion === 1 && (review.type === 0 || review.type === 2)) return (['again', 'good', 'easy'] as const)[review.ease - 1];
  return (['again', 'hard', 'good', 'easy'] as const)[review.ease - 1];
}

/** When Anki would show the card next, in epoch milliseconds. */
export function ankiDue(card: AnkiCard, created: number, now: number): number {
  const due = card.odid && card.odue ? card.odue : card.due;
  if (card.type === 0) return now;
  // Learning steps are timestamps in seconds; everything else counts days from the collection's start.
  if (due > 1_000_000_000) return due * 1000;
  return (created + due * 86_400) * 1000;
}

/** FSRS difficulty (1 to 10) from Anki's ease: 250 % is middling, 130 % hardest. */
export function difficultyFromEase(factor: number): number {
  if (!factor) return 5;
  return Math.min(10, Math.max(1, 11 - (factor / 1000 - 1.3) * 5));
}

/** Replays answers through mitaii's scheduler. */
export interface Replayer {
  review(card: CardMemory | undefined, rating: Rating, now: number): CardMemory;
}

export interface ScheduledCard {
  status: Card['status'];
  due: number;
  memory?: CardMemory;
  introduced?: number;
  log: Omit<ReviewLogEntry, 'cardId' | 'lang'>[];
  /** Interval in days Anki last gave, for telling known from learning. */
  intervalDays: number;
}

export function scheduleFrom(card: AnkiCard, reviews: AnkiReview[], collection: Pick<AnkiCollection, 'created' | 'schedulerVersion'>, replay: Replayer, now: number): ScheduledCard {
  const log: ScheduledCard['log'] = [];
  let memory: CardMemory | undefined;
  let introduced: number | undefined;
  let status: Card['status'] = 'new';
  let due = now;
  for (const r of reviews) {
    const rating = ratingOf(r, collection.schedulerVersion);
    if (!rating) continue;
    const after = replay.review(memory, rating, r.id);
    log.push({ at: r.id, rating, before: { status, due, ...(memory && { memory }), ...(introduced !== undefined && { introduced }) }, after });
    introduced ??= r.id;
    memory = after;
    status = 'review';
    due = after.due;
  }
  const studied = card.type !== 0;
  const intervalDays = card.ivl > 0 ? card.ivl : 0;
  if (studied) {
    const ankiDueAt = ankiDue(card, collection.created, now);
    if (!memory) {
      // Scheduling without history (a deck shared without its review log).
      const stability = Math.max(intervalDays, 0.1);
      memory = { stability, difficulty: difficultyFromEase(card.factor), stabilityFast: stability, lastReview: ankiDueAt - Math.max(intervalDays, 0) * DAY, due: ankiDueAt, reps: card.reps, lapses: card.lapses };
    }
    memory = { ...memory, due: ankiDueAt, reps: Math.max(card.reps, memory.reps), lapses: Math.max(card.lapses, memory.lapses) };
    introduced ??= memory.lastReview;
    due = ankiDueAt;
    status = 'review';
  } else {
    memory = undefined;
    status = 'new';
    due = now;
  }
  if (card.queue === -1) status = 'suspended';
  return { status, due, memory, introduced: memory ? introduced : undefined, log: memory ? log : [], intervalDays };
}

// ------------------------------------------------------------------- the plan

export interface PlannedMedia {
  sceneId: string;
  image?: string;
  sound?: string;
}

export interface PlannedCard {
  card: Card;
  log: ReviewLogEntry[];
  media?: PlannedMedia;
  /** Knowledge to record for the word: known (mature), learning, or nothing for unstudied cards. */
  knowledge?: 'known' | 'learning';
  noteId: number;
}

export interface ImportPlan {
  cards: PlannedCard[];
  /** Notes left out, with why. */
  skipped: { noteId: number; reason: 'empty' | 'noKey' | 'notetypeSkipped' | 'deckSkipped' | 'duplicate' }[];
}

export interface PlanOptions {
  lang: string;
  mappings: Map<number, NotetypeMapping>;
  /** Item keys for words, by `${word}\t${reading}` (see words.ts). */
  keys: Map<string, string>;
  replay: Replayer;
  now: number;
  /** Only notes whose cards are in these decks; all decks when absent. */
  decks?: Set<number>;
}

const DECK_SOURCE = (deck: string) => ({ site: 'web' as const, id: `anki:${deck}`, title: deck ? `Anki: ${deck}` : 'Anki', url: '', startMs: 0, endMs: 0 });

/** The most advanced card of a note: the one whose schedule the mitaii card keeps. */
function leadCard(cards: AnkiCard[]): AnkiCard {
  return [...cards].sort((a, b) => Number(b.type !== 0) - Number(a.type !== 0) || b.ivl - a.ivl || b.reps - a.reps || a.ord - b.ord)[0]!;
}

export function planImport(collection: AnkiCollection, options: PlanOptions): ImportPlan {
  const cardsByNote = new Map<number, AnkiCard[]>();
  for (const c of collection.cards) cardsByNote.set(c.noteId, [...(cardsByNote.get(c.noteId) ?? []), c]);
  const reviewsByCard = new Map<number, AnkiReview[]>();
  for (const r of collection.revlog) reviewsByCard.set(r.cardId, [...(reviewsByCard.get(r.cardId) ?? []), r]);

  const plan: ImportPlan = { cards: [], skipped: [] };
  const seen = new Map<string, PlannedCard>();
  for (const note of collection.notes) {
    const mapping = options.mappings.get(note.notetypeId);
    const noteCards = cardsByNote.get(note.id) ?? [];
    if (!inDecks(noteCards, options.decks)) {
      plan.skipped.push({ noteId: note.id, reason: 'deckSkipped' });
      continue;
    }
    if (!mapping || mapping.kind === 'skip') {
      plan.skipped.push({ noteId: note.id, reason: 'notetypeSkipped' });
      continue;
    }
    const values = noteValues(note, mapping);
    if (!values.word) {
      plan.skipped.push({ noteId: note.id, reason: 'empty' });
      continue;
    }
    const itemKey = mapping.kind === 'word' ? options.keys.get(`${values.word}\t${values.reading ?? ''}`) : undefined;
    if (mapping.kind === 'word' && !itemKey) {
      plan.skipped.push({ noteId: note.id, reason: 'noKey' });
      continue;
    }
    const id = cardId({ lang: options.lang, kind: mapping.kind, itemKey, headword: values.word });
    if (seen.has(id)) {
      plan.skipped.push({ noteId: note.id, reason: 'duplicate' });
      continue;
    }
    const lead = noteCards.length ? leadCard(noteCards) : undefined;
    const schedule = lead
      ? scheduleFrom(lead, reviewsByCard.get(lead.id) ?? [], collection, options.replay, options.now)
      : { status: 'new' as const, due: options.now, log: [], intervalDays: 0 };
    const deck = lead ? (collection.decks.get(lead.odid || lead.deckId) ?? '') : '';
    const created = note.id > 1e11 ? note.id : options.now;
    const sceneId = `${id}#anki${note.id.toString(36)}`;
    const image = values.images[0];
    const sound = values.sounds[0];
    const sentence = values.sentence ?? (image || sound ? values.word : undefined);
    const scene: Scene | undefined = sentence
      ? {
          id: sceneId,
          sentence,
          marks: values.sentence ? values.marks : [[0, sentence.length]],
          ...(values.translation && { translation: values.translation }),
          source: DECK_SOURCE(deck),
          hasFrame: Boolean(image),
          ...(sound && { hasAudio: true }),
          at: created,
        }
      : undefined;
    const card: Card = {
      id,
      lang: options.lang,
      kind: mapping.kind,
      ...(itemKey && { itemKey }),
      headword: values.word,
      ...(values.reading && { reading: values.reading }),
      ...(values.meaning && { gloss: values.meaning, entry: { senses: values.meaning.split(/\s*[;\n]\s*/).filter(Boolean) } }),
      scenes: scene ? [scene] : [],
      created,
      status: schedule.status,
      due: schedule.due,
      ...(schedule.memory && { memory: schedule.memory }),
      ...(schedule.introduced !== undefined && { introduced: schedule.introduced }),
    };
    const planned: PlannedCard = {
      card,
      log: schedule.log.map((entry) => ({ cardId: id, lang: options.lang, ...entry })),
      ...(scene && (image || sound) && { media: { sceneId, ...(image && { image }), ...(sound && { sound }) } }),
      ...(lead && lead.type !== 0 && itemKey && { knowledge: schedule.intervalDays >= MATURE_DAYS ? 'known' : 'learning' }),
      noteId: note.id,
    };
    seen.set(id, planned);
    plan.cards.push(planned);
  }
  return plan;
}

/** Whether a note has a card in one of the chosen decks (counting a filtered deck's card in its home deck). */
function inDecks(cards: AnkiCard[], decks: Set<number> | undefined): boolean {
  return !decks || cards.some((c) => decks.has(c.odid || c.deckId));
}

/** Notes per deck (by each note's cards' home decks), for choosing what to import. */
export function deckCounts(collection: AnkiCollection): { id: number; name: string; notes: number }[] {
  const notes = new Map<number, Set<number>>();
  for (const c of collection.cards) {
    const deck = c.odid || c.deckId;
    notes.set(deck, (notes.get(deck) ?? new Set()).add(c.noteId));
  }
  return [...notes.entries()]
    .map(([id, set]) => ({ id, name: collection.decks.get(id) ?? `Deck ${id}`, notes: set.size }))
    .sort((a, b) => a.name.localeCompare(b.name));
}

/** Words to look up before planning: one per note of the word note types. */
export function wordsToResolve(collection: AnkiCollection, mappings: Map<number, NotetypeMapping>, decks?: Set<number>): { word: string; reading?: string }[] {
  const cardsByNote = new Map<number, AnkiCard[]>();
  for (const c of collection.cards) cardsByNote.set(c.noteId, [...(cardsByNote.get(c.noteId) ?? []), c]);
  const out: { word: string; reading?: string }[] = [];
  for (const note of collection.notes) {
    const mapping = mappings.get(note.notetypeId);
    if (mapping?.kind !== 'word' || !inDecks(cardsByNote.get(note.id) ?? [], decks)) continue;
    const v = noteValues(note, mapping);
    if (v.word) out.push({ word: v.word, ...(v.reading && { reading: v.reading }) });
  }
  return out;
}
