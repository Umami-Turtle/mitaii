/**
 * MINE-25: video frames stored as files.
 *
 * A scene's frame used to be a JPEG data URL (`data`) inside its `media` record: text a third
 * larger than the picture, read whole with every record. It is now a `Blob` (`frame`), which both
 * browsers keep as a file next to the database, with the SHA-256 of its bytes (`frameHash`).
 *
 * Old records are moved by `migrateFrames`, a batch at a time. It runs once and resumes after an
 * interruption: the records themselves say what is left (a record with `data` is not moved yet).
 * A frame's old copy is dropped only after the new one has been read back and its hash matched
 * both the old copy's and the one written; a frame that does not match keeps its old copy. Every
 * frame present before is counted again at the end.
 *
 * Readers take either form (`frameBlob`, `frameDataUrl`), so a restored backup or an import that
 * still holds data URLs works at once and is moved afterwards. Snapshots, exports and backup
 * downloads use data URLs, as before (`portableMediaRows`), so files made by this version still
 * open in older ones.
 */
import { browser } from 'wxt/browser';
import { done, main, result } from './db.ts';
import { dataUrl, fromDataUrl } from './portability/anki-text.ts';

export const MEDIA_STORE = 'media';
/** `storage.local` key of the migration's state. */
export const FRAMES_KEY = 'framesMigration';
/** Records read and moved per transaction. */
const BATCH = 25;

/** The frame fields of a `media` record (see capture/store.ts for the rest). */
export interface FrameFields {
  id: string;
  cardId?: string;
  /** The frame as a file. */
  frame?: Blob;
  /** SHA-256 of the frame's bytes, hex. */
  frameHash?: string;
  /** The frame as a data URL: records written before MINE-25, and snapshots. */
  data?: string;
}

export interface FramesState {
  /** False while records may still hold data URLs (a restore or an import wrote some). */
  done: boolean;
  at?: number;
  report?: FramesReport;
}

export interface FramesReport {
  /** Records with a frame, before the run. */
  before: number;
  /** Records with a frame, after it: never fewer than `before`. */
  after: number;
  /** Frames moved to files and checked. */
  moved: number;
  /** Frames whose file did not match: they keep their data URL. */
  failed: number;
  /** Data URLs that could not be read at all: left as they are. */
  unreadable: number;
  /** Characters of data URL freed, and bytes of the files that replaced them. */
  textBefore: number;
  bytesAfter: number;
  /** Frames there before and gone after, though their scene still exists: always empty. */
  lost: string[];
}

const isBlob = (value: unknown): value is Blob => typeof value === 'object' && value !== null && typeof (value as Blob).size === 'number' && typeof (value as Blob).type === 'string' && typeof (value as Blob).slice === 'function';

export async function blobBytes(blob: Blob): Promise<Uint8Array> {
  if (typeof blob.arrayBuffer === 'function') return new Uint8Array(await blob.arrayBuffer());
  return new Uint8Array(await new Response(blob).arrayBuffer());
}

export async function sha256(bytes: Uint8Array): Promise<string> {
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes as Uint8Array<ArrayBuffer>));
  return Array.from(digest, (b) => b.toString(16).padStart(2, '0')).join('');
}

/** Whether a record holds a frame, in either form. */
export function hasStoredFrame(row: Partial<FrameFields> | undefined): boolean {
  return Boolean(row && (isBlob(row.frame) || typeof row.data === 'string'));
}

/** The bytes of a data URL; undefined when it is not one (or its base64 is broken). */
function decode(url: string): { bytes: Uint8Array; mime: string } | undefined {
  try {
    return fromDataUrl(url);
  } catch {
    return undefined;
  }
}

/** The record's frame as a file, from whichever form it holds. */
export function frameBlob(row: Partial<FrameFields> | undefined): Blob | undefined {
  if (!row) return undefined;
  if (isBlob(row.frame)) return row.frame;
  const parsed = typeof row.data === 'string' ? decode(row.data) : undefined;
  return parsed ? new Blob([parsed.bytes as Uint8Array<ArrayBuffer>], { type: parsed.mime }) : undefined;
}

/** The record's frame as a data URL (for messages, which cannot carry files in Chromium). */
export async function frameDataUrl(row: Partial<FrameFields> | undefined): Promise<string | undefined> {
  if (!row) return undefined;
  if (isBlob(row.frame)) return dataUrl(await blobBytes(row.frame), row.frame.type || 'image/jpeg');
  return typeof row.data === 'string' ? row.data : undefined;
}

/** A frame as written by this version: a file and its hash. */
export async function frameFields(source: string | Blob): Promise<Pick<FrameFields, 'frame' | 'frameHash'> | undefined> {
  if (isBlob(source)) return { frame: source, frameHash: await sha256(await blobBytes(source)) };
  const parsed = decode(source);
  if (!parsed) return undefined;
  return { frame: new Blob([parsed.bytes as Uint8Array<ArrayBuffer>], { type: parsed.mime }), frameHash: await sha256(parsed.bytes) };
}

/**
 * Records as snapshots hold them: the frame as a data URL in `data`, without the file and its
 * hash, so a backup or export reads the same in every version.
 */
export async function portableMediaRows<T>(rows: T[]): Promise<T[]> {
  const out: T[] = [];
  for (const row of rows) {
    const r = row as Partial<FrameFields>;
    if (!r || !isBlob(r.frame)) {
      out.push(row);
      continue;
    }
    const { frame: _frame, frameHash: _hash, ...rest } = r;
    out.push({ ...rest, data: await frameDataUrl(r) } as T);
  }
  return out;
}

// ------------------------------------------------------------------- migration

/** Where the move stands; undefined before its first run. */
export async function loadState(): Promise<FramesState | undefined> {
  try {
    return (await browser.storage.local.get(FRAMES_KEY))[FRAMES_KEY] as FramesState | undefined;
  } catch {
    return undefined;
  }
}

async function saveState(state: FramesState): Promise<void> {
  try {
    await browser.storage.local.set({ [FRAMES_KEY]: state });
  } catch {
    // Without extension storage (tests, a page being closed) the records still say what is left.
  }
}

let running: Promise<FramesReport> | undefined;

/**
 * Move every frame still held as a data URL into a file. Safe to call at any time and from
 * several places: one run at a time per page, and records are checked again before each write.
 */
export function migrateFrames(): Promise<FramesReport> {
  running ??= run().finally(() => {
    running = undefined;
  });
  return running;
}

/** At start-up: move the frames unless an earlier run finished and nothing came in since. */
export async function migrateFramesIfNeeded(): Promise<FramesReport | undefined> {
  const state = await loadState();
  if (state?.done) return undefined;
  return migrateFrames();
}

/**
 * Records with data URLs were just written (a restore, an import): note that they need moving,
 * so an interrupted page leaves the work to the next start, and move them now.
 */
export async function framesWritten(): Promise<void> {
  const state = await loadState();
  await saveState({ ...state, done: false });
  void migrateFrames().catch(() => {});
}

interface Pending {
  id: string;
  data: string;
  fields: Pick<FrameFields, 'frame' | 'frameHash'>;
}

async function run(): Promise<FramesReport> {
  const db = await main();
  const report: FramesReport = { before: 0, after: 0, moved: 0, failed: 0, unreadable: 0, textBefore: 0, bytesAfter: 0, lost: [] };
  /** Record id to card id, for every record holding a frame. */
  const withFrame = new Map<string, string | undefined>();
  let last: IDBValidKey | undefined;
  for (;;) {
    const range = last === undefined ? undefined : IDBKeyRange.lowerBound(last, true);
    const rows = (await result(db.transaction(MEDIA_STORE).objectStore(MEDIA_STORE).getAll(range, BATCH))) as FrameFields[];
    if (!rows.length) break;
    last = rows.at(-1)!.id;
    const pending: Pending[] = [];
    for (const row of rows) {
      if (!hasStoredFrame(row)) continue;
      withFrame.set(row.id, row.cardId);
      if (typeof row.data !== 'string') continue;
      const fields = await frameFields(row.data);
      if (!fields) {
        report.unreadable++;
        continue;
      }
      pending.push({ id: row.id, data: row.data, fields });
    }
    if (pending.length) await moveBatch(db, pending, report);
  }
  report.before = withFrame.size;
  // Count again: every frame there before must still be there, in one form or the other.
  last = undefined;
  for (;;) {
    const range = last === undefined ? undefined : IDBKeyRange.lowerBound(last, true);
    const rows = (await result(db.transaction(MEDIA_STORE).objectStore(MEDIA_STORE).getAll(range, BATCH * 4))) as FrameFields[];
    if (!rows.length) break;
    last = rows.at(-1)!.id;
    for (const row of rows) {
      if (!hasStoredFrame(row)) continue;
      report.after++;
      withFrame.delete(row.id);
    }
  }
  // A frame whose scene was removed while the run went on is not a loss.
  report.lost = await stillReferenced(db, withFrame);
  // Something is wrong if a frame went missing: the next start looks again.
  await saveState({ done: report.lost.length === 0, at: Date.now(), report });
  return report;
}

/** Of these records, the ones whose scene still exists and says it has a frame. */
async function stillReferenced(db: IDBDatabase, records: Map<string, string | undefined>): Promise<string[]> {
  if (!records.size) return [];
  const tx = db.transaction('cards');
  const out: string[] = [];
  for (const [id, cardId] of records) {
    const card = (await result(tx.objectStore('cards').get(cardId ?? id.slice(0, id.lastIndexOf('#'))))) as { scenes?: { id: string; hasFrame?: boolean }[] } | undefined;
    if (card?.scenes?.some((s) => s.id === id && s.hasFrame)) out.push(id);
  }
  return out;
}

async function moveBatch(db: IDBDatabase, pending: Pending[], report: FramesReport): Promise<void> {
  // 1. Write the file next to the old copy, if the record has not changed since it was read.
  let tx = db.transaction(MEDIA_STORE, 'readwrite');
  let store = tx.objectStore(MEDIA_STORE);
  const written: Pending[] = [];
  for (const p of pending) {
    const row = (await result(store.get(p.id))) as FrameFields | undefined;
    if (row?.data !== p.data) continue;
    store.put({ ...row, ...p.fields });
    written.push(p);
  }
  await done(tx);

  // 2. Read the files back and check them against the old copy and the hash written.
  const rows = await Promise.all(written.map((p) => result(db.transaction(MEDIA_STORE).objectStore(MEDIA_STORE).get(p.id)) as Promise<FrameFields | undefined>));
  const checked = new Map<string, boolean>();
  for (const [i, p] of written.entries()) {
    const row = rows[i];
    if (!row || !isBlob(row.frame) || row.data !== p.data) continue;
    const back = await sha256(await blobBytes(row.frame));
    const original = decode(p.data);
    const ok = Boolean(original) && back === row.frameHash && back === (await sha256(original!.bytes)) && row.frame.size === original!.bytes.length;
    checked.set(p.id, ok);
  }

  // 3. Drop the old copy of each good frame; take the file away again from a bad one.
  tx = db.transaction(MEDIA_STORE, 'readwrite');
  store = tx.objectStore(MEDIA_STORE);
  for (const p of written) {
    const ok = checked.get(p.id);
    if (ok === undefined) continue;
    const row = (await result(store.get(p.id))) as FrameFields | undefined;
    if (!row || row.data !== p.data) continue;
    if (ok) {
      const { data: _data, ...rest } = row;
      store.put(rest);
      report.moved++;
      report.textBefore += p.data.length;
      report.bytesAfter += row.frame?.size ?? 0;
    } else {
      const { frame: _frame, frameHash: _hash, ...rest } = row;
      store.put(rest);
      report.failed++;
    }
  }
  await done(tx);
}
