/**
 * Downloads the manga page reader's models (catalog.ts) into the subtitle reader's store
 * (lib/ocr/store.ts) with the voices' fetch-and-checksum code (`fetchChecked`), from the manga page
 * itself: progress goes to the caller, the download can be cancelled, and files already stored (by an
 * earlier attempt, or by the subtitle reader) are not fetched again, so an interrupted download
 * resumes from the next file. The set is marked usable only once every file is stored and checked.
 *
 * W59: files larger than a part (8 MB: manga-ocr's encoder and decoder, PaddleOCR's recogniser) are
 * fetched in parts (fetch-parts.ts), so a stopped download goes on from the last part stored, not
 * from the start of the file.
 */
import { t } from '../../i18n/core.ts';
import { fetchChecked, hasVoiceAccess, type FetchTexts } from '../../tts/download.ts';
import { OCR_FETCH_TEXT } from '../download.ts';
import { commitOcrModel, deleteOcrBlobs, hasOcrBlob, readOcrBlob, removeOcrModel, storedOcrModels, writeOcrBlob } from '../store.ts';
import { mangaFiles, mangaModelSize, type MangaModelSet } from './catalog.ts';
import { fetchInParts, PART_BYTES, partKey, partKeys, type PartStore } from './fetch-parts.ts';

/** The parts of files being downloaded live in the same database as the files. */
export const OCR_PART_STORE: PartStore = { has: hasOcrBlob, read: readOcrBlob, write: writeOcrBlob, remove: deleteOcrBlobs };

/** Bytes of a file already stored: all of it, or the parts that arrived before an interruption. */
async function storedBytes(file: { sha256: string; size: number }): Promise<number> {
  if (await hasOcrBlob(file.sha256)) return file.size;
  if (file.size <= PART_BYTES) return 0;
  let n = 0;
  for (let i = 0; i * PART_BYTES < file.size; i++) if (await hasOcrBlob(partKey(file.sha256, i))) n += Math.min(PART_BYTES, file.size - i * PART_BYTES);
  return n;
}

export interface MangaInstallOptions {
  onProgress?: (done: number, total: number) => void;
  signal?: AbortSignal;
  fetch?: typeof fetch;
  /** Whether the Hugging Face host may be reached (default: the voices' permission check; the hosts are the same). */
  hasAccess?: () => Promise<boolean>;
  /** Texts of the errors (default: the subtitle reader's). */
  texts?: FetchTexts;
  /** Where parts of large files wait (default: the subtitle reader's database). */
  parts?: PartStore;
}

export interface MangaModelState {
  /** Every file is stored and checked. */
  ready: boolean;
  /** Bytes still to download. */
  missing: number;
}

export async function mangaModelState(set: MangaModelSet): Promise<MangaModelState> {
  if ((await storedOcrModels()).some((m) => m.id === set.files.id)) return { ready: true, missing: 0 };
  const files = mangaFiles(set);
  const stored = await Promise.all(files.map(storedBytes));
  return { ready: false, missing: files.reduce((n, f, i) => n + f.size - stored[i]!, 0) };
}

function abortError(signal: AbortSignal): Error {
  return signal.reason instanceof Error ? signal.reason : new DOMException('The download was cancelled', 'AbortError');
}

/** Downloads, checks and stores the set's missing files, then marks it usable. Rejects with a message for the learner. */
export async function installMangaModels(set: MangaModelSet, options: MangaInstallOptions = {}): Promise<void> {
  const { signal } = options;
  const total = mangaModelSize(set);
  if ((await storedOcrModels()).some((m) => m.id === set.files.id)) {
    options.onProgress?.(total, total);
    return;
  }
  const files = mangaFiles(set);
  const stored = await Promise.all(files.map((f) => hasOcrBlob(f.sha256)));
  if (!stored.every(Boolean) && !(await (options.hasAccess ?? hasVoiceAccess)())) throw new Error(t('ocr.error.noAccess'));
  const base = options.fetch ?? ((input: RequestInfo | URL, init?: RequestInit) => fetch(input, init));
  const fetchImpl = ((input: RequestInfo | URL, init?: RequestInit) => base(input, { ...init, signal })) as typeof fetch;
  let done = 0;
  for (const [i, file] of files.entries()) {
    if (signal?.aborted) throw abortError(signal);
    if (stored[i]) {
      done += file.size;
      options.onProgress?.(done, total);
      continue;
    }
    let bytes: Uint8Array;
    try {
      const onBytes = (n: number) => options.onProgress?.(Math.min(total, (done += n)), total);
      const texts = options.texts ?? OCR_FETCH_TEXT;
      bytes = file.size > PART_BYTES ? await fetchInParts(file, fetchImpl, options.parts ?? OCR_PART_STORE, onBytes, texts) : await fetchChecked(file, fetchImpl, onBytes, texts);
    } catch (error) {
      if (signal?.aborted) throw abortError(signal);
      throw error;
    }
    // a file that arrived whole is kept even when cancelled now: the next download starts after it
    try {
      await writeOcrBlob(file.sha256, bytes);
      if (file.size > PART_BYTES) await deleteOcrBlobs(partKeys(file));
    } catch (error) {
      console.error('[mitaii] storing a manga reader file', error);
      throw new Error(t('ocr.error.storage'));
    }
    if (signal?.aborted) throw abortError(signal);
  }
  await commitOcrModel(set.files);
  options.onProgress?.(total, total);
}

/** W59 (MANGA-18): forgets a set and its files (and the parts of a download that stopped), unless another set uses them. */
export async function removeMangaModels(set: MangaModelSet): Promise<void> {
  await removeOcrModel(set.files.id);
  await deleteOcrBlobs(mangaFiles(set).flatMap((f) => (f.size > PART_BYTES ? partKeys(f) : [])));
}
