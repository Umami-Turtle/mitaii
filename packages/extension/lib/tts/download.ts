/**
 * Downloads a built-in voice (lib/tts/catalog.ts) from its upstream host, checks every file against
 * its pinned SHA-256 and stores it (store.ts). Runs in the background, like language packs; progress
 * (in bytes) is kept in memory for `tts:status`.
 */
import { browser } from 'wxt/browser';
import { t } from '../i18n/core.ts';
import { VOICE_ORIGINS, voiceById, voiceFor, voiceSize, type VoiceFile, type VoiceInfo } from './catalog.ts';
import { commitVoice, hasVoiceFile, writeVoiceFile } from './store.ts';
import { termsAccepted } from './terms.ts';

export type VoiceInstallState = 'idle' | 'downloading' | 'error';

export interface VoiceProgress {
  state: VoiceInstallState;
  received: number;
  total: number;
  error?: string;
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

export function voiceProgress(lang: string): VoiceProgress {
  return progress.get(lang) ?? { state: 'idle', received: 0, total: 0 };
}

/** For tests. */
export function forgetVoiceDownloads(): void {
  progress.clear();
  running.clear();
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

const fileName = (file: VoiceFile) => decodeURIComponent(file.url.slice(file.url.lastIndexOf('/') + 1));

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

async function downloadFile(voice: VoiceInfo, file: VoiceFile, fetchImpl: typeof fetch, onBytes: (n: number) => void): Promise<void> {
  if (await hasVoiceFile(voice.id, file.role, file.sha256)) {
    onBytes(file.size);
    return;
  }
  let res: Response;
  try {
    res = await fetchImpl(file.url, { credentials: 'omit' });
  } catch {
    throw new Error(DOWNLOAD_TEXT.offline);
  }
  if (!res.ok) throw new Error(DOWNLOAD_TEXT.http(res.status));
  let bytes: Uint8Array;
  try {
    bytes = await readBody(res, file.size, onBytes);
  } catch {
    throw new Error(DOWNLOAD_TEXT.offline);
  }
  if (bytes.length !== file.size || (await sha256Hex(bytes)) !== file.sha256) throw new Error(DOWNLOAD_TEXT.checksum(fileName(file)));
  try {
    await writeVoiceFile(voice.id, file.role, file.sha256, bytes);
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
 * Downloads and stores a language's voice. One download per language at a time: a second call
 * joins the first. Resolves when the voice is usable; rejects with a message for the learner.
 */
export function installVoice(lang: string, options: InstallOptions = {}): Promise<void> {
  const fallback = voiceFor(lang);
  const voice = options.voiceId ? voiceById(options.voiceId) : fallback;
  if (!voice || voice.lang !== fallback?.lang) return Promise.reject(new Error(DOWNLOAD_TEXT.unknownLanguage));
  const current = running.get(voice.lang);
  if (current) return current;
  const total = voiceSize(voice);
  const state: VoiceProgress = { state: 'downloading', received: 0, total };
  progress.set(voice.lang, state);
  const work = (async () => {
    // A voice with use terms never downloads before the learner accepted them, whoever asks.
    if (voice.terms && !(await (options.termsAccepted ?? termsAccepted)(voice))) throw new Error(DOWNLOAD_TEXT.terms);
    if (!options.skipAccessCheck && !(await hasVoiceAccess())) throw new Error(DOWNLOAD_TEXT.noAccess);
    const fetchImpl = options.fetch ?? ((input: RequestInfo | URL, init?: RequestInit) => fetch(input, init));
    for (const file of voice.files) {
      await downloadFile(voice, file, fetchImpl, (n) => (state.received = Math.min(total, state.received + n)));
    }
    await commitVoice({ lang: voice.lang, id: voice.id, bytes: total, installedAt: Date.now() }, [voice.id]);
  })();
  running.set(voice.lang, work);
  work.then(
    () => progress.delete(voice.lang),
    (error: unknown) => progress.set(voice.lang, { state: 'error', received: state.received, total, error: error instanceof Error ? error.message : String(error) }),
  );
  void work.finally(() => running.delete(voice.lang)).catch(() => {});
  return work;
}
