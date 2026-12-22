// W63 (ACQ-22, ACQ-23): what a sync fix does to the lines, with the real engine.
import { readFile } from 'node:fs/promises';
import { initEngine, type Cue } from '@mitaii/engine';
import { beforeAll, describe, expect, it, vi } from 'vitest';

vi.mock('wxt/browser', () => ({ browser: {} }));
vi.mock('../lib/languages.ts', () => ({ engineReady: async () => {} }));
const { moveCues, syncHandler } = await import('../lib/watch/sync-handler.ts');

beforeAll(async () => {
  await initEngine(await readFile(new URL('../../engine/pkg/mitaii_wasm_bg.wasm', import.meta.url)));
});

const cues: Cue[] = [0, 60_000, 600_000].map((startMs, i) => ({ startMs: startMs + 5000, endMs: startMs + 7000, text: `line ${i}` }));
const starts = (list: Cue[]) => list.map((c) => c.startMs);

describe('moving the lines', () => {
  it('moves every line, on top of how they were shown', () => {
    expect(starts(moveCues(cues, { offsetMs: 0, ratio: 1 }, { offsetMs: -2300, ratio: 1, shiftMs: -2300 }))).toEqual([2700, 62_700, 602_700]);
    expect(starts(moveCues(cues, { offsetMs: 1000, ratio: 1 }, { offsetMs: -2300, ratio: 1, shiftMs: -2300 }))).toEqual([3700, 63_700, 603_700]);
  });

  it('puts a file made for another frame rate right', () => {
    const [a, , c] = starts(moveCues(cues, { offsetMs: 0, ratio: 1 }, { offsetMs: 0, ratio: 25 / 23.976, shiftMs: 0 }));
    expect(a).toBeCloseTo(5000 * (25 / 23.976), -1);
    expect(c).toBeCloseTo(605_000 * (25 / 23.976), -1);
  });

  it('after a cut moves only the lines from there on, and leaves the file as it was', () => {
    const moved = moveCues(cues, { offsetMs: 0, ratio: 1 }, { offsetMs: 40_000, ratio: 1, shiftMs: 40_000, fromMs: 300_000 });
    expect(starts(moved)).toEqual([5000, 65_000, 645_000]);
    expect(starts(cues)).toEqual([5000, 65_000, 605_000]);
  });
});

describe('asking the engine about what was heard', () => {
  it('answers for times that are not whole milliseconds, as the video and the sound give them', async () => {
    // Uneven lines, said 2.3 s earlier than the file says; heard in looks of about six seconds at double speed.
    let at = 4000;
    const lines: Cue[] = Array.from({ length: 50 }, (_, i) => {
      const startMs = (at += 1200 + ((i * 7919) % 3700));
      at += 1100 + ((i * 6007) % 2300);
      return { startMs, endMs: at, text: `line ${i}` };
    });
    const speech = lines.map((l) => ({ startMs: l.startMs - 2300 + 0.4371, endMs: l.endMs - 2300 + 0.8113 }));
    const heard = Array.from({ length: Math.floor(at / 6000) }, (_, i) => ({ startMs: i * 6000.137, endMs: (i + 1) * 6000.137 + 0.02 }));
    const check = await (syncHandler({ type: 'watch:check', cues: lines, heard, speech }, {} as never) as Promise<import('@mitaii/engine').HeardCheck>);
    expect(check.sure).toBe(true);
    expect(Math.abs(check.offsetMs + 2300)).toBeLessThan(200);
  });
});
