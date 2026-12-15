/**
 * Downloads the subtitle reader's models (catalog.ts) with the voices' fetching and checksum code
 * (lib/tts/download.ts `fetchChecked`) into the reader's own store (store.ts). Runs in the
 * background; progress is kept in memory for `ocr:status`. Files stored before an interruption are
 * kept (each was checked before it was written), so the next attempt resumes from the next file.
 */
import { t } from '../i18n/core.ts';
import { fetchChecked, hasVoiceAccess, type FetchTexts } from '../tts/download.ts';
import { ocrModelSize, type OcrModelSet } from './catalog.ts';
import { commitOcrModel, hasOcrBlob, storedOcrModels, writeOcrBlob } from './store.ts';

export interface OcrProgress {
  state: 'idle' | 'downloading' | 'error';
  received: number;
  total: number;
  error?: string;
}

export const OCR_FETCH_TEXT: FetchTexts = {
  http: (status) => t('ocr.error.http', { status: String(status) }),
  get offline() {
    return t('ocr.error.offline');
  },
  checksum: (file) => t('ocr.error.checksum', { file }),
};

const progress = new Map<string, OcrProgress>();
const running = new Map<string, Promise<void>>();

export function ocrProgress(id: string): OcrProgress {
  return progress.get(id) ?? { state: 'idle', received: 0, total: 0 };
}

/** Checksums of files being downloaded now (Remove must not delete them). */
export function ocrDownloadingFiles(sets: readonly OcrModelSet[]): string[] {
  return sets.filter((s) => running.has(s.id)).flatMap((s) => s.files.map((f) => f.sha256));
}

/** For tests. */
export function forgetOcrDownloads(): void {
  progress.clear();
  running.clear();
}

export interface OcrInstallOptions {
  fetch?: typeof fetch;
  /** Whether the Hugging Face host may be reached (default: the voices' permission check; the hosts are the same). */
  hasAccess?: () => Promise<boolean>;
}

/** Downloads and stores a model set. A second call while one runs joins it. Rejects with a message for the learner. */
export function installOcrModel(set: OcrModelSet, options: OcrInstallOptions = {}): Promise<void> {
  const current = running.get(set.id);
  if (current) return current;
  const total = ocrModelSize(set);
  const state: OcrProgress = { state: 'downloading', received: 0, total };
  progress.set(set.id, state);
  const work = (async () => {
    if ((await storedOcrModels()).some((m) => m.id === set.id)) return;
    const stored = await Promise.all(set.files.map((f) => hasOcrBlob(f.sha256)));
    if (!stored.every(Boolean) && !(await (options.hasAccess ?? hasVoiceAccess)())) throw new Error(t('ocr.error.noAccess'));
    const fetchImpl = options.fetch ?? ((input: RequestInfo | URL, init?: RequestInit) => fetch(input, init));
    for (const [i, file] of set.files.entries()) {
      if (stored[i]) {
        state.received += file.size;
        continue;
      }
      const bytes = await fetchChecked(file, fetchImpl, (n) => (state.received = Math.min(total, state.received + n)), OCR_FETCH_TEXT);
      try {
        await writeOcrBlob(file.sha256, bytes);
      } catch (error) {
        console.error('[mitaii] storing a text reader file', error);
        throw new Error(t('ocr.error.storage'));
      }
    }
    await commitOcrModel(set);
  })();
  running.set(set.id, work);
  work.then(
    () => progress.delete(set.id),
    (error: unknown) => progress.set(set.id, { state: 'error', received: state.received, total, error: error instanceof Error ? error.message : String(error) }),
  );
  void work.finally(() => running.delete(set.id)).catch(() => {});
  return work;
}
