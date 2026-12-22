/**
 * W63 (ACQ-23): the background's half of the sync check (`lib/watch/sync.ts`): the engine's answers.
 *
 * - `watch:check` `{cues, heard, speech}` → HeardCheck
 * - `watch:move` `{cues, timing, move}` → the cues on the video's clock with the move done: `timing` is how
 *   they were shown (offset and speed), `move` a `SyncMove`; with `fromMs` only the lines from there on move.
 */
import { applyAlignment, checkHeard, type Cue, type SpeechSpan } from '@mitaii/engine';
import { engineReady } from '../languages.ts';
import type { ModuleHandler } from '../modules/types.ts';
import type { SyncMove } from './sync.ts';

interface Timing {
  offsetMs: number;
  ratio: number;
}

const moved = (cues: Cue[], { offsetMs, ratio }: Timing): Cue[] => (offsetMs || ratio !== 1 ? applyAlignment(cues, { segments: [{ fromMs: 0, offsetMs }], ratio, confidence: 1 }) : cues);

/** The engine counts in whole milliseconds; the video and the sound do not. */
const whole = (spans: SpeechSpan[]): SpeechSpan[] => spans.map((s) => ({ startMs: Math.round(s.startMs), endMs: Math.round(s.endMs) }));

export function moveCues(cues: Cue[], timing: Timing, move: SyncMove): Cue[] {
  const shown = moved(cues, timing);
  if (move.fromMs === undefined) return moved(shown, move);
  const from = shown.findIndex((c) => c.startMs >= move.fromMs!);
  return from < 0 ? shown : [...shown.slice(0, from), ...moved(shown.slice(from), move)].sort((a, b) => a.startMs - b.startMs);
}

export const syncHandler: ModuleHandler = (message) => {
  switch (message.type) {
    case 'watch:check':
      return engineReady().then(() => checkHeard(message.cues as Cue[], whole(message.heard as SpeechSpan[]), whole(message.speech as SpeechSpan[])));
    case 'watch:move':
      return engineReady().then(() => moveCues(message.cues as Cue[], message.timing as Timing, message.move as SyncMove));
    default:
      return undefined;
  }
};
