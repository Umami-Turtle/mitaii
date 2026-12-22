// @vitest-environment jsdom
// W71: a fix finds its line in another file of the episode (SUB-81); no card sound in the wrong language (ACQ-31).
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { LineCapture } from '../lib/capture/line-capture.ts';
import type { CaptureMessage } from '../lib/capture/messages.ts';
import { flagText } from '../entrypoints/review/text.ts';

vi.mock('wxt/browser', () => ({ browser: { storage: { local: { get: async () => ({}), set: async () => {} } }, runtime: { sendMessage: async () => ({ ok: true }) } } }));
const { applyFixes, findElsewhere, refOf } = await import('../lib/subtitle-memory/fixes.ts');

type Line = [number, string];
const track = (lines: Line[]) => lines.map(([startMs, text]) => ({ startMs, endMs: startMs + 2000, text }));

describe('a fix in another file of the episode', () => {
  const first = track([[1000, 'Hallo.'], [4000, 'Ich habe heute leider keine Zeit.'], [7000, 'Ja.'], [10_000, 'Wir gehen ins Kino.'], [13_000, 'Ja.'], [16_000, 'Das Wetter ist schön.']]);
  // Another release: 90 s of recap in front, other dots and dashes.
  const other = first.map((c) => ({ ...c, startMs: c.startMs + 90_000, endMs: c.endMs + 90_000, text: c.text === 'Ich habe heute leider keine Zeit.' ? '- Ich habe heute leider\nkeine Zeit …' : c.text }));
  const at = (i: number) => refOf(first[i]!, first, i);
  const fix = (cues: typeof first, ops: Parameters<typeof applyFixes>[1]) => { const r = applyFixes(cues, ops); return { lines: r.cues.map((c) => c.text), cues: r.cues, missing: r.missing }; };

  it('takes the new words over and leaves the file its own times', () => {
    const ops = [{ kind: 'edit' as const, at: at(1), text: 'Ich habe heute leider gar keine Zeit.', startMs: 4300, when: 1 }];
    expect(fix(first, ops).cues[1]).toMatchObject({ startMs: 4300, text: 'Ich habe heute leider gar keine Zeit.' });
    expect(fix(other, ops).cues[1]).toMatchObject({ startMs: 94_000, endMs: 96_000, text: 'Ich habe heute leider gar keine Zeit.', fixed: true });
  });

  it('leaves out a fix of the times only, which were the other file’s', () => {
    expect(fix(other, [{ kind: 'edit', at: at(3), startMs: 9000, when: 1 }])).toMatchObject({ missing: 1, lines: other.map((c) => c.text) });
  });

  it('tells lines with the same words apart by the lines around them, and leaves unclear ones alone', () => {
    expect(fix(other, [{ kind: 'edit', at: at(4), text: 'Ja!', when: 1 }]).lines).toEqual(expect.arrayContaining(['Ja.', 'Ja!']));
    expect(fix(other, [{ kind: 'edit', at: at(4), text: 'Ja!', when: 1 }]).lines[4]).toBe('Ja!');
    // As kept before this was known, without the lines around.
    expect(fix(other, [{ kind: 'edit', at: { startMs: 13_000, text: 'Ja.' }, text: 'Ja!', when: 1 }])).toMatchObject({ missing: 1 });
    // The only short line, but minutes away and among other lines: another moment.
    expect(findElsewhere(track([[600_000, 'Hallo!'], [610_000, 'Wer ist da?']]), at(0))).toBe(-1);
    expect(findElsewhere(other, { startMs: 0, text: '…' })).toBe(-1);
  });

  it('joins and cuts there too, the cut at the same place in the words', () => {
    const joined = fix(other, [{ kind: 'merge', at: at(3), next: at(4), when: 1 }]);
    expect(joined.lines[3]).toBe('Wir gehen ins Kino. Ja.');
    expect(joined.cues[3]).toMatchObject({ startMs: 100_000, endMs: 105_000 });
    const cut = fix(other, [{ kind: 'split', at: at(5), offset: 11, splitMs: 17_000, when: 1 }]);
    expect(cut.lines.slice(5)).toEqual(['Das Wetter', 'ist schön.']);
    expect(cut.cues[6]!.startMs).toBeGreaterThan(106_000);
    expect(cut.cues[6]!.startMs).toBeLessThan(108_000);
    // Written differently there: no place to cut.
    expect(fix(other, [{ kind: 'split', at: at(1), offset: 9, splitMs: 5000, when: 1 }]).missing).toBe(1);
  });
});

describe('sound in another language than the line', () => {
  beforeEach(() => void vi.useFakeTimers());
  afterEach(() => void vi.useRealTimers());

  it('is left out of the card, said once, and written on every card', async () => {
    const sent: CaptureMessage[] = [];
    let other: string | undefined = 'English';
    const tap = { state: 'running', start: async () => {}, dispose() {}, outputTrack: () => 'the track' };
    const capture = new LineCapture(document.createElement('video'), {
      tap: tap as never,
      frameSource: { thumbnail: () => new Uint8Array(576), snapshot: () => ({}), isBlack: () => false, encode: () => 'data:image/jpeg;base64,x' } as never,
      settingsStore: { get: async () => ({}), set: async () => {} },
      send: (async (m: CaptureMessage) => { sent.push(m); return true; }) as never,
      otherSound: () => other,
      maxWaitMs: 10,
    });
    const make = async (id: string) => { const { audio } = await capture.captureLine({ startMs: 0, endMs: 1000 }); return capture.saveAudio(audio, id, `${id}-scene`); };
    const first = make('a');
    await vi.runOnlyPendingTimersAsync();
    expect(await first).toMatch(/playing in English/);
    expect(await make('b')).toBeUndefined();
    expect(sent.filter((m) => m.type === 'capture:audioMissing')).toEqual(['a', 'b'].map((id) => ({ type: 'capture:audioMissing', cardId: id, sceneId: `${id}-scene`, reason: 'otherLanguage' })));
    // The learner switched the sound: recorded as ever.
    other = undefined;
    const third = make('c');
    await vi.advanceTimersByTimeAsync(5000);
    expect(await third).not.toMatch(/English/);
    expect(sent.filter((m) => m.type === 'capture:audioMissing')).toHaveLength(2);
    capture.dispose();
  });

  it('is explained in the review inbox', () => {
    expect(flagText('audio', { scenes: [{ audioMissing: 'otherLanguage' }] } as never).detail).toMatch(/another language/);
  });
});
