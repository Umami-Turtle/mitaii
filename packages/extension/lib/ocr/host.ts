/**
 * The page the subtitle reader's recogniser runs in: the voices' page (Chromium's offscreen document,
 * a hidden frame of Firefox's background page), sharing its ONNX Runtime Web (lib/tts/host.ts
 * `loadOrt`). It answers `ocrHost:*` messages from the background (lib/ocr/handler.ts):
 *
 * - `ocrHost:read {modelId, image}` → `{lines, ms}`: the lines PaddleOCR reads in one subtitle band
 *   (a JPEG data URL; box coordinates in the band's pixels).
 * - `ocrHost:forget` → `{ok}`: unload the models (removed).
 * - `ocrHost:busy` → `{busy}`: whether the models are loaded (the page is not closed while they are).
 *
 * The models load on the first read and unload after a minute and a half without one (the video
 * paused or ended); then, unless a voice is loaded too, the background is told so it can close the
 * page and get the WebAssembly memory back (`ocr:hostIdle`, like the voices' `tts:hostIdle`).
 */
import { browser } from 'wxt/browser';
import { callModule } from '../modules/types.ts';
import { DET_SETTINGS, type OcrFileRole } from './catalog.ts';
import { PaddleOcr, parseCharacterDict, type OrtLike } from './paddle.ts';
import type { OcrEngine, OcrLine, RgbaImage } from './types.ts';

export type OcrHostMessage = { type: 'ocrHost:read'; modelId: string; image: string } | { type: 'ocrHost:forget' } | { type: 'ocrHost:busy' };

export type OcrHostReply = { lines: OcrLine[]; ms: number } | { ok: true } | { busy: boolean } | { error: string; notInstalled?: boolean };

export interface OcrHostApi {
  handle(message: OcrHostMessage): Promise<OcrHostReply>;
}

declare global {
  // eslint-disable-next-line no-var
  var mitaiiOcrHost: OcrHostApi | undefined;
}

export class OcrNotInstalledError extends Error {}

export interface OcrRuntimeDeps {
  ort: () => Promise<OrtLike>;
  readFile: (modelId: string, role: OcrFileRole) => Promise<Uint8Array | undefined>;
  /** The band image (a data URL) to pixels. */
  decode: (image: string) => Promise<RgbaImage>;
  /** Builds the engine (tests stand one in). */
  load?: (ort: OrtLike, models: { det: Uint8Array; rec: Uint8Array; dict: string[] }) => Promise<OcrEngine & { release?(): Promise<void> }>;
  /** Unload after this long without a read (ms). */
  idleMs?: number;
  setTimer?: (run: () => void, ms: number) => unknown;
  clearTimer?: (timer: unknown) => void;
  /** Called once the models were unloaded for being idle. */
  onIdle?: () => void;
}

interface Loaded {
  modelId: string;
  engine: OcrEngine & { release?(): Promise<void> };
}

/** Loads the recogniser once, reads bands, and unloads it when idle. */
export class OcrRuntime {
  private loaded: Promise<Loaded> | undefined;
  private timer: unknown;
  /** Reads run one at a time: ONNX Runtime's single thread would only interleave them. */
  private queue: Promise<unknown> = Promise.resolve();

  constructor(private readonly deps: OcrRuntimeDeps) {}

  get busy(): boolean {
    return this.loaded !== undefined;
  }

  private load(modelId: string): Promise<Loaded> {
    if (this.loaded) {
      const current = this.loaded;
      return current.then((l) => {
        if (l.modelId === modelId) return l;
        this.forget();
        return this.load(modelId);
      });
    }
    const pending = (async () => {
      const [det, rec, yml] = await Promise.all((['det', 'rec', 'recConfig'] as const).map((role) => this.deps.readFile(modelId, role)));
      if (!det || !rec || !yml) throw new OcrNotInstalledError('not installed');
      const ort = await this.deps.ort();
      const dict = parseCharacterDict(new TextDecoder().decode(yml));
      const engine = await (this.deps.load ?? ((o, m) => PaddleOcr.load(o, m, DET_SETTINGS)))(ort, { det, rec, dict });
      return { modelId, engine };
    })();
    this.loaded = pending;
    pending.catch(() => {
      if (this.loaded === pending) this.loaded = undefined;
    });
    return pending;
  }

  /** Reads one band. */
  read(modelId: string, image: string): Promise<{ lines: OcrLine[]; ms: number }> {
    const work = this.queue.then(async () => {
      const { engine } = await this.load(modelId);
      const band = await this.deps.decode(image);
      const started = performance.now();
      const lines = await engine.recognize(band);
      this.arm();
      return { lines, ms: Math.round(performance.now() - started) };
    });
    this.queue = work.catch(() => undefined);
    return work;
  }

  private arm(): void {
    const clear = this.deps.clearTimer ?? ((t) => clearTimeout(t as ReturnType<typeof setTimeout>));
    const set = this.deps.setTimer ?? ((run, ms) => setTimeout(run, ms));
    if (this.timer !== undefined) clear(this.timer);
    this.timer = set(() => {
      this.timer = undefined;
      if (!this.loaded) return;
      this.forget();
      this.deps.onIdle?.();
    }, this.deps.idleMs ?? 90_000);
  }

  /** Unloads the models. */
  forget(): void {
    const loaded = this.loaded;
    this.loaded = undefined;
    if (this.timer !== undefined) (this.deps.clearTimer ?? ((t) => clearTimeout(t as ReturnType<typeof setTimeout>)))(this.timer);
    this.timer = undefined;
    void loaded?.then((l) => l.engine.release?.()).catch(() => {});
  }
}

/** A JPEG or PNG data URL to RGBA pixels, with the page's own decoder. */
export async function decodeImage(image: string): Promise<RgbaImage> {
  const blob = await (await fetch(image)).blob();
  const bitmap = await createImageBitmap(blob);
  const canvas = new OffscreenCanvas(bitmap.width, bitmap.height);
  const context = canvas.getContext('2d', { willReadFrequently: true });
  if (!context) throw new Error('no canvas');
  context.drawImage(bitmap, 0, 0);
  bitmap.close();
  const data = context.getImageData(0, 0, canvas.width, canvas.height);
  return { width: data.width, height: data.height, data: data.data };
}

export function createOcrHost(runtime: OcrRuntime): OcrHostApi {
  return {
    async handle(message: OcrHostMessage): Promise<OcrHostReply> {
      try {
        if (message.type === 'ocrHost:busy') return { busy: runtime.busy };
        if (message.type === 'ocrHost:forget') {
          runtime.forget();
          return { ok: true };
        }
        return await runtime.read(message.modelId, message.image);
      } catch (error) {
        if (error instanceof OcrNotInstalledError) return { error: 'not installed', notInstalled: true };
        console.error('[mitaii] subtitle reader', error);
        return { error: error instanceof Error ? error.message : String(error) };
      }
    },
  };
}

/** Starts the host in this page: answers the background's messages (Chromium) and its direct calls (Firefox). */
export function installOcrHost(): OcrHostApi {
  const runtime = new OcrRuntime({
    ort: async () => (await import('../tts/host.ts')).loadOrt() as unknown as Promise<OrtLike>,
    readFile: async (modelId, role) => (await import('./store.ts')).readOcrFile(modelId, role),
    decode: decodeImage,
    onIdle: () => {
      // A voice still loaded keeps the page; its own unloading asks the background later.
      if (globalThis.mitaiiTtsHost?.busy?.()) return;
      void callModule({ type: 'ocr:hostIdle' }).catch(() => {});
    },
  });
  const host = createOcrHost(runtime);
  globalThis.mitaiiOcrHost = host;
  browser.runtime.onMessage.addListener((message: unknown, _sender, sendResponse) => {
    const type = (message as { type?: unknown } | null)?.type;
    if (typeof type !== 'string' || !type.startsWith('ocrHost:')) return false;
    host.handle(message as OcrHostMessage).then(sendResponse);
    return true;
  });
  return host;
}
