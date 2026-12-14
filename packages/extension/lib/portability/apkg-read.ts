/**
 * Reads an Anki package (.apkg) into plain data: note types and their fields, decks, notes,
 * cards with their scheduling, the review log, and the media files.
 *
 * Package versions, from Anki's own reader (rslib/src/import_export/package/meta.rs):
 * - a `meta` file (protobuf) gives the version; without it, `collection.anki21` means version 2
 *   and otherwise `collection.anki2` holds the collection (version 1);
 * - version 3 (Anki 2.1.50 and later, the default export) stores `collection.anki21b`, the media
 *   list and every media file zstd-compressed, and the media list as protobuf; the
 *   `collection.anki2` beside it is a placeholder telling old versions to update;
 * - versions 1 and 2 store plain SQLite and a JSON media list (`{"0": "name.jpg"}`).
 *
 * Collections of schema 11 keep note types and decks as JSON in the `col` table; schema 18 has
 * tables for them, whose names use Anki's own `unicase` collation. sql.js cannot register a
 * collation, so the schema is switched to SQLite's NOCASE before anything is read (only for
 * reading this in-memory copy; nothing is written back).
 */
import { unzipSync } from 'fflate';
import { decompress } from 'fzstd';
import { readMediaEntries, readPackageVersion } from './protobuf.ts';
import { rows, sqlite, tableNames, type Database } from './sqlite.ts';

export interface AnkiNotetype {
  id: number;
  name: string;
  fields: string[];
}

export interface AnkiNote {
  id: number;
  guid: string;
  notetypeId: number;
  fields: string[];
  tags: string[];
}

export interface AnkiCard {
  id: number;
  noteId: number;
  deckId: number;
  /** Template (or cloze number) this card shows. */
  ord: number;
  /** 0 new, 1 learning, 2 review, 3 relearning. */
  type: number;
  /** -1 suspended, -2/-3 buried, 0 new, 1 learning, 2 review, 3 learning across days, 4 preview. */
  queue: number;
  /** New: position. Review and day-learning: days since the collection was created. Learning: epoch seconds. */
  due: number;
  /** Days; negative values are seconds (learning steps). */
  ivl: number;
  /** Ease in permille (2500 = 250 %). */
  factor: number;
  reps: number;
  lapses: number;
  /** For a card in a filtered deck: its home deck and due. */
  odid: number;
  odue: number;
}

export interface AnkiReview {
  /** Epoch milliseconds of the answer. */
  id: number;
  cardId: number;
  /** 1 again, 2 hard, 3 good, 4 easy; 0 for manual changes. With the old scheduler, learning answers are 1 again, 2 good, 3 easy. */
  ease: number;
  ivl: number;
  lastIvl: number;
  factor: number;
  /** Milliseconds spent answering. */
  time: number;
  /** 0 learn, 1 review, 2 relearn, 3 filtered, 4 manual, 5 rescheduled. */
  type: number;
}

export interface AnkiCollection {
  packageVersion: number;
  schema: number;
  /** When the collection was created (epoch seconds): the day review due dates count from. */
  created: number;
  /** 1 for the old scheduler, 2 for v2 and v3. */
  schedulerVersion: number;
  notetypes: Map<number, AnkiNotetype>;
  /** Deck names with `::` between levels. */
  decks: Map<number, string>;
  notes: AnkiNote[];
  cards: AnkiCard[];
  revlog: AnkiReview[];
  /** Media file names in the package. */
  mediaNames: string[];
  /** Reads media files by name; names not in the package are absent. */
  readMedia(names: Iterable<string>): Map<string, Uint8Array>;
}

export class AnkiImportError extends Error {}

const FIELD_SEPARATOR = '\x1f';

function unzip(bytes: Uint8Array, names: Set<string>): Record<string, Uint8Array> {
  return unzipSync(bytes, { filter: (file) => names.has(file.name) });
}

function listZip(bytes: Uint8Array): Set<string> {
  const names = new Set<string>();
  // The filter sees every entry; returning false skips decompressing it.
  unzipSync(bytes, {
    filter: (file) => {
      names.add(file.name);
      return false;
    },
  });
  return names;
}

const isZip = (bytes: Uint8Array) => bytes[0] === 0x50 && bytes[1] === 0x4b;
const isZstd = (bytes: Uint8Array) => bytes[0] === 0x28 && bytes[1] === 0xb5 && bytes[2] === 0x2f && bytes[3] === 0xfd;

/** Opens an Anki collection's SQLite bytes, able to read schema 18's `unicase` columns. */
export async function openCollection(bytes: Uint8Array): Promise<Database> {
  const SQL = await sqlite();
  const db = new SQL.Database(bytes);
  const custom = rows<{ n: number }>(db, "SELECT count(*) AS n FROM sqlite_master WHERE sql LIKE '%unicase%'")[0]?.n ?? 0;
  if (!custom) return db;
  db.run('PRAGMA writable_schema = ON');
  db.run("UPDATE sqlite_master SET sql = replace(sql, 'COLLATE unicase', 'COLLATE NOCASE') WHERE sql LIKE '%unicase%'");
  db.run('PRAGMA writable_schema = OFF');
  const patched = db.export();
  db.close();
  return new SQL.Database(patched);
}

function jsonColumn<T>(db: Database, column: string): T | undefined {
  try {
    const value = rows<Record<string, string>>(db, `SELECT ${column} AS v FROM col LIMIT 1`)[0]?.v;
    return value ? (JSON.parse(value) as T) : undefined;
  } catch {
    return undefined;
  }
}

export function readCollection(db: Database): Omit<AnkiCollection, 'packageVersion' | 'mediaNames' | 'readMedia'> {
  const tables = tableNames(db);
  if (!tables.has('notes') || !tables.has('cards') || !tables.has('col')) throw new AnkiImportError('This file has no Anki collection in it.');
  const col = rows<{ crt: number; ver: number }>(db, 'SELECT crt, ver FROM col LIMIT 1')[0];
  const schema = col?.ver ?? 11;

  const notetypes = new Map<number, AnkiNotetype>();
  const decks = new Map<number, string>();
  let schedulerVersion = 2;
  if (tables.has('notetypes') && tables.has('fields')) {
    for (const nt of rows<{ id: number; name: string }>(db, 'SELECT id, name FROM notetypes')) notetypes.set(nt.id, { id: nt.id, name: nt.name, fields: [] });
    for (const f of rows<{ ntid: number; ord: number; name: string }>(db, 'SELECT ntid, ord, name FROM fields ORDER BY ntid, ord')) notetypes.get(f.ntid)?.fields.push(f.name);
    for (const d of rows<{ id: number; name: string }>(db, 'SELECT id, name FROM decks')) decks.set(d.id, d.name.split(FIELD_SEPARATOR).join('::'));
    if (tables.has('config')) {
      const raw = rows<{ val: Uint8Array | string }>(db, "SELECT val FROM config WHERE KEY = 'schedVer'")[0]?.val;
      const text = raw instanceof Uint8Array ? new TextDecoder().decode(raw) : raw;
      if (text) schedulerVersion = Number(text) || 2;
    }
  } else {
    const models = jsonColumn<Record<string, { id: number | string; name: string; flds: { name: string; ord: number }[] }>>(db, 'models') ?? {};
    for (const m of Object.values(models)) {
      const id = Number(m.id);
      notetypes.set(id, { id, name: m.name, fields: [...m.flds].sort((a, b) => a.ord - b.ord).map((f) => f.name) });
    }
    const deckJson = jsonColumn<Record<string, { id: number | string; name: string }>>(db, 'decks') ?? {};
    for (const d of Object.values(deckJson)) decks.set(Number(d.id), d.name);
    schedulerVersion = jsonColumn<{ schedVer?: number }>(db, 'conf')?.schedVer ?? 1;
  }

  const notes = rows<{ id: number; guid: string; mid: number; tags: string; flds: string }>(db, 'SELECT id, guid, mid, tags, flds FROM notes ORDER BY id').map((n) => ({
    id: n.id,
    guid: n.guid,
    notetypeId: n.mid,
    fields: n.flds.split(FIELD_SEPARATOR),
    tags: n.tags.split(/\s+/).filter(Boolean),
  }));
  const cards = rows<AnkiCard>(db, 'SELECT id, nid AS noteId, did AS deckId, ord, type, queue, due, ivl, factor, reps, lapses, odid, odue FROM cards ORDER BY id');
  const revlog = tables.has('revlog') ? rows<AnkiReview>(db, 'SELECT id, cid AS cardId, ease, ivl, lastIvl, factor, time, type FROM revlog ORDER BY id') : [];
  return { schema, created: col?.crt ?? 0, schedulerVersion, notetypes, decks, notes, cards, revlog };
}

/** Reads a whole .apkg (or a bare .anki2/.anki21 collection file). */
export async function readApkg(bytes: Uint8Array): Promise<AnkiCollection> {
  if (!isZip(bytes)) {
    // A collection file on its own (collection.anki2 copied out of Anki's profile folder).
    const db = await openCollection(isZstd(bytes) ? decompress(bytes) : bytes);
    try {
      return { ...readCollection(db), packageVersion: 0, mediaNames: [], readMedia: () => new Map() };
    } finally {
      db.close();
    }
  }
  let names: Set<string>;
  try {
    names = listZip(bytes);
  } catch {
    throw new AnkiImportError('This file is damaged or is not an Anki package.');
  }
  const head = unzip(bytes, new Set(['meta', 'media']));
  let version = head.meta ? readPackageVersion(head.meta) : names.has('collection.anki21') ? 2 : 1;
  if (version === 0 || version > 3) throw new AnkiImportError('This Anki package was made by a newer Anki than mitaii can read. In Anki, export it again with "Support older Anki versions" ticked.');
  const file = version === 3 ? 'collection.anki21b' : version === 2 ? 'collection.anki21' : 'collection.anki2';
  if (!names.has(file)) {
    if (names.has('collection.anki2')) version = 1;
    else throw new AnkiImportError('This file has no Anki collection in it.');
  }
  const zstd = version === 3;
  const raw = unzip(bytes, new Set([version === 1 ? 'collection.anki2' : file]))[version === 1 ? 'collection.anki2' : file]!;
  const db = await openCollection(zstd ? decompress(raw) : raw);
  let collection: ReturnType<typeof readCollection>;
  try {
    collection = readCollection(db);
  } finally {
    db.close();
  }

  // Media list: name -> file name inside the zip.
  const media = new Map<string, string>();
  if (head.media?.length) {
    if (zstd) {
      for (const entry of readMediaEntries(decompress(head.media))) if (entry.name) media.set(entry.name, entry.zipName);
    } else {
      try {
        const map = JSON.parse(new TextDecoder().decode(head.media)) as Record<string, string>;
        for (const [zipName, name] of Object.entries(map)) media.set(name, zipName);
      } catch {
        // A damaged media list loses the media, not the cards.
      }
    }
  }
  return {
    ...collection,
    packageVersion: version,
    mediaNames: [...media.keys()],
    readMedia(wanted) {
      const byZip = new Map<string, string>();
      for (const name of wanted) {
        const zipName = media.get(name);
        if (zipName !== undefined && names.has(zipName)) byZip.set(zipName, name);
      }
      const out = new Map<string, Uint8Array>();
      if (!byZip.size) return out;
      for (const [zipName, data] of Object.entries(unzip(bytes, new Set(byZip.keys())))) {
        out.set(byZip.get(zipName)!, zstd && isZstd(data) ? decompress(data) : data);
      }
      return out;
    },
  };
}
