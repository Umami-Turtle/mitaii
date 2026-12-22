/**
 * What a card asks this time, and with which scene (SRS-03, 05, 06, 07, 08, 18, 27).
 *
 * One card per word; its question follows how well the word is known (`cardStage` in cards.ts):
 * the word marked in its scene, then the word alone, then the word to find from its meaning or how
 * it is read. Cards with a recorded line add questions by ear once the word holds:
 *
 * - `listen` (SRS-05) from `LISTEN_DAYS` of stability: the scene's picture and sound, no text until
 *   the answer. Two weeks: the word has been recalled from its written form at least once at the
 *   "word alone" stage (from 7 days), so hearing it is the next step, not a guess.
 * - `audioCloze` (SRS-06) from `MATURE_DAYS` (21): the line with the word blanked while it plays,
 *   like the "find the word" question, which starts at the same point.
 * - `production` (SRS-07, opt-in) from `MATURE_DAYS`: the line's translation and picture; say or type
 *   the word.
 * - `dictation` (SRS-33, opt-in) from `LISTEN_DAYS`: the line is heard and typed, compared word by word
 *   (review/dictation.ts). Only lines short enough to hold in the head (`MAX_DICTATION`).
 *
 * Which of the questions open to a card is asked rotates with its repetitions, as does the scene
 * (SRS-08), so the word is met in a different scene and a different way each time. Scenes are taken
 * in turn across where they came from (video, book, manga), so a word met in all three is not shown
 * from one source three times in a row.
 */
import { bareScene, cardStage, MATURE_DAYS, type Card, type CardStage, type Scene } from '../cards.ts';

/** Stability (days) from which a word with a recorded line is sometimes asked by ear. */
export const LISTEN_DAYS = 14;
/** And from which it is sometimes a gap in the line while the line plays. */
export const AUDIO_CLOZE_DAYS = MATURE_DAYS;
/** And from which it is sometimes asked from the translation and the picture (opt-in). */
export const PRODUCTION_DAYS = MATURE_DAYS;

/** SRS-33: the longest line to type from hearing, in words (characters for Japanese, Chinese and Thai). **Assumed**: two breaths of speech. */
export const MAX_DICTATION = { words: 12, characters: 26 } as const;

export type ReviewKind = CardStage | 'listen' | 'audioCloze' | 'production' | 'pattern' | 'dictation' | 'writing';

export interface KindOptions {
  listening: boolean;
  audioCloze: boolean;
  production: boolean;
  /** SRS-33: lines are sometimes typed from hearing them. */
  dictation?: boolean;
  /** DICT-13: meanings to choose from before the answer (review/guess.ts); not a kind of its own. */
  guess?: boolean;
  /** Words and readings are typed for this card's language (SRS-18). */
  typed: boolean;
  /**
   * The language has a downloaded voice in use, good enough to stand in for a recorded line on cards
   * from books, manga and the starter deck. Only the neural voices offered in Settings → Voices count;
   * the device's own speech voices vary too much (robotic eSpeak voices on Linux) to learn sounds from.
   */
  voice?: boolean;
}

export const DEFAULT_KIND_OPTIONS: KindOptions = { listening: true, audioCloze: true, production: false, typed: false, voice: false };

/** Scenes that never had a recording to make: a book, manga, the starter deck (the word alone). */
export function readScene(scene: Pick<Scene, 'source'>): boolean {
  const site = scene.source.site as string;
  return site === 'reader' || site === 'manga' || scene.source.id.startsWith('starter:');
}

/** The scene can be heard: its recorded line, or the downloaded voice reading it (`readScene` only). */
export function canHear(scene: Pick<Scene, 'source' | 'hasAudio'>, options: Pick<KindOptions, 'voice'>): boolean {
  return Boolean(scene.hasAudio) || (Boolean(options.voice) && readScene(scene));
}

export interface Question {
  kind: ReviewKind;
  scene: Scene;
  /** The learner types the answer (the word, or its reading). */
  typed: boolean;
  /** The scene's sound comes from the downloaded voice, not a recording. */
  voiced: boolean;
}

type CardLike = Pick<Card, 'kind' | 'memory' | 'lang' | 'reading' | 'headword' | 'scenes' | 'pinnedScene'>;

/** Where a scene came from, for taking sources in turn. */
export function sourceGroup(scene: Pick<Scene, 'source'>): 'video' | 'book' | 'manga' | 'other' {
  const site = scene.source.site as string;
  // SRS-32: a starter card's example sentence is no video.
  if (scene.source.id.startsWith('starter:')) return 'other';
  if (site === 'reader') return 'book';
  if (site === 'manga') return 'manga';
  if (site === 'web' || site === 'youtube' || site === 'netflix' || site === 'bilibili' || site === 'local') return 'video';
  return 'other';
}

/**
 * The order in which a card's scenes come round (SRS-08): oldest first within each source, the
 * sources taken in turn. With one source this is the order the scenes were met in.
 */
export function rotation(scenes: readonly Scene[]): Scene[] {
  const groups = new Map<string, Scene[]>();
  for (const scene of [...scenes].sort((a, b) => a.at - b.at)) {
    const key = sourceGroup(scene);
    groups.set(key, [...(groups.get(key) ?? []), scene]);
  }
  const lists = [...groups.values()];
  const out: Scene[] = [];
  for (let i = 0; out.length < scenes.length; i++) for (const list of lists) if (list[i]) out.push(list[i]!);
  return out;
}

/** The scene for the `reps`-th showing among `scenes`, in rotation order. */
export function sceneAt(scenes: readonly Scene[], reps: number): Scene | undefined {
  const order = rotation(scenes);
  return order.length ? order[reps % order.length] : undefined;
}

/** Questions whose answer is the word itself (or its reading), so they can be typed. */
const TYPABLE = new Set<ReviewKind>(['produce', 'reading', 'listen', 'audioCloze', 'production']);

export function isTypable(kind: ReviewKind): boolean {
  return TYPABLE.has(kind);
}

const UNSPACED = /^(ja|zh|yue|th|lo|km|my|bo)\b/;

/** Whether a line can be typed from hearing it: more than the card's word alone, and not too long. */
export function dictatable(scene: Pick<Scene, 'sentence'>, card: Pick<Card, 'lang' | 'headword'>): boolean {
  const text = scene.sentence.trim();
  if (text === card.headword) return false;
  const letters = text.replace(/[^\p{L}\p{N}\p{M}\s]+/gu, '').trim();
  if (UNSPACED.test(card.lang)) return [...letters.replace(/\s+/g, '')].length <= MAX_DICTATION.characters;
  return letters.split(/\s+/).length <= MAX_DICTATION.words;
}

/** What the card asks now and with which scene. */
export function chooseQuestion(card: CardLike, options: KindOptions = DEFAULT_KIND_OPTIONS): Question {
  const reps = card.memory?.reps ?? 0;
  const stability = card.memory?.stability ?? 0;
  const pinned = card.pinnedScene ? card.scenes.find((s) => s.id === card.pinnedScene) : undefined;
  const base: ReviewKind = card.kind === 'pattern' || card.kind === 'writing' ? card.kind : cardStage(card); // W73: writing (SRS-34)
  // A leech's chosen scene (SRS-13) is shown as it is.
  if (pinned) return { kind: base, scene: pinned, typed: options.typed && isTypable(base) && card.kind === 'word', voiced: !pinned.hasAudio && canHear(pinned, options) };

  const heard = card.scenes.filter((s) => canHear(s, options));
  const dictated = options.dictation ? heard.filter((s) => dictatable(s, card)) : [];
  const kinds: ReviewKind[] = [base];
  if (base !== 'pattern' && base !== 'writing') {
    if (options.listening && stability >= LISTEN_DAYS && heard.length) kinds.push('listen');
    if (stability >= LISTEN_DAYS && dictated.length) kinds.push('dictation');
    if (card.kind === 'word') {
      if (options.audioCloze && stability >= AUDIO_CLOZE_DAYS && heard.some((s) => s.marks.length > 0)) kinds.push('audioCloze');
      if (options.production && stability >= PRODUCTION_DAYS && card.scenes.some((s) => s.translation && s.marks.length > 0)) kinds.push('production');
    }
  }
  const kind = kinds[reps % kinds.length]!;
  // Each question rotates through the scenes it can use; the turn advances once per question.
  const turn = Math.floor(reps / kinds.length);
  const usable =
    kind === 'dictation' ? dictated : kind === 'listen' ? heard : kind === 'audioCloze' ? heard.filter((s) => s.marks.length > 0) : kind === 'production' ? card.scenes.filter((s) => s.translation && s.marks.length > 0) : card.scenes;
  const scene = sceneAt(usable, turn) ?? card.scenes[0] ?? bareScene(card); // W74: a card without a line
  return { kind, scene, typed: options.typed && isTypable(kind) && card.kind === 'word', voiced: !scene.hasAudio && canHear(scene, options) };
}
