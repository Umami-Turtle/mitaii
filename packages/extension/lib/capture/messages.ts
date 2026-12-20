/**
 * The `capture:*` background messages (handled in handler.ts), and the `captureOffscreen:*`
 * messages between the background and the offscreen document that records tab sound (Chromium).
 */
import type { SpeechSpan } from '@mitaii/engine';
import type { AudioMissing, ClipMissing } from '../cards.ts';
import type { ClipOutcome } from './video-clip.ts';
import type { AudioClip, ClipOptions } from './clip.ts';
import type { SpeechInput } from './speech.ts';
import type { PlayedPiece } from './timeline.ts';

/** A tab-sound clip request: the pieces of wall-clock time the line was heard in. */
export interface TabClipRequest {
  pieces: PlayedPiece[];
  /** Media time of the line, on the video's clock. */
  startMs: number;
  endMs: number;
  options?: ClipOptions;
}

export interface TabAudioStatus {
  /** The browser can record a tab's sound (Chromium with tabCapture and offscreen documents). */
  supported: boolean;
  /** This tab's sound is being recorded now. */
  running: boolean;
  /** A copy-protected video was seen playing in this tab (MINE-06), reported by the overlay. */
  protectedVideo?: boolean;
}

export type CaptureMessage =
  | ({ type: 'capture:speech' } & SpeechInput)
  | { type: 'capture:saveAudio'; cardId: string; sceneId: string; clip: AudioClip }
  | { type: 'capture:markPoster'; sceneId: string }
  | { type: 'capture:image'; url: string }
  | { type: 'capture:tabStatus'; tabId?: number }
  | { type: 'capture:protectedSeen' }
  | { type: 'capture:audioMissing'; cardId: string; sceneId: string; reason: AudioMissing }
  | { type: 'capture:tabStart'; tabId?: number }
  | { type: 'capture:tabStop'; tabId?: number }
  | ({ type: 'capture:tabClip' } & TabClipRequest)
  // W51: the sound of the lines around (MINE-08), the video clip (MINE-09) and a saved line's moment (SUB-78).
  | { type: 'capture:saveAround'; cardId: string; sceneId: string; clip: AudioClip }
  | { type: 'capture:saveClip'; cardId: string; sceneId: string; clip: ClipOutcome }
  | { type: 'capture:clipMissing'; cardId: string; sceneId: string; reason: ClipMissing }
  | { type: 'capture:momentFrame'; lang: string; id: string; frame: string; poster?: boolean }
  | { type: 'capture:momentAudio'; lang: string; id: string; clip: AudioClip };

export interface CaptureReplies {
  'capture:speech': SpeechSpan[];
  'capture:saveAudio': boolean;
  'capture:markPoster': null;
  'capture:image': string | null;
  'capture:tabStatus': TabAudioStatus;
  'capture:protectedSeen': null;
  'capture:audioMissing': boolean;
  'capture:tabStart': TabAudioStatus;
  'capture:tabStop': TabAudioStatus;
  'capture:tabClip': AudioClip | null;
  'capture:saveAround': boolean;
  'capture:saveClip': { saved: boolean; missing?: ClipMissing };
  'capture:clipMissing': boolean;
  'capture:momentFrame': boolean;
  'capture:momentAudio': boolean;
}

export type OffscreenMessage =
  | { type: 'captureOffscreen:start'; streamId: string; tabId: number }
  | { type: 'captureOffscreen:stop'; tabId?: number }
  | { type: 'captureOffscreen:status' }
  | ({ type: 'captureOffscreen:clip'; tabId: number } & TabClipRequest);
