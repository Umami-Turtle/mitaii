/**
 * Flashcards: what is stored for each one, and the pure rules around them.
 * Nothing here touches storage or the browser, so it can be unit tested.
 */
import type { CardMemory, Outcome, Rating } from '@mitaii/engine';
import type { AiPick } from './ai/types.ts'; // W58 (AI-10)

/** Where a scene came from, with enough to return to the exact moment. */
export interface SceneSource {
  /** `web`: any other site, through the generic adapter. `local`: a video file played in mitaii's player page (MINE-07): no URL, the file's name is the title. */
  site: 'youtube' | 'web' | 'local' | 'netflix' | 'bilibili' | 'reader' | 'manga'; // reader: W46, a text or book read on mitaii's reader page (`url` opens it at the paragraph)
  // manga: W48, a bubble on mitaii's manga page (`url` opens the volume at the page, the bubble shown)
  /** The site's own id for the video; for `web`, the page address without its fragment. */
  id: string;
  title: string;
  url: string;
  startMs: number;
  endMs: number;
}

/** One moment in which a card's word or sentence was met. */
/**
 * Why a scene has no sound (see `Scene.audioMissing`). W51: `textOnly`, a card made after watching
 * from the transcript (MINE-18) with no stored moment, so it has neither picture nor sound.
 */
export type AudioMissing = 'protectedNeedsTab' | 'protectedFirefox' | 'textOnly' | 'otherLanguage'; // otherLanguage: W71 (ACQ-31)

/** W51 (MINE-09): why a scene has a still instead of the short clip the learner asked for. */
export type ClipMissing = 'protected' | 'crossOrigin' | 'unsupported' | 'tooLarge' | 'notHeard' | 'storageFull';

/** W51 (MINE-08): the lines just before and after the mined one, as shown (line breaks as spaces). */
export interface AroundLines {
  before?: string;
  after?: string;
}

/** W64 (SRS-32): the authors of an example sentence and the licences they gave it. */
export interface SceneCredit {
  source: string;
  author: string;
  url: string;
  license: string;
  translator?: string;
  speaker?: string;
  speakerLicense?: string;
}

export interface Scene {
  id: string;
  sentence: string;
  /** Ranges of `sentence` (UTF-16 offsets, end exclusive) that hold the word. */
  marks: [number, number][];
  translation?: string;
  /** W46 (reader): the paragraph the sentence was read in, when it holds more than the sentence. */
  context?: string;
  source: SceneSource;
  /** True when a frame of the video is stored for this scene. */
  hasFrame: boolean;
  /** Whether a clip of the line's audio was stored; absent where audio capture does not exist yet. */
  hasAudio?: boolean;
  /**
   * Why the line's sound could not be recorded, when the reason is worth telling (MINE-06): the
   * video was copy-protected and the tab's sound was not being recorded (`protectedNeedsTab`, Chromium)
   * or the browser cannot record it at all (`protectedFirefox`). Set with `hasAudio: false`.
   */
  audioMissing?: AudioMissing;
  /**
   * True when the subtitles show someone else speaking during this line (MINE-10): another line
   * overlaps it in time, or an ASS/SSA line given to another speaker does. Dialogue dashes in the
   * sentence itself are found from `sentence`.
   */
  overlapping?: boolean;
  /** W51 (MINE-08): the line before and the line after, as text; kept for every card mined from a video. */
  around?: AroundLines;
  /** W51 (MINE-08): the sound of the lines around is stored with the scene's media (`aroundAudio`). */
  hasAroundAudio?: boolean;
  /**
   * W51 (MINE-20): the clause around the word, as UTF-16 offsets into `sentence` (end exclusive), when the
   * line is long. Cards show this part, with the whole line behind a tap; absent means show the whole line.
   */
  clause?: [number, number];
  /** W51 (MINE-09): a short video clip with sound is stored with the scene's media (`clip`). */
  hasClip?: boolean;
  /** W51 (MINE-09): why the clip asked for was not kept (the still is used instead). */
  clipMissing?: ClipMissing;
  /** W53 (ACQ-08): the line was made by a machine, not written by a person: speech recognition, or read from the picture. */
  machine?: 'speech' | 'picture';
  /** W53 (ACQ-08): speech recognition was unsure of a word in the line. */
  doubtful?: boolean;
  /** W64 (SRS-32): whom an example sentence on a starter card is by, shown with the answer. */
  credit?: SceneCredit;
  at: number;
}

/**
 * W74: what stands for the line of a card that has none (a word and its meaning imported from Anki, or one whose
 * lines were removed on several devices): the word itself. Only shown, never stored.
 */
export function bareScene(card: Pick<Card, 'headword'>): Scene {
  return { id: '', sentence: card.headword, marks: [[0, card.headword.length]], source: { site: 'web', id: '', title: '', url: '', startMs: 0, endMs: 0 }, hasFrame: false, at: 0 };
}

/** What the dictionary said when the card was made; kept so the card survives dictionary updates. */
export interface CardEntry {
  senses: string[];
  gender?: string;
  /** W57 (LANG-24): the cases and prepositions each sense governs, parallel to `senses` (`gov:` codes). */
  governs?: string[][];
  /** W57 (LANG-34): the word's pitch accents (Japanese). */
  accent?: number[];
}

export type CardStatus = 'new' | 'review' | 'suspended';

/**
 * Why a card may need the learner's attention (the inbox). A flagged card is still a valid card:
 * flags only point out what might be wrong.
 * - `sense`: the meaning saved may not be the one meant in the line, or no meaning was saved;
 * - `duplicate`: another card has the same word;
 * - `speakers`: someone else speaks during the line (overlapping lines, two dialogue dashes), so its
 *   audio may hold two voices;
 * - `timing`: the scene's start and end look wrong, so replaying it would miss the line;
 * - `audio`: the line's audio could not be saved;
 * - `leech`: the card keeps being forgotten (SRS-13) and nothing has been done about it yet;
 * - `marked`: the learner put the card in the inbox from the card browser (SRS-25).
 */
export type CardFlag = 'sense' | 'duplicate' | 'speakers' | 'timing' | 'audio' | 'leech' | 'marked';

/**
 * A word has at most one card, however many times it is mined: later scenes
 * are added to it. A sentence card stands for a whole line.
 */
export interface Card {
  id: string;
  lang: string;
  /** W50 (SRS-27): `pattern`, a grammar pattern marked in a line; its scenes are lines with the pattern. W73 (SRS-34): `writing`, one character to write from memory; no `itemKey`, so it never says anything about knowing a word. */
  kind: 'word' | 'sentence' | 'pattern' | 'writing';
  /** Knowledge-model key of the word; absent on sentence cards. */
  itemKey?: string;
  headword: string;
  reading?: string;
  pos?: string;
  gloss?: string;
  entry?: CardEntry;
  scenes: Scene[];
  created: number;
  status: CardStatus;
  /** When the card should next be shown; for a new card, when it was made. */
  due: number;
  /** Absent until the first answer. */
  memory?: CardMemory;
  /** When the card was first answered. */
  introduced?: number;
  /** Dictionary entry the card was made from, for looking its senses up again. */
  entryId?: number;
  /** Index into `entry.senses` of the meaning this card uses; `gloss` holds its text. */
  sense?: number;
  /** True once the learner picked the meaning, so it is no longer in doubt. */
  senseConfirmed?: boolean;
  /** The dictionary marks the word as common. */
  common?: boolean;
  /** Frequency rank of the word (1 = most frequent), where the dictionary has one. */
  rank?: number;
  /** The learner's own notes, shown with the answer. */
  notes?: string;
  /** Not shown before this time (bury: until the next review day). */
  buriedUntil?: number;
  /** What may need attention; see `CardFlag`. Absent or empty when nothing does. */
  flags?: CardFlag[];
  /** Flags the learner dismissed: they are not raised again. */
  dismissed?: CardFlag[];
  /** The learner's own labels (SRS-25), in the order added. */
  tags?: string[];
  /** When the learner put the card in the inbox from the card browser (raises `marked`). */
  inboxed?: number;
  /** Set once the card has been forgotten again and again (SRS-13); see review/leech.ts. */
  leech?: LeechInfo;
  /** A parked card (SRS-13) is suspended until then, and comes back by itself. */
  parkedUntil?: number;
  /** Show this scene the next time the card comes up, instead of the usual rotation (SRS-13). */
  pinnedScene?: string;
  /** The learner asked for a new scene for this card: the next one mined is shown first. */
  wantsScene?: boolean;
  /** The learner's memory aid (SRS-13), shown with the answer. */
  mnemonic?: string;
  /** W51 (MINE-21): the note this card became in Anki through AnkiConnect, once sent. */
  anki?: {
    noteId: number;
    sentAt: number;
    /** W74 (ONB-10, lib/anki-connect/two-way.ts): the scene the note was made from. */
    scene?: string;
    /** The newest answer of Anki's that is known here, and the newest given here that Anki knows. */
    seen?: number;
    told?: number;
    /** An answer on its way to Anki. */
    sending?: { at: number; upTo: number; ease: number };
    /** Each field as both sides last had it. */
    base?: Record<string, string>;
  };
  /** W50 (SRS-22): when the learner retired the card (it is then suspended, with its history kept). */
  retired?: number;
  /** W50 (SRS-22): when the learner last passed over the suggestion to retire it. */
  retireIgnored?: number;
  /** W50 (SRS-27): what a pattern card looks for in lines (see lib/review/patterns.ts). */
  pattern?: { text: string; units: string[] };
  /** W58 (AI-10): the meaning AI help chose when the card was made, and whether the learner changed it. */
  aiPick?: AiPick;
}

/** What is known about a card that became a leech (SRS-13). */
export interface LeechInfo {
  /** When it last became one. */
  at: number;
  /** Times forgotten at that point. */
  lapses: number;
  /** What the learner chose to do; absent while undecided (the card is then in the inbox). */
  handled?: 'scene' | 'mnemonic' | 'park' | 'keep';
}

export interface ReviewLogEntry {
  cardId: string;
  lang: string;
  at: number;
  rating: Rating;
  /** How long the learner took to answer, when the review page measured it. */
  ms?: number;
  /** W74 (ONB-10): the answer was given in Anki. */
  from?: 'anki';
  /** The card as it was, so the answer can be undone. */
  before: Pick<Card, 'status' | 'due' | 'memory' | 'introduced'>;
  after: CardMemory;
}

/** What a content script sends to make a card. */
export interface MineRequest {
  lang: string;
  kind: 'word' | 'sentence';
  itemKey?: string;
  headword: string;
  reading?: string;
  pos?: string;
  gloss?: string;
  entryId?: number;
  /** Index of the entry's sense the learner chose before saving; the top-ranked one when absent. */
  sense?: number;
  scene: Omit<Scene, 'id' | 'hasFrame' | 'at'>;
  /** A frame of the video as a JPEG data URL. */
  frame?: string;
  /**
   * W51 (SUB-78): the card is made from a saved line (B); its stored picture and sound go to the new scene,
   * so the video need not be opened again.
   */
  savedLine?: { lang: string; id: string };
  /** W58 (AI-10): the meaning AI help chose for the word in this line, when it had chosen one. */
  aiPick?: Omit<AiPick, 'changed'>;
}

export interface CardView {
  card: Card;
  /** The result of each answer if given now: again, hard, good, easy. */
  outcomes: Outcome[];
  /** Frames by scene id, as data URLs. */
  frames: Record<string, string>;
}

/** A word counts as known once its card would be remembered for three weeks. */
export const MATURE_DAYS = 21;
/** From this stability on, a word card asks for the meaning without the scene's help. */
export const RECALL_DAYS = 7;
export const DAY_MS = 86_400_000;

/**
 * What a card asks, which changes as the word matures, so one card does the work of several:
 * - `recognize`: the word marked in its scene; what does it mean here?
 * - `recall`: the word alone; what does it mean?
 * - `produce`: the scene with the word blanked and its meaning given; which word fits?
 * - `reading`: (Japanese, Chinese) the written word alone; how is it read?
 * - `sentence`: a sentence card; is the whole line understood?
 */
export type CardStage = 'recognize' | 'recall' | 'produce' | 'reading' | 'sentence';

const READING_LANGS = new Set(['ja', 'zh', 'yue']);

export function cardStage(card: Pick<Card, 'kind' | 'memory' | 'lang' | 'reading' | 'headword' | 'scenes'>): CardStage {
  if (card.kind === 'sentence') return 'sentence';
  const stability = card.memory?.stability ?? 0;
  if (stability < RECALL_DAYS) return 'recognize';
  if (stability < MATURE_DAYS) return 'recall';
  if (READING_LANGS.has(card.lang) && card.reading && card.reading !== card.headword) return 'reading';
  // Producing the word needs a scene in which it is marked, to blank it.
  return card.scenes.some((s) => s.marks.length > 0) ? 'produce' : 'recall';
}

/** A sentence with its marked ranges hidden, for asking for the word. */
export function blankedRuns(sentence: string, marks: [number, number][]): { text: string; blank: boolean }[] {
  return markedRuns(sentence, marks).map((run) => (run.marked ? { text: '＿'.repeat(Math.max(2, Math.min(6, [...run.text].length))), blank: true } : { text: run.text, blank: false }));
}

/** When a card buried now comes back: the start of the next review day. */
export function buryUntil(now: number): number {
  return dayStart(now) + DAY_MS;
}

/** Shown now: not suspended and not buried. */
export function isAvailable(card: Pick<Card, 'status' | 'buriedUntil'>, now: number): boolean {
  return card.status !== 'suspended' && !((card.buriedUntil ?? 0) > now);
}

/**
 * Where the marked word sits in an edited sentence: the same text, found again. A mark whose text
 * is gone is dropped rather than left pointing at the wrong letters.
 */
export function remark(oldSentence: string, marks: [number, number][], newSentence: string): [number, number][] {
  const out: [number, number][] = [];
  let from = 0;
  for (const [start, end] of [...marks].sort((a, b) => a[0] - b[0])) {
    const text = oldSentence.slice(start, end);
    if (!text) continue;
    const at = newSentence.indexOf(text, from);
    if (at < 0) continue;
    out.push([at, at + text.length]);
    from = at + text.length;
  }
  return out;
}
/** The review day turns over at 4 am, so a late-night session belongs to the day before. */
const DAY_START_HOUR = 4;

export function dayStart(now: number): number {
  const d = new Date(now);
  d.setHours(d.getHours() - DAY_START_HOUR);
  d.setHours(DAY_START_HOUR, 0, 0, 0);
  return d.getTime();
}

const squash = (text: string) => text.replace(/\s+/g, ' ').trim();

/** FNV-1a, enough to key a sentence. */
function hash(text: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return (h >>> 0).toString(36);
}

export function cardId(request: Pick<MineRequest, 'lang' | 'kind' | 'itemKey' | 'headword'>): string {
  return request.kind === 'word' ? `w:${request.lang}:${request.itemKey ?? request.headword}` : `s:${request.lang}:${hash(squash(request.headword))}`;
}

/** Whether the card already holds this sentence, whatever the spacing. */
export function hasScene(card: Card, sentence: string): boolean {
  const wanted = squash(sentence);
  return card.scenes.some((s) => squash(s.sentence) === wanted);
}

/** A sentence cut into plain and marked runs for display. */
export function markedRuns(sentence: string, marks: [number, number][]): { text: string; marked: boolean }[] {
  const runs: { text: string; marked: boolean }[] = [];
  let at = 0;
  for (const [start, end] of [...marks].sort((a, b) => a[0] - b[0])) {
    if (start < at || end <= start || end > sentence.length) continue;
    if (start > at) runs.push({ text: sentence.slice(at, start), marked: false });
    runs.push({ text: sentence.slice(start, end), marked: true });
    at = end;
  }
  if (at < sentence.length) runs.push({ text: sentence.slice(at), marked: false });
  return runs;
}

/** Order in which due cards are shown: the ones closest to being forgotten first. */
export function byRisk(a: { retrievability: number; due: number }, b: { retrievability: number; due: number }): number {
  return a.retrievability - b.retrievability || a.due - b.due;
}

/**
 * A card answered "again" comes back in the same session once its short wait
 * is over; anything further out belongs to another day.
 */
export const SESSION_HORIZON_MS = 20 * 60_000;

export function returnsThisSession(due: number, now: number): boolean {
  return due - now <= SESSION_HORIZON_MS;
}
