// W63 (ACQ-23): sound heard without a break stays in one piece although the video's clock is reported unevenly.
import { describe, expect, it } from 'vitest';
import { Timeline } from '../lib/capture/timeline.ts';
import { unbroken } from '../lib/watch/unbroken.ts';

/** A minute played at `rate`, the position read every 100 ms and off by up to `jitter` ms, as Firefox reports it. */
function played(rate: number, jitter: number): Timeline {
  const timeline = new Timeline();
  for (let i = 0; i <= 600; i++) timeline.observe(i * 100, i * 100 * rate + (((i * 7919) % 101) / 50 - 1) * jitter, rate, true);
  return timeline;
}
const lengths = (pieces: { wallFrom: number; wallTo: number }[]) => pieces.map((p) => p.wallTo - p.wallFrom);

describe('uneven clocks', () => {
  it.each([
    [1, 30],
    [1, 100],
    [2, 30],
    [2, 60],
    [2, 100],
  ])('at speed %d, up to %d ms off: six seconds are one piece, at the right place', (rate, jitter) => {
    const { pieces } = played(rate, jitter).cover(30_000, 36_000);
    const joined = unbroken(pieces);
    expect(joined).toHaveLength(1);
    expect(Math.abs(lengths(joined)[0]! * rate - 6000)).toBeLessThanOrEqual(2 * jitter + 1);
    expect(Math.abs(joined[0]!.mediaFrom - joined[0]!.wallFrom * rate)).toBeLessThanOrEqual(jitter + 1);
  });

  it('without joining, the bits are too short for the detector', () => {
    expect(Math.max(...lengths(played(2, 60).cover(30_000, 36_000).pieces))).toBeLessThan(400);
  });

  it('a jump and a pause stay breaks', () => {
    const timeline = new Timeline();
    for (let i = 0; i <= 30; i++) timeline.observe(i * 100, i * 100, 1, true);
    for (let i = 31; i <= 60; i++) timeline.observe(i * 100, i * 100 + 1500, 1, true);
    expect(unbroken(timeline.cover(0, 7500).pieces)).toHaveLength(2);
    const paused = new Timeline();
    for (let i = 0; i <= 30; i++) paused.observe(i * 100, i * 100, 1, true);
    for (let i = 31; i <= 60; i++) paused.observe(i * 100, 3000, 1, false);
    for (let i = 61; i <= 90; i++) paused.observe(i * 100, (i - 30) * 100, 1, true);
    expect(unbroken(paused.cover(0, 6000).pieces)).toHaveLength(2);
  });
});
