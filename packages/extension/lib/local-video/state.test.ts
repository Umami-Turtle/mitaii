import { describe, expect, it } from 'vitest';
import { localMomentUrl, localSource, momentQuery, parseMoment } from './source.ts';
import { initialState, isMomentFile, partialPlayback, playerReducer, problemFromError, type PlayerState } from './state.ts';

describe('the player page’s states', () => {
  it('goes from nothing to loading to ready, keeping a moment until it is used', () => {
    let s: PlayerState = initialState({ name: 'a.mkv', seconds: 61 });
    s = playerReducer(s, { type: 'open', name: 'a.mkv' });
    expect(s).toEqual({ kind: 'loading', name: 'a.mkv', moment: { name: 'a.mkv', seconds: 61 } });
    s = playerReducer(s, { type: 'ready' });
    expect(s).toEqual({ kind: 'ready', name: 'a.mkv', moment: { name: 'a.mkv', seconds: 61 } });
    s = playerReducer(s, { type: 'momentDone' });
    expect(s).toEqual({ kind: 'ready', name: 'a.mkv', moment: undefined });
    s = playerReducer(s, { type: 'warn', problem: 'noSound' });
    expect(s).toMatchObject({ kind: 'ready', warning: 'noSound' });
  });

  it('says why a file cannot play', () => {
    let s = playerReducer(initialState(), { type: 'open', name: 'a.avi' });
    s = playerReducer(s, { type: 'fail', problem: 'unsupported' });
    expect(s).toEqual({ kind: 'error', name: 'a.avi', problem: 'unsupported' });
    // Another file starts over.
    expect(playerReducer(s, { type: 'open', name: 'b.mp4' })).toMatchObject({ kind: 'loading', name: 'b.mp4' });
  });

  it('keeps notes only while waiting for a file, and ignores events out of turn', () => {
    const s = playerReducer(initialState(), { type: 'note', text: 'no video' });
    expect(s).toEqual({ kind: 'empty', moment: undefined, notes: ['no video'] });
    expect(playerReducer(s, { type: 'ready' })).toBe(s);
    expect(playerReducer(s, { type: 'fail', problem: 'read' })).toBe(s);
    expect(playerReducer(s, { type: 'close' })).toEqual(initialState());
  });

  it('reads media errors and partial playback', () => {
    expect(problemFromError(4)).toBe('unsupported');
    expect(problemFromError(3)).toBe('decode');
    expect(problemFromError(2)).toBe('read');
    expect(problemFromError(undefined)).toBe('read');
    expect(partialPlayback({ videoWidth: 0, currentTime: 0.5 })).toBeUndefined();
    expect(partialPlayback({ videoWidth: 0, currentTime: 2 })).toBe('noPicture');
    expect(partialPlayback({ videoWidth: 640, mozHasAudio: false, currentTime: 2 })).toBe('noSound');
    expect(partialPlayback({ videoWidth: 640, webkitAudioDecodedByteCount: 0, currentTime: 2 })).toBe('noSound');
    expect(partialPlayback({ videoWidth: 640, mozHasAudio: true, currentTime: 2 })).toBeUndefined();
    expect(partialPlayback({ videoWidth: 640, webkitAudioDecodedByteCount: 4096, currentTime: 2 })).toBeUndefined();
  });
});

describe('cards from a local file', () => {
  it('name the file, with no address', () => {
    expect(localSource('Show.S01E02.mkv')).toEqual({ site: 'local', id: 'local:Show.S01E02.mkv', title: 'Show.S01E02.mkv', url: '' });
  });

  it('go back to their moment through the player page', () => {
    const source = { title: 'Show S01E02 (1080p) & more.mkv', startMs: 83_400 };
    expect(momentQuery(source)).toBe('?moment=Show+S01E02+%281080p%29+%26+more.mkv&t=82');
    expect(parseMoment(momentQuery(source))).toEqual({ name: 'Show S01E02 (1080p) & more.mkv', seconds: 82 });
    expect(localMomentUrl(source, (p) => `moz-extension://id${p}`)).toBe('moz-extension://id/player.html?moment=Show+S01E02+%281080p%29+%26+more.mkv&t=82');
    expect(parseMoment('?moment=a.mkv&t=nonsense')).toEqual({ name: 'a.mkv', seconds: 0 });
    expect(parseMoment('')).toBeUndefined();
    expect(momentQuery({ title: 'a', startMs: 300 })).toBe('?moment=a&t=0');
  });

  it('jump only in the same file', () => {
    expect(isMomentFile({ name: 'a.mkv', seconds: 3 }, 'a.mkv')).toBe(true);
    expect(isMomentFile({ name: 'a.mkv', seconds: 3 }, 'b.mkv')).toBe(false);
    expect(isMomentFile(undefined, 'a.mkv')).toBe(false);
  });
});
