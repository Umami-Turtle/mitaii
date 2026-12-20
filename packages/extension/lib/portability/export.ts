/**
 * Exports in open formats (ONB-07). Nothing is held back, and nothing leaves the computer: every
 * export is a file the learner saves.
 *
 * "Everything" is one zip:
 * - `mitaii-backup.json`: the whole database (restorable in mitaii), with media as separate files;
 * - `words.csv`, `history.csv`, `cards.csv`, `reviews.csv`, `notes.csv`: the same data as tables;
 * - `anki/<language>.apkg`: the cards for Anki, per language;
 * - `media/`: the pictures and sounds saved with cards, with `media/index.json` saying which is which;
 * - `saved-lines.csv`: the lines saved with B (W51), whose pictures and sounds are in `media/` too;
 * - `README.txt`: what each file is, and that captured media is for personal use only (DATA-09).
 */
import { zipSync, unzipSync, type Zippable } from 'fflate';
import type { Card, ReviewLogEntry } from '../cards.ts';
import type { AudioClip } from '../capture/clip.ts';
import type { SceneMedia } from '../capture/store.ts';
import type { LineBookmark } from '../bookmarks.ts';
import { momentId } from '../capture/moments.ts';
import { buildApkg } from './apkg-write.ts';
import { dataUrl, extensionOf, fromDataUrl, mimeOf } from './anki-text.ts';
import { toCsv } from './csv.ts';
import type { Note } from './notes-db.ts';
import { main, result } from '../db.ts';
import { asSnapshot, dumpMain, MEDIA_STORE, SnapshotError, type Snapshot } from './snapshot.ts';
import { exportSubtitleMemory } from '../subtitle-memory/export.ts'; // W34
import { readerBooksFromZip, readerExportFiles, withReaderBooks } from '../reader/backup.ts'; // W52 (READ-21)

const iso = (ms: number | undefined) => (ms === undefined || !Number.isFinite(ms) ? '' : new Date(ms).toISOString());
const day = (ms: number) => new Date(ms).toISOString().slice(0, 10);

export const MEDIA_RULE =
  'Pictures and sounds that mitaii saved from videos are for your own learning. They often come from films, series and other works that belong to someone else: keep them for yourself, and do not share, publish or upload them.';

const README = (created: number) => `mitaii export, made ${iso(created)}

Everything mitaii stores about your learning, in open formats.

mitaii-backup.json   The whole database. In mitaii: Settings > Your data > Restore from a file.
words.csv            Every word mitaii tracks, with its state (new, seen, lookedUp, learning, known, ignored).
history.csv          Every event that changed what mitaii knows about a word, oldest first.
cards.csv            Your flashcards.
reviews.csv          Every flashcard answer, oldest first.
notes.csv            Your notes and tags on words.
anki/*.apkg          Your flashcards for Anki (File > Import), one file per language, with review history.
media/               Pictures, sounds and clips saved with your cards and saved lines; media/index.json says which card or saved line each belongs to.
saved-lines.csv      The lines you saved while watching (B), with their picture and sound files when kept.
subtitles.json       Which subtitle file you chose for each title and episode, and where it came from (without the subtitle text).
reader/              Your texts and books from the reader: each one's chapters (HTML) and pictures, with reader/index.json saying which is which.

${MEDIA_RULE}

Times are in UTC (ISO 8601). Texts are UTF-8.
`;

interface MediaIndexEntry {
  id: string;
  cardId: string;
  frame?: string;
  frameSource?: SceneMedia['frameSource'];
  audio?: string;
  /** The clip's details without its data. */
  clip?: Omit<AudioClip, 'data'>;
  /** W51 (MINE-09): the scene's video clip, and where the line starts in it. */
  video?: string;
  videoDetails?: { mime: string; lineStartMs: number; durationMs: number };
  /** W51 (MINE-08): the sound of the lines around, and its details. */
  around?: string;
  aroundClip?: Omit<AudioClip, 'data'>;
}

function safeName(id: string): string {
  return id.replace(/[^\p{L}\p{N}._-]+/gu, '_').slice(0, 80);
}

export interface ExportResult {
  bytes: Uint8Array;
  fileName: string;
  counts: Record<string, number>;
}

/** Builds the export from a snapshot (with media); `dumpMain` gives one. */
export async function buildExport(snapshot: Snapshot, extraFiles: Record<string, string | Uint8Array> = {}): Promise<ExportResult> {
  const rows = <T>(name: string) => (snapshot.stores[name]?.rows ?? []) as T[];
  const knowledge = rows<KnowledgeRow>('knowledge');
  const events = rows<Record<string, unknown> & { lang: string; key: string; type: string; at: number }>('events');
  const eventKeys = snapshot.stores.events?.keys ?? [];
  const cards = rows<Card>('cards');
  const reviews = rows<ReviewLogEntry>('reviews');
  const notes = rows<Note>('notes');
  const media = rows<SceneMedia>(MEDIA_STORE);
  const notesByWord = new Map(notes.map((n) => [`${n.lang}\t${n.key}`, n]));

  const files: Zippable = {};
  const text = (s: string) => new TextEncoder().encode(s);

  // Media as files, and the snapshot without it.
  const index: MediaIndexEntry[] = [];
  const mediaById = new Map<string, SceneMedia>();
  for (const record of media) {
    mediaById.set(record.id, record);
    const entry: MediaIndexEntry = { id: record.id, cardId: record.cardId, ...(record.frameSource && { frameSource: record.frameSource }) };
    const base = `media/${safeName(record.id)}`;
    const frame = record.data ? fromDataUrl(record.data) : undefined;
    if (frame) {
      entry.frame = `${base}.${extensionOf(frame.mime)}`;
      files[entry.frame] = [frame.bytes, { level: 0 }];
    }
    const audio = record.audio?.data ? fromDataUrl(record.audio.data) : undefined;
    if (audio && record.audio) {
      entry.audio = `${base}-audio.${extensionOf(audio.mime)}`;
      files[entry.audio] = [audio.bytes, { level: 0 }];
      const { data: _data, ...clip } = record.audio;
      entry.clip = clip;
    }
    const video = record.clipData ? fromDataUrl(record.clipData) : undefined;
    if (video) {
      entry.video = `${base}-clip.${extensionOf(video.mime)}`;
      files[entry.video] = [video.bytes, { level: 0 }];
      entry.videoDetails = { mime: record.clipMime || video.mime, lineStartMs: record.clipLineStartMs ?? 0, durationMs: record.clipDurationMs ?? 0 };
    }
    const around = record.aroundAudio?.data ? fromDataUrl(record.aroundAudio.data) : undefined;
    if (around && record.aroundAudio) {
      entry.around = `${base}-around.${extensionOf(around.mime)}`;
      files[entry.around] = [around.bytes, { level: 0 }];
      const { data: _data, ...clip } = record.aroundAudio;
      entry.aroundClip = clip;
    }
    index.push(entry);
  }
  const { [MEDIA_STORE]: _media, ...stores } = snapshot.stores;
  files['mitaii-backup.json'] = text(JSON.stringify({ ...snapshot, stores }, null, 1));
  files['media/index.json'] = text(JSON.stringify(index, null, 1));

  files['words.csv'] = text(wordsCsv(knowledge, notesByWord));
  const extraKeys = [...new Set(events.flatMap((e) => Object.keys(e)))].filter((k) => !['lang', 'key', 'type', 'at'].includes(k)).sort();
  files['history.csv'] = text(
    toCsv([
      ['sequence', 'time', 'language', 'key', 'event', ...extraKeys],
      ...events.map((e, i) => [String(eventKeys[i] ?? i + 1), iso(e.at), e.lang, e.key, e.type, ...extraKeys.map((k) => (e[k] === undefined ? '' : typeof e[k] === 'object' ? JSON.stringify(e[k]) : String(e[k])))]),
    ]),
  );
  files['cards.csv'] = text(
    toCsv([
      ['id', 'language', 'kind', 'word', 'reading', 'meaning', 'status', 'due', 'stability_days', 'difficulty', 'reviews', 'lapses', 'created', 'sentence', 'translation', 'source', 'source_url', 'picture', 'sound'],
      ...cards.map((c) => {
        const scene = c.scenes[0];
        const entry = scene ? index.find((m) => m.id === scene.id) : undefined;
        return [c.id, c.lang, c.kind, c.headword, c.reading, c.gloss, c.status, iso(c.due), c.memory?.stability.toFixed(2), c.memory?.difficulty.toFixed(2), c.memory?.reps, c.memory?.lapses, iso(c.created), scene?.sentence, scene?.translation, scene?.source.title, scene?.source.url, entry?.frame, entry?.audio];
      }),
    ]),
  );
  files['reviews.csv'] = text(
    toCsv([
      ['time', 'card', 'language', 'answer', 'interval_days', 'stability_days', 'difficulty', 'first_answer'],
      ...[...reviews].sort((a, b) => a.at - b.at).map((r) => [iso(r.at), r.cardId, r.lang, r.rating, ((r.after.due - r.at) / 86_400_000).toFixed(2), r.after.stability.toFixed(2), r.after.difficulty.toFixed(2), !r.before.memory]),
    ]),
  );
  files['saved-lines.csv'] = text(savedLinesCsv(snapshot, index));
  files['notes.csv'] = text(toCsv([['language', 'key', 'word', 'note', 'tags', 'created', 'updated'], ...notes.map((n) => [n.lang, n.key, n.word, n.text, n.tags.join(', '), iso(n.created), iso(n.updated)])]));

  const langs = [...new Set(cards.map((c) => c.lang))].sort();
  for (const lang of langs) {
    const subset = cards.filter((c) => c.lang === lang);
    const ids = new Set(subset.map((c) => c.id));
    const apkg = await buildApkg({ cards: subset, reviews: reviews.filter((r) => ids.has(r.cardId)), media: mediaById, notes: notesByWord, now: snapshot.created });
    files[`anki/${lang}.apkg`] = [apkg.bytes, { level: 0 }];
  }
  for (const [name, content] of Object.entries(extraFiles)) files[name] = typeof content === 'string' ? text(content) : [content, { level: 0 }]; // W34: other databases' parts (W52: the reader's books as files)
  files['README.txt'] = text(README(snapshot.created));

  return {
    bytes: zipSync(files, { level: 6 }),
    fileName: `mitaii-export-${day(snapshot.created)}.zip`,
    counts: { words: knowledge.length, events: events.length, cards: cards.length, reviews: reviews.length, notes: notes.length, media: media.length },
  };
}

type KnowledgeRow = Record<string, unknown> & { lang: string; key: string };

/** W51 (SUB-78): the saved lines of every language, with their media files when kept. */
function savedLinesCsv(snapshot: Snapshot, index: MediaIndexEntry[]): string {
  const lists = (snapshot.extras?.savedLines ?? {}) as Record<string, LineBookmark[]>;
  const byId = new Map(index.map((m) => [m.id, m]));
  const rows = Object.values(lists)
    .flat()
    .filter((b) => b && typeof b.text === 'string')
    .sort((a, b) => a.at - b.at);
  return toCsv([
    ['id', 'language', 'line', 'translation', 'source', 'source_url', 'start_seconds', 'end_seconds', 'saved', 'cards', 'picture', 'sound'],
    ...rows.map((b) => {
      const media = byId.get(momentId(b.id));
      return [b.id, b.lang, b.text, b.translation, b.source?.title, b.source?.url, b.source ? (b.source.startMs / 1000).toFixed(2) : '', b.source ? (b.source.endMs / 1000).toFixed(2) : '', iso(b.at), (b.cards ?? []).map((c) => c.cardId).join(' '), media?.frame, media?.audio];
    }),
  ]);
}

function wordsCsv(knowledge: KnowledgeRow[], notesByWord: Map<string, Note>): string {
  return toCsv([
    ['language', 'key', 'state', 'confirmed', 'exposures', 'glances', 'lookups', 'lapses', 'first_seen', 'last_seen', 'updated', 'note', 'tags'],
    ...knowledge.map((r) => {
      const note = notesByWord.get(`${r.lang}\t${r.key}`);
      return [r.lang, r.key, r.state as string, r.confirmed as boolean, r.exposures as number, r.glances as number, r.lookups as number, r.lapses as number, iso(r.firstSeen as number), iso(r.lastSeen as number), iso(r.updated as number), note?.text, note?.tags.join(', ')];
    }),
  ]);
}

/** The word table alone, for one language or all. */
export async function exportWordsCsv(lang?: string, at = Date.now()): Promise<ExportResult> {
  const db = await main();
  const tx = db.transaction(['knowledge', 'notes']);
  const [knowledge, notes] = await Promise.all([result(tx.objectStore('knowledge').getAll() as IDBRequest<KnowledgeRow[]>), result(tx.objectStore('notes').getAll() as IDBRequest<Note[]>)]);
  const rows = knowledge.filter((r) => !lang || r.lang === lang);
  return {
    bytes: new TextEncoder().encode(wordsCsv(rows, new Map(notes.map((n) => [`${n.lang}\t${n.key}`, n])))),
    fileName: `mitaii-words-${lang ? `${lang}-` : ''}${day(at)}.csv`,
    counts: { words: rows.length },
  };
}

export async function exportEverything(at = Date.now()): Promise<ExportResult> {
  // W34 (ACQ-21, SUB-68): the subtitle files chosen per title live in a database of their own.
  const subtitles = await exportSubtitleMemory().catch(() => undefined);
  // W52 (READ-21): the reader's books as files under reader/.
  const reader = await readerExportFiles().catch(() => ({}));
  return buildExport(await dumpMain({ media: true }, at), { ...(subtitles ? { 'subtitles.json': JSON.stringify(subtitles, null, 1) } : {}), ...reader });
}

/** Only the cards, for Anki: one language, or all of them in one package. */
export async function exportApkg(lang?: string, at = Date.now()): Promise<ExportResult> {
  const snapshot = await dumpMain({ media: true }, at);
  const cards = ((snapshot.stores.cards?.rows ?? []) as Card[]).filter((c) => !lang || c.lang === lang);
  const ids = new Set(cards.map((c) => c.id));
  const media = new Map(((snapshot.stores[MEDIA_STORE]?.rows ?? []) as SceneMedia[]).map((m) => [m.id, m]));
  const notes = new Map(((snapshot.stores.notes?.rows ?? []) as Note[]).map((n) => [`${n.lang}\t${n.key}`, n]));
  const reviews = ((snapshot.stores.reviews?.rows ?? []) as ReviewLogEntry[]).filter((r) => ids.has(r.cardId));
  const apkg = await buildApkg({ cards, reviews, media, notes, now: at });
  return { bytes: apkg.bytes, fileName: `mitaii-${lang ?? 'cards'}-${day(at)}.apkg`, counts: { cards: apkg.notes, reviews: apkg.reviews, media: apkg.mediaFiles } };
}

/** Reads a backup file: the JSON itself, or an export zip with its media folder. */
export function readBackupFile(bytes: Uint8Array): Snapshot {
  const isZip = bytes[0] === 0x50 && bytes[1] === 0x4b;
  if (!isZip) {
    let parsed: unknown;
    try {
      parsed = JSON.parse(new TextDecoder().decode(bytes));
    } catch {
      throw new SnapshotError('This file is not a mitaii backup.');
    }
    return asSnapshot(parsed);
  }
  let files: Record<string, Uint8Array>;
  try {
    files = unzipSync(bytes);
  } catch {
    throw new SnapshotError('This file is damaged or is not a mitaii export.');
  }
  const json = files['mitaii-backup.json'];
  if (!json) throw new SnapshotError('This zip is not a mitaii export: it has no mitaii-backup.json.');
  const snapshot = asSnapshot(JSON.parse(new TextDecoder().decode(json)));
  const indexFile = files['media/index.json'];
  if (indexFile) {
    const index = JSON.parse(new TextDecoder().decode(indexFile)) as MediaIndexEntry[];
    const rows: SceneMedia[] = index.map((entry) => {
      const record: SceneMedia = { id: entry.id, cardId: entry.cardId, ...(entry.frameSource && { frameSource: entry.frameSource }) };
      const frame = entry.frame && files[entry.frame];
      if (frame) record.data = dataUrl(frame, mimeOf(entry.frame!));
      const audio = entry.audio && files[entry.audio];
      if (audio && entry.clip) record.audio = { ...entry.clip, data: dataUrl(audio, entry.clip.mime) };
      const video = entry.video && files[entry.video];
      if (video && entry.videoDetails) {
        const { mime, lineStartMs, durationMs } = entry.videoDetails;
        Object.assign(record, { clipData: dataUrl(video, mime), clipMime: mime, clipBytes: video.length, clipLineStartMs: lineStartMs, clipDurationMs: durationMs });
      }
      const around = entry.around && files[entry.around];
      if (around && entry.aroundClip) record.aroundAudio = { ...entry.aroundClip, data: dataUrl(around, entry.aroundClip.mime) };
      return record;
    });
    snapshot.stores[MEDIA_STORE] = { rows };
  }
  // W52 (READ-21): the reader's books, from their files.
  return withReaderBooks(snapshot, readerBooksFromZip(files));
}

