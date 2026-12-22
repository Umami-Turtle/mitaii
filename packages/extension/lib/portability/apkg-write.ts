/**
 * Writes flashcards as an Anki package (.apkg) that Anki, AnkiDroid and AnkiMobile can import,
 * with their review history and pictures and sounds.
 *
 * The package uses the format Anki writes when "Support older Anki versions" is ticked (package
 * version 2: a `meta` file, `collection.anki21` with Anki's schema 11, a JSON media list), so any
 * Anki from 2.1 on reads it. The schema is Anki's own (rslib/src/storage/schema11.sql), and the
 * `col` row mirrors what Anki 26.11 writes; test/portability/apkg-write.test.ts checks both, and
 * imports the result into real Anki when it is installed.
 *
 * Each note's guid is derived from its mitaii card's id, so exporting again and importing into
 * the same Anki updates the notes instead of duplicating them.
 */
import { zipSync, type Zippable } from 'fflate';
import type { Card, ReviewLogEntry } from '../cards.ts';
import type { SceneMedia } from '../capture/store.ts';
import { escapeHtml, extensionOf, fromDataUrl, plainText } from './anki-text.ts';
import type { Note } from './notes-db.ts';
import { sqlite } from './sqlite.ts';

/** Anki's schema 11, verbatim from rslib/src/storage/schema11.sql (AGPL-3.0, Ankitects). */
export const SCHEMA_11 = `
CREATE TABLE col (id integer PRIMARY KEY, crt integer NOT NULL, mod integer NOT NULL, scm integer NOT NULL, ver integer NOT NULL, dty integer NOT NULL, usn integer NOT NULL, ls integer NOT NULL, conf text NOT NULL, models text NOT NULL, decks text NOT NULL, dconf text NOT NULL, tags text NOT NULL);
CREATE TABLE notes (id integer PRIMARY KEY, guid text NOT NULL, mid integer NOT NULL, mod integer NOT NULL, usn integer NOT NULL, tags text NOT NULL, flds text NOT NULL, sfld integer NOT NULL, csum integer NOT NULL, flags integer NOT NULL, data text NOT NULL);
CREATE TABLE cards (id integer PRIMARY KEY, nid integer NOT NULL, did integer NOT NULL, ord integer NOT NULL, mod integer NOT NULL, usn integer NOT NULL, type integer NOT NULL, queue integer NOT NULL, due integer NOT NULL, ivl integer NOT NULL, factor integer NOT NULL, reps integer NOT NULL, lapses integer NOT NULL, left integer NOT NULL, odue integer NOT NULL, odid integer NOT NULL, flags integer NOT NULL, data text NOT NULL);
CREATE TABLE revlog (id integer PRIMARY KEY, cid integer NOT NULL, usn integer NOT NULL, ease integer NOT NULL, ivl integer NOT NULL, lastIvl integer NOT NULL, factor integer NOT NULL, time integer NOT NULL, type integer NOT NULL);
CREATE TABLE graves (usn integer NOT NULL, oid integer NOT NULL, type integer NOT NULL);
CREATE INDEX ix_notes_usn ON notes (usn);
CREATE INDEX ix_cards_usn ON cards (usn);
CREATE INDEX ix_revlog_usn ON revlog (usn);
CREATE INDEX ix_cards_nid ON cards (nid);
CREATE INDEX ix_cards_sched ON cards (did, queue, due);
CREATE INDEX ix_revlog_cid ON revlog (cid);
CREATE INDEX ix_notes_csum ON notes (csum);
`;

const DAY = 86_400_000;
const SEP = '\x1f';

/** Fixed ids, so the note types merge with those of an earlier export. */
export const WORD_NOTETYPE_ID = 1_734_000_000_101;
export const SENTENCE_NOTETYPE_ID = 1_734_000_000_102;
const DECK_ID_BASE = 1_734_000_000_200;

export const WORD_FIELDS = ['Word', 'Reading', 'Meaning', 'Sentence', 'Translation', 'Picture', 'Audio', 'Notes', 'Source'];
export const SENTENCE_FIELDS = ['Sentence', 'Translation', 'Picture', 'Audio', 'Notes', 'Source'];

const CSS = `.card { font-family: sans-serif; font-size: 22px; text-align: center; color: black; background-color: white; }
.word { font-size: 40px; }
.reading { color: #666; }
.sentence { margin-top: 12px; }
.sentence b { color: #b8002e; }
.notes, .source { font-size: 14px; color: #666; margin-top: 12px; }
img { max-width: 100%; max-height: 50vh; }`;

const WORD_FRONT = '<div class="word">{{Word}}</div>\n{{#Sentence}}<div class="sentence">{{Sentence}}</div>{{/Sentence}}';
const WORD_BACK =
  '{{FrontSide}}\n\n<hr id=answer>\n\n<div class="reading">{{Reading}}</div>\n<div>{{Meaning}}</div>\n{{#Translation}}<div class="sentence">{{Translation}}</div>{{/Translation}}\n{{Picture}}\n{{Audio}}\n{{#Notes}}<div class="notes">{{Notes}}</div>{{/Notes}}\n{{#Source}}<div class="source">{{Source}}</div>{{/Source}}';
const SENTENCE_FRONT = '<div class="sentence">{{Sentence}}</div>';
const SENTENCE_BACK =
  '{{FrontSide}}\n\n<hr id=answer>\n\n<div>{{Translation}}</div>\n{{Picture}}\n{{Audio}}\n{{#Notes}}<div class="notes">{{Notes}}</div>{{/Notes}}\n{{#Source}}<div class="source">{{Source}}</div>{{/Source}}';

const LATEX_PRE = '\\documentclass[12pt]{article}\n\\special{papersize=3in,5in}\n\\usepackage[utf8]{inputenc}\n\\usepackage{amssymb,amsmath}\n\\pagestyle{empty}\n\\setlength{\\parindent}{0in}\n\\begin{document}\n';

function notetype(id: number, name: string, fields: string[], front: string, back: string, mod: number) {
  return {
    id,
    name,
    type: 0,
    mod,
    usn: -1,
    sortf: 0,
    did: null,
    tmpls: [{ name: 'Card 1', ord: 0, qfmt: front, afmt: back, bqfmt: '', bafmt: '', did: null, bfont: '', bsize: 0 }],
    flds: fields.map((f, ord) => ({ name: f, ord, sticky: false, rtl: false, font: 'Arial', size: 20, description: '', plainText: false, collapsed: false, excludeFromSearch: false })),
    css: CSS,
    latexPre: LATEX_PRE,
    latexPost: '\\end{document}',
    latexsvg: false,
    req: [[0, 'any', [0]]],
  };
}

function deck(id: number, name: string, mod: number) {
  return { id, mod, name, usn: -1, lrnToday: [0, 0], revToday: [0, 0], newToday: [0, 0], timeToday: [0, 0], collapsed: false, browserCollapsed: false, desc: '', dyn: 0, conf: 1, extendNew: 0, extendRev: 0 };
}

const DECK_CONFIG = {
  id: 1, mod: 0, name: 'Default', usn: 0, maxTaken: 60, autoplay: true, timer: 0, replayq: true, dyn: false,
  new: { bury: false, delays: [1, 10], initialFactor: 2500, ints: [1, 4, 0], order: 1, perDay: 20 },
  rev: { bury: false, ease4: 1.3, ivlFct: 1, maxIvl: 36500, perDay: 200, hardFactor: 1.2 },
  lapse: { delays: [10], leechAction: 1, leechFails: 8, minInt: 1, mult: 0 },
};

/** 32-bit FNV-1a, for stable names and ids. */
function hash32(text: string, seed = 0x811c9dc5): number {
  let h = seed;
  for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 0x01000193);
  return h >>> 0;
}

const GUID_CHARS = 'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789!#$%&()*+,-./:;<=>?@[]^_`{|}~';

/** A note guid that stays the same for the same mitaii card, in Anki's base-91 alphabet. */
export function stableGuid(id: string): string {
  let n = (BigInt(hash32(id)) << 32n) | BigInt(hash32(id, 0x9e3779b9));
  let out = '';
  do {
    out += GUID_CHARS[Number(n % 91n)];
    n /= 91n;
  } while (n > 0n);
  return out;
}

/** First 8 hex digits of the field's SHA-1, as Anki's duplicate check stores it. */
async function checksum(text: string): Promise<number> {
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-1', new TextEncoder().encode(text)));
  return ((digest[0]! << 24) | (digest[1]! << 16) | (digest[2]! << 8) | digest[3]!) >>> 0;
}

/** FSRS difficulty (1 to 10) back to an Anki ease in permille, the inverse of anki-map's guess. */
export function easeFromDifficulty(difficulty: number | undefined): number {
  if (difficulty === undefined) return 2500;
  return Math.round(Math.min(3500, Math.max(1300, (1.3 + (11 - difficulty) / 5) * 1000)) / 10) * 10;
}

/** Interval as the review log stores it: days, or negative seconds below a day. */
function logInterval(ms: number): number {
  if (ms >= DAY) return Math.round(ms / DAY);
  return -Math.max(1, Math.round(ms / 1000));
}

const LANGUAGE_NAMES: Record<string, string> = { de: 'German', ja: 'Japanese', zh: 'Chinese' };

export interface ApkgInput {
  cards: Card[];
  reviews: ReviewLogEntry[];
  /** Media records by scene id. */
  media: Map<string, SceneMedia>;
  /** The learner's notes on words, by `${lang}\t${key}`. */
  notes?: Map<string, Note>;
  now?: number;
}

export interface ApkgResult {
  bytes: Uint8Array;
  notes: number;
  reviews: number;
  mediaFiles: number;
}

function sentenceHtml(sentence: string, marks: [number, number][]): string {
  let out = '';
  let at = 0;
  for (const [a, b] of [...marks].sort((x, y) => x[0] - y[0])) {
    if (a < at || b <= a || b > sentence.length) continue;
    out += escapeHtml(sentence.slice(at, a)) + '<b>' + escapeHtml(sentence.slice(a, b)) + '</b>';
    at = b;
  }
  return out + escapeHtml(sentence.slice(at));
}

export async function buildApkg(input: ApkgInput): Promise<ApkgResult> {
  const now = input.now ?? Date.now();
  const nowSec = Math.floor(now / 1000);
  const SQL = await sqlite();
  const db = new SQL.Database();
  db.run(SCHEMA_11);

  // Review due dates count days from the collection's creation; start it before the earliest one.
  const earliest = Math.min(now, ...input.cards.map((c) => c.due), ...input.cards.map((c) => c.memory?.lastReview ?? now));
  const crtDate = new Date(earliest);
  crtDate.setHours(4, 0, 0, 0);
  if (crtDate.getTime() > earliest) crtDate.setDate(crtDate.getDate() - 1);
  const crt = Math.floor(crtDate.getTime() / 1000);
  const dayIndex = (ms: number) => Math.max(0, Math.floor((ms - crt * 1000) / DAY));

  const decks: Record<string, ReturnType<typeof deck>> = { '1': deck(1, 'Default', 0) };
  const deckFor = (lang: string) => {
    const index = Object.keys(LANGUAGE_NAMES).indexOf(lang);
    const id = DECK_ID_BASE + (index >= 0 ? index : 10 + (hash32(lang) % 1000));
    decks[String(id)] ??= deck(id, `mitaii::${LANGUAGE_NAMES[lang] ?? lang}`, nowSec);
    return id;
  };

  const files: Zippable = {};
  const mediaMap: Record<string, string> = {};
  const fileFor = (sceneId: string, suffix: string, data: string): string | undefined => {
    const parsed = fromDataUrl(data);
    if (!parsed) return undefined;
    const name = `mitaii-${hash32(sceneId).toString(36)}${hash32(sceneId, 7).toString(36)}${suffix}.${extensionOf(parsed.mime)}`;
    if (!Object.values(mediaMap).includes(name)) {
      const index = String(Object.keys(mediaMap).length);
      mediaMap[index] = name;
      files[index] = [parsed.bytes, { level: 0 }];
    }
    return name;
  };

  const usedIds = new Set<number>();
  const uniqueId = (base: number) => {
    let id = Math.floor(base);
    while (usedIds.has(id)) id++;
    usedIds.add(id);
    return id;
  };

  const reviewsByCard = new Map<string, ReviewLogEntry[]>();
  for (const r of input.reviews) reviewsByCard.set(r.cardId, [...(reviewsByCard.get(r.cardId) ?? []), r]);

  const insertNote = db.prepare('INSERT INTO notes VALUES (?, ?, ?, ?, -1, ?, ?, ?, ?, 0, \'\')');
  const insertCard = db.prepare('INSERT INTO cards VALUES (?, ?, ?, 0, ?, -1, ?, ?, ?, ?, ?, ?, ?, 0, 0, 0, 0, ?)');
  const insertReview = db.prepare('INSERT INTO revlog VALUES (?, ?, -1, ?, ?, ?, ?, 0, ?)');
  const tags = new Set<string>();
  let newPosition = 0;
  let reviewCount = 0;
  try {
    for (const card of input.cards) {
      const scene = card.scenes[0];
      const record = scene ? input.media.get(scene.id) : undefined;
      const picture = record?.data ? fileFor(scene!.id, '', record.data) : undefined;
      const sound = record?.audio?.data ? fileFor(scene!.id, '-audio', record.audio.data) : undefined;
      const note = card.itemKey ? input.notes?.get(`${card.lang}\t${card.itemKey}`) : undefined;
      const source = scene?.source.url ? `<a href="${escapeHtml(scene.source.url)}">${escapeHtml(scene.source.title || scene.source.url)}</a>` : escapeHtml(scene?.source.title ?? '');
      const common = {
        Sentence: scene ? sentenceHtml(scene.sentence, scene.marks) : '',
        Translation: escapeHtml(scene?.translation ?? ''),
        Picture: picture ? `<img src="${escapeHtml(picture)}">` : '',
        Audio: sound ? `[sound:${sound}]` : '',
        Notes: note ? escapeHtml(note.text).replace(/\n/g, '<br>') : '',
        Source: source,
      };
      const values: Record<string, string> =
        card.kind === 'word' || card.kind === 'writing' // W73: in Anki a word card
          ? { Word: escapeHtml(card.headword), Reading: escapeHtml(card.reading ?? ''), Meaning: escapeHtml((card.entry?.senses.length ? card.entry.senses : card.gloss ? [card.gloss] : []).join('; ')), ...common }
          : common;
      const fields = card.kind === 'word' || card.kind === 'writing' ? WORD_FIELDS : SENTENCE_FIELDS;
      const flds = fields.map((f) => values[f] ?? '').join(SEP);
      const sortField = plainText(fields.map((f) => values[f] ?? '')[0]!);
      const noteTags = ['mitaii', card.lang, ...(note?.tags ?? [])].map((t) => t.replace(/\s+/g, '_'));
      for (const t of noteTags) tags.add(t);
      const noteId = uniqueId(card.created);
      const mod = Math.floor((card.memory?.lastReview ?? card.created) / 1000);
      insertNote.run([noteId, stableGuid(card.id), card.kind === 'word' || card.kind === 'writing' ? WORD_NOTETYPE_ID : SENTENCE_NOTETYPE_ID, mod, ` ${noteTags.join(' ')} `, flds, sortField, await checksum(sortField)]);

      const memory = card.memory;
      const ankiCardId = uniqueId(card.created + 1);
      let type = 0;
      let queue = 0;
      let due = newPosition++;
      let ivl = 0;
      let factor = 0;
      if (memory) {
        type = 2;
        queue = 2;
        ivl = Math.max(1, Math.round((memory.due - memory.lastReview) / DAY));
        due = dayIndex(memory.due);
        factor = easeFromDifficulty(memory.difficulty);
      }
      if (card.status === 'suspended') queue = -1;
      // Anki 23.10+ keeps a reviewed card's last review time (seconds) in `data`; its database check adds it otherwise.
      const data = memory ? JSON.stringify({ lrt: Math.floor(memory.lastReview / 1000) }) : '{}';
      insertCard.run([ankiCardId, noteId, deckFor(card.lang), mod, type, queue, due, ivl, factor, memory?.reps ?? 0, memory?.lapses ?? 0, data]);

      for (const r of (reviewsByCard.get(card.id) ?? []).sort((a, b) => a.at - b.at)) {
        const ease = { again: 1, hard: 2, good: 3, easy: 4 }[r.rating];
        const before = r.before.memory;
        insertReview.run([uniqueId(r.at), ankiCardId, ease, logInterval(r.after.due - r.at), before ? logInterval(before.due - before.lastReview) : 0, easeFromDifficulty(r.after.difficulty), before ? 1 : 0]);
        reviewCount++;
      }
    }
  } finally {
    insertNote.free();
    insertCard.free();
    insertReview.free();
  }

  const conf = { activeDecks: [1], curDeck: 1, newSpread: 0, collapseTime: 1200, timeLim: 0, estTimes: true, dueCounts: true, curModel: WORD_NOTETYPE_ID, nextPos: newPosition + 1, sortType: 'noteFld', sortBackwards: false, addToCur: true, schedVer: 2, sched2021: true, dayLearnFirst: false };
  const models = {
    [WORD_NOTETYPE_ID]: notetype(WORD_NOTETYPE_ID, 'mitaii word', WORD_FIELDS, WORD_FRONT, WORD_BACK, nowSec),
    [SENTENCE_NOTETYPE_ID]: notetype(SENTENCE_NOTETYPE_ID, 'mitaii sentence', SENTENCE_FIELDS, SENTENCE_FRONT, SENTENCE_BACK, nowSec),
  };
  db.run('INSERT INTO col VALUES (1, ?, ?, ?, 11, 0, 0, 0, ?, ?, ?, ?, ?)', [
    crt,
    now,
    now,
    JSON.stringify(conf),
    JSON.stringify(models),
    JSON.stringify(decks),
    JSON.stringify({ '1': DECK_CONFIG }),
    JSON.stringify(Object.fromEntries([...tags].map((t) => [t, 0]))),
  ]);
  const collection = db.export();
  db.close();

  const zip: Zippable = {
    // PackageMetadata { version: VERSION_LEGACY_2 }
    meta: [new Uint8Array([0x08, 0x02]), { level: 0 }],
    'collection.anki21': collection,
    // Read by Anki 2.0 and other old readers; the same collection.
    'collection.anki2': collection,
    media: [new TextEncoder().encode(JSON.stringify(mediaMap)), { level: 6 }],
    ...files,
  };
  return { bytes: zipSync(zip, { level: 6 }), notes: input.cards.length, reviews: reviewCount, mediaFiles: Object.keys(mediaMap).length };
}
