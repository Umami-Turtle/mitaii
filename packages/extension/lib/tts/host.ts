/**
 * The page the built-in voices run in: Chromium's offscreen document (entrypoints/offscreen), which
 * Firefox's background page also loads in a hidden frame (lib/tts/bridge.ts). It answers
 * `ttsHost:*` messages from the background with sound.
 *
 * ONNX Runtime Web and eSpeak NG are loaded the first time a voice speaks, never before.
 */
import { browser } from 'wxt/browser';
import { callModule } from '../modules/types.ts';
import { normalise, floatToBase64 } from './pcm.ts';
import { VoiceNotInstalledError, VoiceRuntime, type SynthRequest } from './runtime.ts';
import { readVoiceFile } from './store.ts';

export type HostMessage =
  | { type: 'ttsHost:synth'; request: SynthRequest }
  | { type: 'ttsHost:warm'; voiceId: string }
  | { type: 'ttsHost:forget'; voiceId: string };

export type HostReply = { audio: string; sampleRate: number; ms: number } | { ok: true } | { error: string; notInstalled?: boolean };

/** What the Firefox background calls on the hidden frame's window. */
export interface HostApi {
  handle(message: HostMessage): Promise<HostReply>;
  /** Whether a voice is loaded now. */
  busy?(): boolean;
}

declare global {
  // eslint-disable-next-line no-var
  var mitaiiTtsHost: HostApi | undefined;
}

/** ONNX Runtime Web for this page, shared with the subtitle reader (lib/ocr/host.ts). */
export async function loadOrt() {
  const [ort, wasm] = await Promise.all([import('onnxruntime-web/wasm'), import('onnxruntime-web/ort-wasm-simd-threaded.wasm?url')]);
  // Extension pages are not cross-origin isolated: one thread, no proxy worker.
  ort.env.wasm.numThreads = 1;
  ort.env.wasm.proxy = false;
  ort.env.wasm.wasmPaths = { wasm: wasm.default };
  ort.env.logLevel = 'error';
  return ort as unknown as import('./runtime.ts').OrtLike;
}

async function loadEspeak() {
  const [{ startEspeak }, loader, data] = await Promise.all([import('./espeak.ts'), import('./vendor/espeak-ng.js'), import('./vendor/espeak-ng-data.bin?url')]);
  const bytes = await (await fetch(data.default)).arrayBuffer();
  return startEspeak(loader.default as never, bytes);
}

/**
 * Once no voice is loaded, the background may close this page to give its memory back (a loaded
 * Supertonic grows it by about 0.5 GB, which WebAssembly never returns): lib/tts/bridge.ts `closeHost`.
 */
/** Whether a voice is loaded (W31: the subtitle reader in the same page asks before giving the page up). */
let voiceLoaded = false;
const sayIdle = () => {
  voiceLoaded = false;
  void callModule({ type: 'tts:hostIdle' }).catch(() => {});
};

export function createHost(runtime = new VoiceRuntime({ ort: loadOrt, readFile: readVoiceFile, espeak: once(loadEspeak), onEmpty: sayIdle })): HostApi {
  return {
    busy: () => voiceLoaded,
    async handle(message: HostMessage): Promise<HostReply> {
      try {
        if (message.type === 'ttsHost:warm') {
          await runtime.warm(message.voiceId);
          voiceLoaded = true;
          return { ok: true };
        }
        if (message.type === 'ttsHost:forget') {
          runtime.forget(message.voiceId);
          return { ok: true };
        }
        const started = performance.now();
        const result = await runtime.synth(message.request);
        voiceLoaded = true;
        return { audio: floatToBase64(normalise(result.samples)), sampleRate: result.sampleRate, ms: Math.round(performance.now() - started) };
      } catch (error) {
        if (error instanceof VoiceNotInstalledError) return { error: 'not installed', notInstalled: true };
        console.error('[mitaii] built-in voice', error);
        return { error: error instanceof Error ? error.message : String(error) };
      }
    },
  };
}

function once<T>(load: () => Promise<T>): () => Promise<T> {
  let pending: Promise<T> | undefined;
  return () => {
    pending ??= load();
    pending.catch(() => (pending = undefined));
    return pending;
  };
}

/** Starts the host in this page: answers the background's messages (Chromium) and its direct calls (Firefox). */
export function installTtsHost(): HostApi {
  const host = createHost();
  globalThis.mitaiiTtsHost = host;
  browser.runtime.onMessage.addListener((message: unknown, _sender, sendResponse) => {
    const type = (message as { type?: unknown } | null)?.type;
    if (typeof type !== 'string' || !type.startsWith('ttsHost:')) return false;
    host.handle(message as HostMessage).then(sendResponse);
    return true;
  });
  return host;
}
