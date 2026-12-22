/**
 * DATA-05 (W74): pictures, sounds, clips and the texts of books in the sync.
 *
 * What a card's scene, a saved line or a book has is an item like any other (collections `media` and
 * `texts`), small, with each file named by the SHA-256 of its bytes. The files themselves are stored once
 * per content in the place, sent a few at a time after everything else, and fetched later than the items
 * that name them (`wants`). `blob` items say which files are there.
 *
 * - A size limit stops sending, it never takes a file away.
 * - A picture that is gone here while its scene is still here was given up for space on this browser: that is
 *   not a deletion. A deletion elsewhere does not take a picture whose scene is still here.
 * - Files nothing refers to are removed from the place after 30 days.
 */
import type { AudioClip } from '../capture/clip.ts';
import { isBlob, type SceneMedia } from '../capture/store.ts';
import type { Card } from '../cards.ts';
import { done, main, result } from '../db.ts';
import { blobBytes, frameBlob, hasStoredFrame, sha256 } from '../frames.ts';
import { dataUrl, fromDataUrl, mimeOf } from '../portability/anki-text.ts';
import { portableBook, readBook, type BookFile } from '../reader/backup.ts';
import { done as readerDone, getDoc, listDocs, readerDb, removeDoc } from '../reader/store.ts';
import { emptyReadingState, type ReaderDoc } from '../reader/types.ts';
import type { Found, Parts } from './collections.ts';
import { canonical } from './format.ts';
import type { FileRow, FileWhere } from './state.ts';

/** A file as items name it. */
export interface FileRef {
  sha: string;
  mime: string;
  size: number;
}

/** One file larger than this stays on its own browser. */
export const MAX_FILE_BYTES = 100 * 1024 * 1024;

export const fileOf = (value: unknown): FileRef | undefined => {
  const file = (value as { file?: Partial<FileRef> } | null | undefined)?.file;
  return typeof file?.sha === 'string' && /^[0-9a-f]{64}$/.test(file.sha) ? { sha: file.sha, mime: String(file.mime ?? ''), size: Number(file.size) || 0 } : undefined;
};

type MediaField = Extract<FileWhere, { kind: 'media' }>['field'];
const FIELDS: readonly MediaField[] = ['frame', 'audio', 'around', 'clip'];

/** The bytes of one of a row's files. */
async function bytesIn(row: SceneMedia, field: MediaField): Promise<{ bytes: Uint8Array; mime: string } | undefined> {
  if (field === 'frame') {
    const blob = frameBlob(row);
    return blob && { bytes: await blobBytes(blob), mime: blob.type };
  }
  if (field === 'clip') {
    if (isBlob(row.clip)) return { bytes: await blobBytes(row.clip), mime: row.clip.type };
    return typeof row.clipData === 'string' ? fromDataUrl(row.clipData) : undefined;
  }
  const clip = field === 'audio' ? row.audio : row.aroundAudio;
  return typeof clip?.data === 'string' ? fromDataUrl(clip.data) : undefined;
}

export interface MediaFound extends Found {
  files: FileRow[];
}

/** A row as parts with its files named. `known`: files whose hash was worked out before, by `<id>|<field>`. */
export async function splitMedia(row: SceneMedia, known: ReadonlyMap<string, FileRow>): Promise<MediaFound> {
  const parts: Parts = { '': { cardId: row.cardId, ...(row.at !== undefined && { at: row.at }) } };
  const files: FileRow[] = [];
  for (const field of FIELDS) {
    // A picture has its hash with it; a clip is never changed after it was made, so its size is enough.
    let ref: FileRef | undefined;
    if (field === 'frame' && isBlob(row.frame) && row.frameHash) ref = { sha: row.frameHash, mime: row.frame.type, size: row.frame.size };
    const before = known.get(`${row.id}|${field}`);
    if (field === 'clip' && isBlob(row.clip) && before?.size === row.clip.size) ref = { sha: before.sha, mime: row.clip.type, size: before.size };
    if (!ref) {
      const read = await bytesIn(row, field);
      if (!read) continue;
      ref = { sha: await sha256(read.bytes), mime: read.mime, size: read.bytes.length };
    }
    if (ref.size > MAX_FILE_BYTES) continue;
    files.push({ sha: ref.sha, size: ref.size, where: { kind: 'media', id: row.id, field } });
    if (field === 'frame') parts.frame = { file: ref, ...(row.frameSource && { source: row.frameSource }) };
    else if (field === 'clip') parts.clip = { file: ref, mime: row.clipMime, bytes: row.clipBytes, lineStartMs: row.clipLineStartMs, durationMs: row.clipDurationMs };
    else {
      const { data: _data, ...facts } = (field === 'audio' ? row.audio : row.aroundAudio) as AudioClip;
      parts[field] = { ...facts, file: ref };
    }
  }
  return { id: row.id, parts, files, ...(row.at !== undefined && { since: { '': row.at } }) };
}

/** A row with one of its parts as another device has it. */
function withPart(row: SceneMedia, name: string, value: unknown, bytes: Uint8Array | undefined): SceneMedia {
  const v = value as Record<string, unknown>;
  if (name === '') return { ...row, cardId: String(v.cardId ?? row.cardId), ...(v.at !== undefined && { at: Number(v.at) }) };
  const ref = fileOf(value);
  if (!ref || !bytes) return row;
  const blob = () => new Blob([bytes as Uint8Array<ArrayBuffer>], { type: ref.mime });
  if (name === 'frame') {
    const { data: _data, frameSource: _source, ...rest } = row;
    return { ...rest, frame: blob(), frameHash: ref.sha, ...(v.source !== undefined && { frameSource: v.source as SceneMedia['frameSource'] }) };
  }
  if (name === 'clip') {
    const { clipData: _data, ...rest } = row;
    const facts = { clipMime: v.mime, clipBytes: v.bytes, clipLineStartMs: v.lineStartMs, clipDurationMs: v.durationMs };
    return { ...rest, clip: blob(), ...Object.fromEntries(Object.entries(facts).filter(([, x]) => x !== undefined && x !== null)) } as SceneMedia;
  }
  const { file: _file, ...facts } = v;
  const clip = { ...facts, data: dataUrl(bytes, ref.mime) } as unknown as AudioClip;
  return name === 'audio' ? { ...row, audio: clip } : name === 'around' ? { ...row, aroundAudio: clip } : row;
}

function withoutPart(row: SceneMedia, name: string): SceneMedia {
  const next = { ...row };
  const fields: Record<string, (keyof SceneMedia)[]> = { frame: ['frame', 'frameHash', 'data', 'frameSource'], audio: ['audio'], around: ['aroundAudio'], clip: ['clip', 'clipData', 'clipMime', 'clipBytes', 'clipLineStartMs', 'clipDurationMs'] };
  for (const f of fields[name] ?? []) delete next[f];
  return next;
}

export async function mediaIds(): Promise<string[]> {
  return (await result((await main()).transaction('media').objectStore('media').getAllKeys())) as string[];
}

export async function mediaRows(ids: Iterable<string>): Promise<SceneMedia[]> {
  const store = (await main()).transaction('media').objectStore('media');
  const found = await Promise.all([...ids].map((id) => result(store.get(id) as IDBRequest<SceneMedia | undefined>)));
  return found.filter((r): r is SceneMedia => Boolean(r));
}

/** What a media row belongs to and is still here: the ids of every card's scenes, and of saved lines as `moment:<id>`. */
export async function ownersHere(lines: Iterable<string>): Promise<Set<string>> {
  const cards = (await result((await main()).transaction('cards').objectStore('cards').getAll())) as Card[];
  return new Set([...cards.flatMap((c) => c.scenes.map((s) => s.id)), ...[...lines].map((id) => `moment:${id}`)]);
}

/** Changes one row in one step: parts put in (with their bytes), parts taken out; `undefined`: the row goes. */
export async function editMedia(id: string, change: { put?: { name: string; value: unknown; bytes?: Uint8Array }[]; drop?: string[] } | undefined): Promise<void> {
  const tx = (await main()).transaction('media', 'readwrite');
  const store = tx.objectStore('media');
  if (!change) store.delete(id);
  else {
    const req = store.get(id) as IDBRequest<SceneMedia | undefined>;
    req.onsuccess = () => {
      const base = change.put?.find((p) => p.name === '')?.value as { cardId?: string } | undefined;
      let row: SceneMedia = req.result ?? { id, cardId: base?.cardId ?? '' };
      for (const p of change.put ?? []) row = withPart(row, p.name, p.value, p.bytes);
      for (const name of change.drop ?? []) row = withoutPart(row, name);
      if (hasStoredFrame(row) || row.audio || row.aroundAudio || row.clip || row.clipData) store.put(row);
    };
  }
  await done(tx);
}

// ------------------------------------------------------------------ books and texts

interface BookContent {
  chapters: string[];
  files: { path: string; type: string; data?: string }[];
}

/** A text's content as one file: the same content always gives the same bytes. */
export async function textBytes(doc: string): Promise<Uint8Array> {
  const { readerBook } = await portableBook(await readBook(doc));
  const files = readerBook.files.map(({ path, type, data }: BookFile) => ({ path, type, data })).sort((a, b) => (a.path < b.path ? -1 : 1));
  return new TextEncoder().encode(canonical({ chapters: readerBook.chapters, files } satisfies BookContent));
}

/** The texts here, with their content named; one whose content did not change is not read again. */
export async function* splitTexts(known: readonly FileRow[], ids?: ReadonlySet<string>): AsyncGenerator<MediaFound> {
  const shas = new Map(known.flatMap((f) => (f.where.kind === 'text' ? [[`${f.where.doc}|${f.where.edited}`, f] as const] : [])));
  for (const doc of await listDocs()) {
    if (ids && !ids.has(doc.id)) continue;
    const edited = doc.edited ?? 0;
    let file = shas.get(`${doc.id}|${edited}`);
    if (!file) {
      const bytes = await textBytes(doc.id);
      if (bytes.length > MAX_FILE_BYTES) continue;
      file = { sha: await sha256(bytes), size: bytes.length, where: { kind: 'text', doc: doc.id, edited } };
    }
    const { opened, ...facts } = doc;
    yield { id: doc.id, parts: { '': facts, opened, content: { file: { sha: file.sha, mime: 'application/json', size: file.size } } }, files: [file], when: { opened }, since: { '': doc.edited ?? doc.created, content: doc.edited ?? doc.created } };
  }
}

/** Puts a text here as another device has it; without `bytes` only its facts change. */
export async function writeText(id: string, parts: Parts, bytes: Uint8Array | undefined): Promise<void> {
  const here = await getDoc(id);
  if (!here && !bytes) return;
  const doc = { ...(parts[''] as ReaderDoc), opened: Math.max(Number(parts.opened) || 0, here?.opened ?? 0), id };
  const content = bytes && (JSON.parse(new TextDecoder().decode(bytes)) as BookContent);
  const files = content?.files.map((f) => {
    const read = f.data ? fromDataUrl(f.data) : undefined;
    return read && { doc: id, path: f.path, blob: new Blob([read.bytes as Uint8Array<ArrayBuffer>], { type: f.type || read.mime || mimeOf(f.path) }) };
  });
  const tx = (await readerDb()).transaction(['docs', 'chapters', 'files', 'reading', 'analysis'], 'readwrite');
  tx.objectStore('docs').put(doc);
  if (content) {
    tx.objectStore('chapters').delete(IDBKeyRange.bound([id, -Infinity], [id, Infinity]));
    tx.objectStore('files').delete(IDBKeyRange.bound([id, ''], [id, '￿']));
    tx.objectStore('analysis').delete(id);
    content.chapters.forEach((html, index) => tx.objectStore('chapters').put({ doc: id, index, html }));
    for (const f of files!) if (f) tx.objectStore('files').put(f);
    const reading = tx.objectStore('reading').get(id);
    reading.onsuccess = () => {
      if (!reading.result) tx.objectStore('reading').put(emptyReadingState(id));
    };
  }
  await readerDone(tx);
}

export const removeText = (id: string): Promise<void> => removeDoc(id);

// ------------------------------------------------------------------ files by content

/** A file's bytes from where it is in this browser; undefined when it is not there (any more). */
export async function readFile(row: FileRow): Promise<Uint8Array | undefined> {
  let bytes: Uint8Array | undefined;
  if (row.where.kind === 'text') {
    const doc = await getDoc(row.where.doc);
    if (!doc || (doc.edited ?? 0) !== row.where.edited) return undefined;
    bytes = await textBytes(row.where.doc);
  } else {
    const [media] = await mediaRows([row.where.id]);
    bytes = media && (await bytesIn(media, row.where.field))?.bytes;
  }
  // A picture replaced since: what was asked for is not here.
  return bytes && (await sha256(bytes)) === row.sha ? bytes : undefined;
}
