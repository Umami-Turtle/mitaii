/** The review inbox's "No audio" flag says why for cards saved from copy-protected videos (MINE-06, W32). */
import { describe, expect, it } from 'vitest';
import { flagText } from '../../entrypoints/review/text.ts';
import type { Scene } from '../../lib/cards.ts';

const scene = (extra: Partial<Scene>): Scene => ({ id: 's', sentence: 'Das Haus.', marks: [], source: { site: 'web', id: 'v', title: 't', url: 'u', startMs: 0, endMs: 1000 }, hasFrame: true, at: 0, ...extra });

describe('flagText', () => {
  it('says why a protected video gave no sound, per browser', () => {
    expect(flagText('audio', { scenes: [scene({ hasAudio: false, audioMissing: 'protectedFirefox' })] })).toEqual({ title: 'No audio', detail: expect.stringMatching(/Firefox cannot record the sound of protected videos/) });
    expect(flagText('audio', { scenes: [scene({ hasAudio: false, audioMissing: 'protectedNeedsTab' })] }).detail).toMatch(/Record this tab’s sound for cards/);
  });

  it('keeps the general text otherwise', () => {
    expect(flagText('audio', { scenes: [scene({ hasAudio: false })] }).detail).toBe('The audio of this line could not be saved.');
    expect(flagText('audio').detail).toBe('The audio of this line could not be saved.');
  });
});
