/**
 * The player page's states (MINE-07), as a reducer so they can be tested without a browser:
 * nothing chosen yet → loading a file → playing, or a clear reason it cannot play.
 */
import type { Moment } from './source.ts';

/** Why a file does not play, or plays only in part. */
export type Problem =
  /** The browser does not play this kind of file at all (MediaError 4). */
  | 'unsupported'
  /** It started but could not be decoded (MediaError 3): a damaged file or an unusual codec. */
  | 'decode'
  /** Reading the file failed (MediaError 1/2). */
  | 'read'
  /** Sound but no picture: the video codec is not supported (often HEVC/H.265). */
  | 'noPicture'
  /** Picture but no sound: the audio codec is not supported (often AC-3, E-AC-3 or DTS). */
  | 'noSound';

export type PlayerState =
  /** Waiting for a file; `moment` when opened from a card's "Replay the moment". */
  | { kind: 'empty'; moment?: Moment; notes: string[] }
  | { kind: 'loading'; name: string; moment?: Moment }
  /** `warning`: plays, but in part (no picture or no sound). */
  | { kind: 'ready'; name: string; warning?: Problem; moment?: Moment }
  | { kind: 'error'; name: string; problem: Problem };

export type PlayerAction =
  | { type: 'open'; name: string }
  | { type: 'ready' }
  | { type: 'warn'; problem: Problem }
  | { type: 'fail'; problem: Problem }
  /** Files that were neither video nor subtitles, or a drop with no video in it. */
  | { type: 'note'; text: string }
  /** The moment was jumped to (or the learner chose another file): it is done with. */
  | { type: 'momentDone' }
  | { type: 'close' };

export function initialState(moment?: Moment): PlayerState {
  return { kind: 'empty', moment, notes: [] };
}

const momentOf = (state: PlayerState): Moment | undefined => ('moment' in state ? state.moment : undefined);

export function playerReducer(state: PlayerState, action: PlayerAction): PlayerState {
  switch (action.type) {
    case 'open':
      return { kind: 'loading', name: action.name, moment: momentOf(state) };
    case 'ready':
      return state.kind === 'loading' ? { kind: 'ready', name: state.name, moment: state.moment } : state;
    case 'warn':
      return state.kind === 'ready' ? { ...state, warning: action.problem } : state;
    case 'fail':
      return state.kind === 'loading' || state.kind === 'ready' ? { kind: 'error', name: state.name, problem: action.problem } : state;
    case 'note':
      return state.kind === 'empty' ? { ...state, notes: [...state.notes, action.text] } : state;
    case 'momentDone':
      return state.kind === 'loading' || state.kind === 'ready' || state.kind === 'empty' ? { ...state, moment: undefined } : state;
    case 'close':
      return initialState();
  }
}

/** The problem a `<video>` error stands for (`MediaError.code`). */
export function problemFromError(code: number | undefined): Problem {
  if (code === 4) return 'unsupported';
  if (code === 3) return 'decode';
  return 'read';
}

/** What the browser reports about a playing element's tracks; the fields are Firefox's and Chromium's own. */
export interface PlaybackFacts {
  videoWidth: number;
  /** Firefox: whether the file has sound it can play. */
  mozHasAudio?: boolean;
  /** Chromium: bytes of sound decoded so far. */
  webkitAudioDecodedByteCount?: number;
  /** Seconds played when asked; the checks mean nothing right at the start. */
  currentTime: number;
}

/**
 * After a couple of seconds of playing: a file whose picture or sound the browser cannot decode
 * often plays on without it, silently. Say so, since cards from it get no frame or no sound.
 */
export function partialPlayback(facts: PlaybackFacts): Problem | undefined {
  if (facts.currentTime < 1.5) return undefined;
  if (!facts.videoWidth) return 'noPicture';
  if (facts.mozHasAudio === false) return 'noSound';
  if (facts.webkitAudioDecodedByteCount === 0) return 'noSound';
  return undefined;
}

/** Whether a picked file is the one a moment is in (same name; a renamed copy is offered "anyway"). */
export function isMomentFile(moment: Moment | undefined, name: string): boolean {
  return Boolean(moment && moment.name === name);
}
