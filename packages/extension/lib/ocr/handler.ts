/**
 * Background messages of the subtitle reader (`ocr:*`, SUB-44), listed in `lib/modules/index.ts`.
 *
 * - `ocr:status` `{lang?}` → `OcrStatus`: settings, the text reader's download state and size, and
 *   whether `lang` can be read.
 * - `ocr:available` `{lang}` → `OcrAvailability`: whether a video page may read the picture now, and if
 *   not, why (switched off, not downloaded, language).
 * - `ocr:install` → `true` once the models are downloaded (the page asked for the host first).
 * - `ocr:remove` → `true`: forgets the models and unloads them.
 * - `ocr:read` `{lang, image}` → `{lines, ms}`: one subtitle band (JPEG data URL) read in the page the
 *   recogniser runs in (lib/ocr/host.ts), opened when needed. W38: or `{lang, pixels, lines}`, raw
 *   pixels and the lines' boxes found from the text mask (read without the detector).
 * - `ocr:warm` `{lang}` (W38) → `true` once the recogniser is loaded (a video started reading).
 * - `ocr:trace` (W38) → the last reads with their timings (measurements: packages/e2e/ocr-bench.mjs).
 * - `ocr:openSettings` → opens Settings at "Reading from the picture" (from the overlay's offer).
 * - `ocr:hostIdle` (from that page) → whether the page was closed to give its memory back.
 * - `ocr:loadReading` `{key}` / `ocr:saveReading` `{reading}` / `ocr:clearReadings`: what was read per
 *   video (store.ts), kept in the extension's own database rather than the site's.
 */
import { t } from '../i18n/core.ts';
import type { ModuleHandler, ModuleMessage } from '../modules/types.ts';
import { OCR_MODELS, ocrModelFor, ocrModelSize, type OcrModelSet } from './catalog.ts';
import { installOcrModel, ocrDownloadingFiles, ocrProgress, type OcrProgress } from './download.ts';
import type { OcrHostMessage, OcrHostReply, OcrInput, OcrPath } from './host.ts';
import { loadOcrSettings, type OcrSettings } from './settings.ts';
import { clearReadings, loadReading, removeOcrModel, saveReading, storedOcrModels, type VideoReading } from './store.ts';
import type { OcrLine, Rect } from './types.ts';

export interface OcrStatus {
  settings: OcrSettings;
  modelId: string;
  size: number;
  installed: boolean;
  progress: OcrProgress;
  licence: string;
  /** Whether the language asked about has a recogniser. */
  langSupported?: boolean;
  /**
   * Bands read since the background started, and the recogniser's milliseconds on them (measurements,
   * e2e). W38: `boxes` were read without the detector; `trip` is the milliseconds from the background
   * asking to the answer (the recogniser plus the hop to its page and back).
   */
  reads: { count: number; ms: number; failed: number; lastError?: string; boxes?: number; trip?: number };
  /** Whether the page the recogniser runs in (offscreen document or hidden frame) is open now. */
  hostOpen: boolean;
}

export type OcrUnavailable = 'off' | 'notInstalled' | 'language';

export interface OcrAvailability {
  available: boolean;
  reason?: OcrUnavailable;
  /** Start by itself when a video has no subtitles. */
  auto: boolean;
  band: OcrSettings['band'];
  /** Download size, for the offer. */
  size: number;
}

export interface OcrDeps {
  callHost: (message: OcrHostMessage) => Promise<OcrHostReply>;
  closeHost: () => Promise<boolean>;
}

const defaultDeps = (): OcrDeps => ({
  callHost: async (message) => (await import('../tts/bridge.ts')).callPageHost<OcrHostReply>(message, 'mitaiiOcrHost'),
  closeHost: async () => (await import('../tts/bridge.ts')).closeHost(),
});

let pageUserAdded = false;
/** The voices' page is not closed while the recogniser is loaded in it. */
async function registerPageUser(): Promise<void> {
  if (pageUserAdded) return;
  pageUserAdded = true;
  const bridge = await import('../tts/bridge.ts');
  bridge.addPageUser(async () => {
    if (!(await bridge.hostPageOpen())) return false;
    const frame = bridge.hostFrameWindow() as (Window & { mitaiiOcrHost?: { handle(m: OcrHostMessage): Promise<OcrHostReply> } }) | undefined;
    const { browser } = await import('wxt/browser');
    const reply = (frame?.mitaiiOcrHost ? await frame.mitaiiOcrHost.handle({ type: 'ocrHost:busy' }) : await browser.runtime.sendMessage({ type: 'ocrHost:busy' })) as OcrHostReply | undefined;
    return Boolean(reply && 'busy' in reply && reply.busy);
  });
}

const DEFAULT_SET = OCR_MODELS[0]!;
const reads: OcrStatus['reads'] = { count: 0, ms: 0, failed: 0, boxes: 0, trip: 0 };
/** W38: the last reads with their timings, for measuring (`ocr:trace`). */
const trace: Record<string, unknown>[] = [];

export async function ocrStatus(lang?: string): Promise<OcrStatus> {
  const set = (lang && ocrModelFor(lang)) || DEFAULT_SET;
  const stored = await storedOcrModels();
  return {
    settings: await loadOcrSettings(),
    modelId: set.id,
    size: ocrModelSize(set),
    installed: stored.some((m) => m.id === set.id),
    progress: ocrProgress(set.id),
    licence: set.licence,
    ...(lang ? { langSupported: Boolean(ocrModelFor(lang)) } : {}),
    reads: { ...reads },
    hostOpen: await import('../tts/bridge.ts').then((bridge) => bridge.hostPageOpen()).catch(() => false),
  };
}

export async function ocrAvailability(lang: string): Promise<OcrAvailability> {
  const settings = await loadOcrSettings();
  const set = ocrModelFor(lang);
  const base = { auto: settings.auto, band: settings.band, size: ocrModelSize(set ?? DEFAULT_SET) };
  if (!set) return { ...base, available: false, reason: 'language' };
  const installed = (await storedOcrModels()).some((m) => m.id === set.id);
  if (!installed) return { ...base, available: false, reason: 'notInstalled' };
  if (!settings.enabled) return { ...base, available: false, reason: 'off' };
  return { ...base, available: true };
}

/** Reads one band in the recogniser's page: an image, or (W38) raw pixels with the lines' boxes. */
export async function readBand(lang: string, input: string | OcrInput, deps: OcrDeps, from?: unknown): Promise<{ lines: OcrLine[]; ms: number; path?: OcrPath }> {
  const set: OcrModelSet | undefined = ocrModelFor(lang);
  if (!set) throw new Error(t('ocr.error.language'));
  void registerPageUser().catch(() => {});
  const started = Date.now();
  try {
    const reply = await deps.callHost({ type: 'ocrHost:read', modelId: set.id, ...(typeof input === 'string' ? { image: input } : 'pixels' in input ? { ...input, lang } : input) });
    if ('lines' in reply) {
      reads.count++;
      reads.ms += reply.ms;
      reads.trip! += Date.now() - started;
      if (reply.path === 'boxes') reads.boxes!++;
      if (from && typeof from === 'object') {
        trace.push({ ...(from as Record<string, unknown>), path: reply.path ?? 'detector', ms: reply.ms, trip: Date.now() - started, boxes: typeof input === 'string' || !('lines' in input) ? 0 : input.lines.length, text: reply.lines.map((l) => l.text).join('\n') });
        if (trace.length > 400) trace.splice(0, trace.length - 400);
      }
      return reply;
    }
    if ('error' in reply) throw new Error(reply.notInstalled ? t('ocr.error.notInstalled') : reply.error);
    throw new Error(t('ocr.error.noAnswer'));
  } catch (error) {
    reads.failed++;
    reads.lastError = error instanceof Error ? error.message : String(error);
    throw error;
  }
}

const str = (v: unknown): string | undefined => (typeof v === 'string' ? v : undefined);

/** The band of an `ocr:read` message: raw pixels with line boxes (W38), else the image. */
function readInput(message: ModuleMessage): string | OcrInput {
  const pixels = message.pixels as { width?: unknown; height?: unknown; rgb?: unknown } | undefined;
  if (pixels && typeof pixels.width === 'number' && typeof pixels.height === 'number' && typeof pixels.rgb === 'string') {
    const lines = Array.isArray(message.lines) ? (message.lines as Partial<Rect>[]) : [];
    return { pixels: { width: pixels.width, height: pixels.height, rgb: pixels.rgb }, lines: lines.filter((l): l is Rect => [l?.x, l?.y, l?.width, l?.height].every((v) => typeof v === 'number')) };
  }
  return str(message.image) ?? '';
}

/** W38: loads the recogniser for `lang` (a video started reading the picture). */
export async function warmReader(lang: string, deps: OcrDeps): Promise<boolean> {
  const set = ocrModelFor(lang);
  if (!set) return false;
  void registerPageUser().catch(() => {});
  const reply = await deps.callHost({ type: 'ocrHost:warm', modelId: set.id });
  return 'ok' in reply;
}

export function createOcrHandler(deps: () => OcrDeps = defaultDeps): ModuleHandler {
  return (message: ModuleMessage) => {
    switch (message.type) {
      case 'ocr:status':
        return ocrStatus(str(message.lang));
      case 'ocr:available':
        return ocrAvailability(str(message.lang) ?? '');
      case 'ocr:install':
        return installOcrModel(DEFAULT_SET).then(() => true);
      case 'ocr:remove':
        return (async () => {
          await removeOcrModel(DEFAULT_SET.id, ocrDownloadingFiles(OCR_MODELS));
          await deps().callHost({ type: 'ocrHost:forget' }).catch(() => undefined);
          return true;
        })();
      case 'ocr:read':
        return readBand(str(message.lang) ?? '', readInput(message), deps(), message.trace);
      case 'ocr:warm':
        return warmReader(str(message.lang) ?? '', deps());
      case 'ocr:trace':
        return Promise.resolve([...trace]);
      case 'ocr:openSettings':
        return (async () => {
          const { browser } = await import('wxt/browser');
          await browser.tabs.create({ url: browser.runtime.getURL('/options.html#picture' as '/options.html') });
          return true;
        })();
      case 'ocr:hostIdle':
        return deps().closeHost();
      case 'ocr:loadReading':
        return loadReading(str(message.key) ?? '').then((r) => r ?? null);
      case 'ocr:saveReading':
        return saveReading(message.reading as Omit<VideoReading, 'savedAt'>).then(() => true);
      case 'ocr:clearReadings':
        return clearReadings().then(() => true);
      default:
        return undefined;
    }
  };
}

export const ocrHandler: ModuleHandler = createOcrHandler();
