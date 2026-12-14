/**
 * Downloads language packs from the release host, decompresses gzip-compressed files while they
 * arrive, checks every file against the checksum in the release index, and stores them
 * (store.ts). Progress (in downloaded bytes) is kept in memory for `packStatus`.
 */
import { browser } from 'wxt/browser';
import { getLocale, t } from '../i18n/index.ts';
import { INDEX_FORMAT, PACK_INDEX_URL, PACK_ORIGINS } from './config.ts';
import { commitPack, hasStoredFile, storedPack, updateStoredPack, writeStoredFile } from './store.ts';
import type { InstallState, ReleaseEncoding, ReleaseFile, ReleaseIndex, ReleasePack } from './types.ts';

/** Why a download failed, in the interface language (`errors.pack.*`). */
export const PACK_TEXT = {
  get noHost() {
    return t('errors.pack.noHost');
  },
  notPublished: (lang: string) => t('errors.pack.notPublished', { language: languageNameIn(lang) }),
  badChecksum: (path: string) => t('errors.pack.badChecksum', { path }),
  http: (status: number) => t('errors.pack.http', { status: String(status) }),
  get offline() {
    return t('errors.pack.offline');
  },
  get newer() {
    return t('errors.pack.newer');
  },
};

/** A language's name in the interface language, or its code. */
function languageNameIn(code: string): string {
  try {
    return new Intl.DisplayNames([getLocale()], { type: 'language' }).of(code) ?? code;
  } catch {
    return code;
  }
}

export interface Progress {
  state: InstallState;
  received: number;
  total: number;
  error?: string;
}

const progress = new Map<string, Progress>();
const running = new Map<string, Promise<void>>();

export function installProgress(lang: string): Progress {
  return progress.get(lang) ?? { state: 'idle', received: 0, total: 0 };
}

// --------------------------------------------------------------------- index

let indexCache: { at: number; index: Promise<ReleaseIndex> } | undefined;
const INDEX_TTL_MS = 60 * 60 * 1000;

/** Can the extension reach the release host? */
export async function hasPackAccess(): Promise<boolean> {
  try {
    return await browser.permissions.contains({ origins: PACK_ORIGINS });
  } catch {
    return false;
  }
}

/**
 * Asks for access to the release host. Browsers only show the prompt from a click, so pages call
 * this in the click handler before asking the background to download.
 */
export function requestPackAccess(): Promise<boolean> {
  return browser.permissions.request({ origins: PACK_ORIGINS });
}

/** Compressions this build can undo: gzip is the one `DecompressionStream` reads in Chromium and Firefox alike. */
const ENCODINGS: ReadonlySet<string> = new Set<ReleaseEncoding>(['gzip']);

async function fetchIndex(url: string): Promise<ReleaseIndex> {
  const res = await fetch(url, { cache: 'no-cache' });
  if (!res.ok) throw new Error(PACK_TEXT.http(res.status));
  const index = (await res.json()) as ReleaseIndex;
  const unreadable = index.languages.some((p) => p.files.some((f) => f.encoding !== undefined && !ENCODINGS.has(f.encoding)));
  if (index.format > INDEX_FORMAT || unreadable) throw new Error(PACK_TEXT.newer);
  return index;
}

/** The release index, fetched at most once an hour. */
export function releaseIndex(url = PACK_INDEX_URL): Promise<ReleaseIndex> {
  if (!indexCache || Date.now() - indexCache.at > INDEX_TTL_MS) {
    const index = fetchIndex(url);
    indexCache = { at: Date.now(), index };
    index.catch(() => (indexCache = undefined));
  }
  return indexCache.index;
}

/** For tests. */
export function forgetReleaseIndex(): void {
  indexCache = undefined;
  progress.clear();
  running.clear();
}

export async function releasePack(lang: string): Promise<{ index: ReleaseIndex; pack: ReleasePack } | undefined> {
  const index = await releaseIndex();
  const pack = index.languages.find((p) => p.lang === lang);
  return pack && { index, pack };
}

/** The release index without network errors: undefined when it cannot be read or reached. */
export async function releasePackQuietly(lang: string): Promise<ReleasePack | undefined> {
  if (!(await hasPackAccess())) return undefined;
  try {
    return (await releasePack(lang))?.pack;
  } catch {
    return undefined;
  }
}

// ------------------------------------------------------------------ download

function assetUrl(index: ReleaseIndex, file: ReleaseFile, indexUrl: string): string {
  return new URL(file.asset, index.base || indexUrl).href;
}

export async function sha256Hex(bytes: Uint8Array): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', bytes as Uint8Array<ArrayBuffer>);
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

/** Bytes to download for a release file: its compressed size when it is compressed. */
export function transferSize(file: ReleaseFile): number {
  return file.encoding ? (file.downloadSize ?? file.size) : file.size;
}

/** Whether bytes start like a gzip stream (RFC 1952: 1f 8b). */
function looksGzipped(head: Uint8Array): boolean {
  return head[0] === 0x1f && (head.length < 2 || head[1] === 0x8b);
}

/**
 * Fetches one file and returns its bytes as the pack holds them: a compressed file is
 * decompressed while it arrives, so only the file itself is held in memory. `onBytes` gets the
 * bytes downloaded (compressed) as they come. A broken or truncated compressed file counts as
 * damaged, a dropped connection as offline.
 *
 * GitHub serves release files as they were uploaded, without `Content-Encoding` (**Tested** with
 * curl), so the extension decompresses them itself. A mirror that does send
 * `Content-Encoding: gzip` has the browser decompress them first: a compressed file that does not
 * start like gzip is therefore taken as it is, and its checksum decides.
 */
async function download(url: string, file: ReleaseFile, onBytes: (n: number) => void): Promise<Uint8Array> {
  let res: Response;
  try {
    res = await fetch(url);
  } catch {
    throw new Error(PACK_TEXT.offline);
  }
  if (!res.ok) throw new Error(PACK_TEXT.http(res.status));
  const damaged = () => new Error(PACK_TEXT.badChecksum(file.path));
  const source = res.body?.getReader();
  let lostConnection = false;
  let held: Uint8Array<ArrayBuffer> | undefined;
  const next = async (): Promise<ReadableStreamReadResult<Uint8Array<ArrayBuffer>>> => {
    if (held) {
      const value = held;
      held = undefined;
      return { done: false, value };
    }
    if (!source) return { done: true, value: undefined };
    try {
      return await source.read();
    } catch (error) {
      lostConnection = true;
      throw error;
    }
  };

  const out = new Uint8Array(file.size);
  let at = 0;
  let tooLong = false;
  try {
    // Look at the first bytes to see whether they still need decompressing.
    let head = await next();
    while (!head.done && head.value.byteLength === 0) head = await next();
    if (!head.done) held = head.value;
    const counted = new ReadableStream<Uint8Array<ArrayBuffer>>({
      async pull(controller) {
        const chunk = await next();
        if (chunk.done) return controller.close();
        onBytes(chunk.value.byteLength);
        controller.enqueue(chunk.value);
      },
      cancel: (reason) => source?.cancel(reason),
    });
    const gzipped = file.encoding === 'gzip' && !head.done && looksGzipped(head.value);
    const reader = (gzipped ? counted.pipeThrough(new DecompressionStream('gzip')) : counted).getReader();
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      if (at + value.length > out.length) {
        tooLong = true;
        await reader.cancel().catch(() => {});
        break;
      }
      out.set(value, at);
      at += value.length;
    }
  } catch {
    // The connection dropped, or the compressed data was broken.
    throw lostConnection ? new Error(PACK_TEXT.offline) : damaged();
  }
  if (tooLong || at !== out.length) throw damaged();
  return out;
}

async function fetchFiles(lang: string, version: string, index: ReleaseIndex, files: ReleaseFile[], indexUrl: string): Promise<void> {
  const total = files.reduce((n, f) => n + transferSize(f), 0);
  const state: Progress = { state: 'downloading', received: 0, total };
  progress.set(lang, state);
  for (const file of files) {
    if (await hasStoredFile(lang, version, file.path, file.sha256)) {
      state.received += transferSize(file);
      continue;
    }
    // Checked after decompressing: the checksum is of the file as the pack holds it.
    const bytes = await download(assetUrl(index, file, indexUrl), file, (n) => (state.received += n));
    if (bytes.length !== file.size || (await sha256Hex(bytes)) !== file.sha256) throw new Error(PACK_TEXT.badChecksum(file.path));
    await writeStoredFile(lang, version, file.path, file.sha256, bytes);
  }
}

function track(lang: string, work: () => Promise<void>): Promise<void> {
  const current = running.get(lang);
  if (current) return current;
  const run = (async () => {
    try {
      if (!(await hasPackAccess())) {
        progress.set(lang, { state: 'needs-permission', received: 0, total: 0, error: PACK_TEXT.noHost });
        throw new Error(PACK_TEXT.noHost);
      }
      await work();
      progress.delete(lang);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      const p = progress.get(lang);
      if (p?.state !== 'needs-permission') progress.set(lang, { state: 'failed', received: p?.received ?? 0, total: p?.total ?? 0, error: message });
      throw error;
    } finally {
      running.delete(lang);
    }
  })();
  running.set(lang, run);
  return run;
}

/**
 * Downloads a language's newest pack (dictionary, tokeniser and the gloss files asked for) and
 * makes it the one in use. Files already stored for that version are not fetched again, so an
 * interrupted download resumes where it stopped.
 */
export function installPack(lang: string, glossLangs: string[] = [], indexUrl = PACK_INDEX_URL): Promise<void> {
  return track(lang, async () => {
    const found = await releasePack(lang);
    if (!found) throw new Error(PACK_TEXT.notPublished(lang));
    const { index, pack } = found;
    const core = pack.files.filter((f) => !f.glossLang);
    const glosses = pack.files.filter((f) => f.glossLang && glossLangs.includes(f.glossLang));
    await fetchFiles(lang, pack.version, index, [...core, ...glosses], indexUrl);
    const now = Date.now();
    await commitPack({
      lang,
      version: pack.version,
      files: core.map((f) => f.path),
      glossLangs: glosses.map((f) => f.glossLang!),
      installedAt: now,
      checkedAt: now,
    });
  });
}

/** Adds one gloss language's file to an installed pack. False when the release has none for it. */
export async function installGlosses(lang: string, glossLang: string, indexUrl = PACK_INDEX_URL): Promise<boolean> {
  const stored = await storedPack(lang);
  if (!stored) return false;
  if (stored.glossLangs.includes(glossLang)) return true;
  const found = await releasePack(lang);
  const file = found?.pack.version === stored.version ? found.pack.files.find((f) => f.glossLang === glossLang) : undefined;
  if (!found || !file) return false;
  await track(lang, async () => {
    await fetchFiles(lang, stored.version, found.index, [file], indexUrl);
    await updateStoredPack(lang, (p) => ({ ...p, glossLangs: [...new Set([...p.glossLangs, glossLang])] }));
  });
  return true;
}

/** Path of the gloss file for `glossLang` in a release pack, if it has one. */
export function releaseGlossFile(pack: ReleasePack, glossLang: string): ReleaseFile | undefined {
  return pack.files.find((f) => f.glossLang === glossLang);
}
