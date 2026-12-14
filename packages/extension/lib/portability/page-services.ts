/**
 * What imports need from the extension when they run in the settings page: the background's
 * language analysis (it holds the language packs), the review scheduler, and sound lengths.
 */
import { createScheduler } from '@mitaii/engine';
import { engineReady } from '../languages.ts';
import { loadSettings, send } from '../protocol.ts';
import type { Replayer } from './anki-map.ts';
import type { Analyzer } from './words.ts';

export const analyzeInBackground: Analyzer = async (lang, lines) => (await send({ type: 'analyze', lang, lines })).lines;

/** The learner's scheduler, as the review page uses it. */
export async function pageScheduler(): Promise<Replayer> {
  const [settings] = await Promise.all([loadSettings(), engineReady()]);
  return createScheduler(settings.retention);
}

/** Length of a sound file in milliseconds, decoded by the browser; 0 when it cannot be decoded. */
export async function soundLength(bytes: Uint8Array): Promise<number> {
  const Context = globalThis.OfflineAudioContext;
  if (!Context) return 0;
  try {
    const decoded = await new Context(1, 1, 44_100).decodeAudioData(bytes.slice().buffer as ArrayBuffer);
    return decoded.duration * 1000;
  } catch {
    return 0;
  }
}
