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
import { mangaModelFor, mangaModelSize, type MangaModelSet } from './catalog.ts';
import { installMangaModels, mangaModelState, type MangaInstallOptions, type MangaModelState } from './install.ts';
import { MangaNotInstalledError, MangaWorkerClient, type WorkerPort } from './protocol.ts';

export interface MangaOcrStatus {
  /** The models are downloaded and checked; `readMangaPage` will work without a download. */
  ready: boolean;
  /** Bytes still to download before it is ready (0 when ready). */
  downloadBytes: number;
  /** Licence text to show before the download, as the voices and subtitle reader do. */
  licence: string;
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
}

export interface MangaOcr {
  /** `undefined` when this language cannot be read from pictures yet. */
  status(lang: string): Promise<MangaOcrStatus | undefined>;
  /** Downloads and checks the models (asking for the download host's permission is the caller's job). */
  prepare(lang: string, onProgress?: (done: number, total: number) => void, signal?: AbortSignal): Promise<void>;
  /** Reads one page. The image is not kept. */
  readPage(image: ImageBitmap | Blob, options: MangaOcrOptions): Promise<MangaPageText>;
}

/** The licence sentence shown before the download (inside `manga.ocr.needsDownload`). */
export function mangaLicenceText(set: MangaModelSet): string {
  return t('mangaOcr.licence', { models: set.licence.models, by: set.licence.by, licence: set.licence.licence });
}

export interface MangaOcrDeps {
  /** Starts the worker (default: lib/ocr/manga/worker.ts). */
  spawn?: () => WorkerPort;
  state?: (set: MangaModelSet) => Promise<MangaModelState>;
  install?: (set: MangaModelSet, options: MangaInstallOptions) => Promise<void>;
  /** Close the worker after this long without reads (ms). */
  idleMs?: number;
}

const spawnWorker = (): WorkerPort => new Worker(new URL('./worker.ts', import.meta.url), { type: 'module' }) as unknown as WorkerPort;

/** The page reader over the worker. */
export function createMangaOcr(deps: MangaOcrDeps = {}): MangaOcr {
  const client = new MangaWorkerClient(deps.spawn ?? spawnWorker, { idleMs: deps.idleMs });
  const state = deps.state ?? mangaModelState;
  const install = deps.install ?? installMangaModels;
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
      return { ready: now.ready, downloadBytes: now.ready ? 0 : now.missing || mangaModelSize(set), licence: mangaLicenceText(set) };
    },
    async prepare(lang, onProgress, signal) {
      await install(setFor(lang), { onProgress, signal });
    },
    async readPage(image, options) {
      const set = setFor(options.lang);
      try {
        return await client.read(image, { modelId: set.files.id, lang: options.lang, signal: options.signal, sideText: options.sideText, leftToRight: options.leftToRight });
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
if (Boolean(import.meta.env.WXT_E2E_HOSTS) && typeof window !== 'undefined') (globalThis as { mitaiiMangaOcr?: typeof mangaOcr }).mitaiiMangaOcr = mangaOcr;
