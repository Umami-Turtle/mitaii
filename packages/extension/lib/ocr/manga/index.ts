/**
 * Reading the text of a manga page from its image (MANGA-02, MANGA-04, MANGA-12, MANGA-13): find the
 * text blocks, read vertical and horizontal text, keep furigana apart. This file is the contract
 * between the manga reader (`lib/manga`, which calls it) and the page reader built behind it:
 *
 * - catalog.ts: the models (the subtitle reader's PaddleOCR set, Apache-2.0, shared with it).
 * - install.ts: their download, with progress, cancel and resume, into the subtitle reader's store.
 * - worker.ts + protocol.ts: the Web Worker on the manga page that reads pages, so the page never
 *   freezes; started on the first read, closed after a minute without one.
 * - reader.ts + layout.ts + ruby.ts + ctc.ts: the reading itself (detector, columns and lines in
 *   reading order, furigana, side text). Measured choice and numbers: docs/manga-ocr.md.
 *
 * Tests may inject a fake through `setMangaOcrForTests`, or build one with fakes (`createMangaOcr`).
 */
import { t } from '../../i18n/core.ts';
import type { MangaPageText } from '../../manga/types.ts';
import { mangaModelFor, mangaModelSize, mocrModelFor, type MangaModelSet } from './catalog.ts';
import { installMangaModels, mangaModelState, removeMangaModels, type MangaInstallOptions, type MangaModelState } from './install.ts';
import { MangaNotInstalledError, MangaWorkerClient, type WorkerPort } from './protocol.ts';

export interface MangaOcrStatus {
  /** The models are downloaded and checked; `readMangaPage` will work without a download. */
  ready: boolean;
  /** Bytes still to download before it is ready (0 when ready). */
  downloadBytes: number;
  /** Licence text to show before the download, as the voices and subtitle reader do. */
  licence: string;
  /**
   * W59 (MANGA-18): manga-ocr, the optional download that reads Japanese text better (only for
   * Japanese). `ready` when downloaded and checked; `size` its whole size, `downloadBytes` what is left.
   */
  better?: { ready: boolean; size: number; downloadBytes: number; licence: string; id: string };
}

export interface MangaOcrOptions {
  /** The learned language (BCP 47), which picks the models and the expected direction. */
  lang: string;
  signal?: AbortSignal;
  /**
   * W49 (MANGA-12): also return sound effects and small side text, each block with a low
   * `confidence` (0.2 or less). Off by default: they are left out.
   */
  sideText?: boolean;
  /**
   * W49: blocks in left-to-right order (a Western-edition or left-to-right volume). Default: from the
   * language (right to left for Japanese and traditional Chinese, left to right otherwise).
   */
  leftToRight?: boolean;
  /** W59 (MANGA-18): use manga-ocr when it is downloaded (default true). */
  better?: boolean;
  /** W59 (READ-24): a scanned book page, not a comic (long lines kept, manga-ocr not used). */
  document?: boolean;
}

export interface MangaOcr {
  /** `undefined` when this language cannot be read from pictures yet. */
  status(lang: string): Promise<MangaOcrStatus | undefined>;
  /** Downloads and checks the models (asking for the download host's permission is the caller's job). */
  prepare(lang: string, onProgress?: (done: number, total: number) => void, signal?: AbortSignal): Promise<void>;
  /** Reads one page. The image is not kept. */
  readPage(image: ImageBitmap | Blob, options: MangaOcrOptions): Promise<MangaPageText>;
  /** W59 (MANGA-18): downloads manga-ocr (resumes where a stopped download ended). */
  prepareBetter(lang: string, onProgress?: (done: number, total: number) => void, signal?: AbortSignal): Promise<void>;
  /** W59 (MANGA-18): removes manga-ocr's files (pages keep the text they were read with). */
  removeBetter(lang: string): Promise<void>;
}

/** The licence sentence shown before the download (inside `manga.ocr.needsDownload`). */
export function mangaLicenceText(set: MangaModelSet): string {
  const text = t('mangaOcr.licence', { models: set.licence.models, by: set.licence.by, licence: set.licence.licence });
  // W59: manga-ocr's model card asks for its training data to be credited
  return set.licence.data ? `${text}${t('mangaMore.trainedOn', { data: set.licence.data })}` : text;
}

export interface MangaOcrDeps {
  /** Starts the worker (default: lib/ocr/manga/worker.ts). */
  spawn?: () => WorkerPort;
  state?: (set: MangaModelSet) => Promise<MangaModelState>;
  install?: (set: MangaModelSet, options: MangaInstallOptions) => Promise<void>;
  /** W59: removes a set's files (default: from the subtitle reader's store). */
  remove?: (set: MangaModelSet) => Promise<void>;
  /** Close the worker after this long without reads (ms). */
  idleMs?: number;
}

/**
 * The end-to-end test build only (packages/e2e/wave11-manga.mjs): the models are fetched from a local
 * copy the script serves, `<base>/f?u=<the catalog's address>`, instead of Hugging Face.
 */
let e2eBase: string | undefined;
const e2eFetch = (): Pick<MangaInstallOptions, 'fetch' | 'hasAccess'> =>
  e2eBase
    ? {
        fetch: ((input: RequestInfo | URL, init?: RequestInit) => fetch(`${e2eBase}/f?u=${encodeURIComponent(String(input))}`, init)) as typeof fetch,
        hasAccess: async () => true,
      }
    : {};

const spawnWorker = (): WorkerPort => new Worker(new URL('./worker.ts', import.meta.url), { type: 'module' }) as unknown as WorkerPort;

/** The page reader over the worker. */
export function createMangaOcr(deps: MangaOcrDeps = {}): MangaOcr {
  const client = new MangaWorkerClient(deps.spawn ?? spawnWorker, { idleMs: deps.idleMs });
  const state = deps.state ?? mangaModelState;
  const install = deps.install ?? installMangaModels;
  const remove = deps.remove ?? removeMangaModels;
  const betterFor = (lang: string) => {
    const set = mocrModelFor(lang);
    if (!set) throw new Error(t('mangaOcr.error.language'));
    return set;
  };
  const setFor = (lang: string) => {
    const set = mangaModelFor(lang);
    if (!set) throw new Error(t('mangaOcr.error.language'));
    return set;
  };
  return {
    async status(lang) {
      const set = mangaModelFor(lang);
      if (!set) return undefined;
      const now = await state(set);
      const status: MangaOcrStatus = { ready: now.ready, downloadBytes: now.ready ? 0 : now.missing || mangaModelSize(set), licence: mangaLicenceText(set) };
      const better = mocrModelFor(lang);
      if (better) {
        const b = await state(better);
        status.better = { id: better.files.id, ready: b.ready, size: mangaModelSize(better), downloadBytes: b.ready ? 0 : b.missing || mangaModelSize(better), licence: mangaLicenceText(better) };
      }
      return status;
    },
    async prepare(lang, onProgress, signal) {
      await install(setFor(lang), { onProgress, signal, ...e2eFetch() });
    },
    async prepareBetter(lang, onProgress, signal) {
      await install(betterFor(lang), { onProgress, signal, ...e2eFetch() });
    },
    async removeBetter(lang) {
      // the worker lets go of the models first (and its memory)
      client.close();
      await remove(betterFor(lang));
    },
    async readPage(image, options) {
      const set = setFor(options.lang);
      const better = options.better !== false && !options.document ? mocrModelFor(options.lang) : undefined;
      // (a database that cannot be read means: without it)
      const mocrId = better && (await state(better).catch(() => ({ ready: false }))).ready ? better.files.id : undefined;
      try {
        return await client.read(image, { modelId: set.files.id, lang: options.lang, signal: options.signal, sideText: options.sideText, leftToRight: options.leftToRight, mocrId, document: options.document });
      } catch (error) {
        if (error instanceof MangaNotInstalledError) throw new Error(t('mangaOcr.error.notInstalled'));
        if (error instanceof Error && error.name === 'AbortError') throw error;
        if (error instanceof Error && error.name === 'WorkerStopped') throw new Error(t('mangaOcr.error.stopped'));
        throw error;
      }
    },
  };
}

let real: MangaOcr | undefined;
let fake: MangaOcr | undefined;

export function mangaOcr(): MangaOcr {
  return fake ?? (real ??= createMangaOcr());
}

/** Tests only: replace the page reader with a fake. */
export function setMangaOcrForTests(replacement: MangaOcr | undefined): void {
  fake = replacement;
}

// The end-to-end test build lets the browser check call the page reader from the manga page
// (packages/e2e/wave10-manga-ocr.mjs).
if (Boolean(import.meta.env.WXT_E2E_HOSTS) && typeof window !== 'undefined') {
  (globalThis as { mitaiiMangaOcr?: typeof mangaOcr }).mitaiiMangaOcr = mangaOcr;
  (globalThis as { mitaiiMangaOcrHost?: (base: string | undefined) => void }).mitaiiMangaOcrHost = (base) => (e2eBase = base);
}
