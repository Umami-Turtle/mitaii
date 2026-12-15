/**
 * Downloads a built-in voice (lib/tts/catalog.ts) from its upstream host, checks every file against
 * its pinned SHA-256 and stores it (store.ts). Runs in the background, like language packs; progress
 * (in bytes) is kept in memory for `tts:status`.
 */
import { browser } from 'wxt/browser';
import { t } from '../i18n/core.ts';
import { VOICE_ORIGINS, voiceById, voiceFor, voiceSize, type VoiceFile, type VoiceInfo } from './catalog.ts';
import { commitVoice, downloadedVoices, hasVoiceBlob, useVoice, writeVoiceBlob } from './store.ts';
import { termsAccepted } from './terms.ts';

export type VoiceInstallState = 'idle' | 'downloading' | 'error';

export interface VoiceProgress {
  state: VoiceInstallState;
  received: number;
  total: number;
  error?: string;
  /** The voice the download (or its error) is about: a language can offer several. */
  voiceId?: string;
}

/** Why a download failed, in the interface language. */
export const DOWNLOAD_TEXT = {
  http: (status: number) => t('tts.error.http', { status: String(status) }),
  get offline() {
    return t('tts.error.offline');
  },
  checksum: (file: string) => t('tts.error.checksum', { file }),
  get noAccess() {
    return t('tts.error.noAccess');
  },
  get unknownLanguage() {
    return t('tts.error.unknownLanguage');
  },
  /** `tts:use` for a voice whose files are not all stored. */
  get notDownloaded() {
    return t('tts.error.notDownloaded');
  },
  /** IndexedDB refused the file: quota, or a full disk (Chromium: "Failed to write blobs (IOError)"). */
  get storage() {
    return t('tts.error.storage');
  },
  /** The voice has use terms (catalog `terms`) the learner has not accepted. */
  get terms() {
    return t('voiceTerms.error');
  },
};

const progress = new Map<string, VoiceProgress>();
const running = new Map<string, Promise<void>>();
/** The voice each running download is fetching, by language. */
const fetching = new Map<string, VoiceInfo>();

const IDLE: VoiceProgress = { state: 'idle', received: 0, total: 0 };

/**
 * A language's download state; with `voiceId`, only when it is about that voice (an error left by
 * one voice of a language is not shown on another).
 */
export function voiceProgress(lang: string, voiceId?: string): VoiceProgress {
  const current = progress.get(lang);
  if (!current || (voiceId && current.voiceId && current.voiceId !== voiceId)) return { ...IDLE };
  return current;
}

/** Forgets a language's failed download, once one of its voices is usable (installed or removed). */
export function clearVoiceError(lang: string): void {
  if (progress.get(lang)?.state === 'error') progress.delete(lang);
}

/** For tests. */
export function forgetVoiceDownloads(): void {
  progress.clear();
  running.clear();
  fetching.clear();
}

/** Checksums of the files of downloads running now: removing another voice must not delete them. */
export function downloadingFiles(): string[] {
  return [...fetching.values()].flatMap((v) => v.files.map((f) => f.sha256));
}

export async function hasVoiceAccess(): Promise<boolean> {
  try {
    return await browser.permissions.contains({ origins: VOICE_ORIGINS });
  } catch {
    return false;
  }
}

/** Asks for the voice host. Browsers show the prompt only from a click: pages call it in the click handler. */
export function requestVoiceAccess(): Promise<boolean> {
  return browser.permissions.request({ origins: VOICE_ORIGINS });
}

export async function sha256Hex(bytes: Uint8Array): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', bytes as Uint8Array<ArrayBuffer>);
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

/** Reads a response's body, counting bytes as they arrive. */
async function readBody(res: Response, size: number, onBytes: (n: number) => void): Promise<Uint8Array> {
  const reader = res.body?.getReader();
  if (!reader) {
    const all = new Uint8Array(await res.arrayBuffer());
    onBytes(all.length);
    return all;
  }
  let buffer = new Uint8Array(size);
  let length = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    if (length + value.length > buffer.length) {
      const bigger = new Uint8Array(Math.max(buffer.length * 2, length + value.length));
      bigger.set(buffer.subarray(0, length));
      buffer = bigger;
    }
    buffer.set(value, length);
    length += value.length;
    onBytes(value.length);
  }
  return buffer.subarray(0, length);
}

/** Failure texts of `fetchChecked`: the voices' by default; the subtitle reader passes its own (lib/ocr/download.ts). */
export interface FetchTexts {
  http: (status: number) => string;
  readonly offline: string;
  checksum: (file: string) => string;
}

/**
 * Fetches one pinned file, counting bytes as they arrive, and checks its size and SHA-256. Shared by
 * the voices and the subtitle reader's models (W31). Rejects with a message for the learner.
 */
export async function fetchChecked(file: { url: string; sha256: string; size: number }, fetchImpl: typeof fetch, onBytes: (n: number) => void, text: FetchTexts = DOWNLOAD_TEXT): Promise<Uint8Array> {
  let res: Response;
  try {
    res = await fetchImpl(file.url, { credentials: 'omit' });
  } catch {
    throw new Error(text.offline);
  }
  if (!res.ok) throw new Error(text.http(res.status));
  let bytes: Uint8Array;
  try {
    bytes = await readBody(res, file.size, onBytes);
  } catch {
    throw new Error(text.offline);
  }
  if (bytes.length !== file.size || (await sha256Hex(bytes)) !== file.sha256) throw new Error(text.checksum(decodeURIComponent(file.url.slice(file.url.lastIndexOf('/') + 1))));
  return bytes;
}

async function downloadFile(file: VoiceFile, fetchImpl: typeof fetch, onBytes: (n: number) => void): Promise<void> {
  if (await hasVoiceBlob(file.sha256)) {
    onBytes(file.size);
    return;
  }
  const bytes = await fetchChecked(file, fetchImpl, onBytes);
  try {
    await writeVoiceBlob(file.sha256, bytes);
  } catch (error) {
    console.error('[mitaii] storing a voice file', error);
    throw new Error(DOWNLOAD_TEXT.storage);
  }
}

export interface InstallOptions {
  fetch?: typeof fetch;
  /** Skips the permission check (tests, and hosts the extension may always reach). */
  skipAccessCheck?: boolean;
  /** Which of the language's voices (catalog id); default: its preselected one. */
  voiceId?: string;
  /** Whether the learner accepted a voice's terms (default: lib/tts/terms.ts). */
  termsAccepted?: (voice: VoiceInfo) => Promise<boolean>;
}

/**
 * Downloads and stores a language's voice and makes it the language's voice. A voice already
 * downloaded (or whose files another voice brought) switches at once, without the network. One
 * download per language at a time: a second call joins the first. Resolves when the voice is in
 * use; rejects with a message for the learner. Files stored before an interruption are kept (each
 * checked against its checksum before it was written), so a new call resumes from the next file.
 */
export function installVoice(lang: string, options: InstallOptions = {}): Promise<void> {
  const fallback = voiceFor(lang);
  const voice = options.voiceId ? voiceById(options.voiceId) : fallback;
  if (!voice || voice.lang !== fallback?.lang) return Promise.reject(new Error(DOWNLOAD_TEXT.unknownLanguage));
  const current = running.get(voice.lang);
  if (current) return current;
  const total = voiceSize(voice);
  const state: VoiceProgress = { state: 'downloading', received: 0, total, voiceId: voice.id };
  progress.set(voice.lang, state);
  const work = (async () => {
    // A voice with use terms never downloads before the learner accepted them, whoever asks.
    if (voice.terms && !(await (options.termsAccepted ?? termsAccepted)(voice))) throw new Error(DOWNLOAD_TEXT.terms);
    if ((await downloadedVoices()).some((v) => v.id === voice.id) && (await useVoice(voice.id))) return;
    const stored = await Promise.all(voice.files.map((f) => hasVoiceBlob(f.sha256)));
    if (!stored.every(Boolean) && !options.skipAccessCheck && !(await hasVoiceAccess())) throw new Error(DOWNLOAD_TEXT.noAccess);
    fetching.set(voice.lang, voice);
    const fetchImpl = options.fetch ?? ((input: RequestInfo | URL, init?: RequestInit) => fetch(input, init));
    for (const file of voice.files) {
      await downloadFile(file, fetchImpl, (n) => (state.received = Math.min(total, state.received + n)));
    }
    await commitVoice({ lang: voice.lang, id: voice.id, bytes: total, installedAt: Date.now(), files: voice.files.map((f) => ({ role: f.role, sha256: f.sha256, size: f.size })) });
  })();
  running.set(voice.lang, work);
  work.then(
    () => progress.delete(voice.lang),
    (error: unknown) => progress.set(voice.lang, { state: 'error', received: state.received, total, voiceId: voice.id, error: error instanceof Error ? error.message : String(error) }),
  );
  void work
    .finally(() => {
      running.delete(voice.lang);
      fetching.delete(voice.lang);
    })
    .catch(() => {});
  return work;
}
