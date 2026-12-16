import { describe, expect, it } from 'vitest';
import { background, drawText } from '../synthetic.ts';
import type { OcrCue } from '../types.ts';
import { AheadCollector, type Covered } from './collector.ts';
import { firstUnread, plan } from './plan.ts';
import { Segmenter, type Segment } from './segmenter.ts';

const W = 480;
const H = 120;
const STEP = 0.2;

/** A clip sampled every 0.2 s: the text on screen per sample ('' for none), drawn on a moving picture. */
function clip(texts: string[]) {
  return texts.map((text, i) => {
    const img = background(W, H, i * 0.5, i + 7);
    if (text) drawText(img, text, 60, 40, 24);
    return { ...img, time: i * STEP, text };
  });
}

const repeat = (text: string, n: number) => Array.from({ length: n }, () => text);

describe('segmenter', () => {
  it('cuts frames into one segment per line, edges halfway between frames, one picture per line', () => {
    const texts = [...repeat('', 4), ...repeat('abcdefgh', 6), ...repeat('', 2), ...repeat('zyxwvut', 5), ...repeat('', 3)];
    const seg = new Segmenter();
    const out: Segment[] = [];
    for (const f of clip(texts)) out.push(...seg.push(f));
    out.push(...seg.cut());
    const r = (x: number) => Math.round(x * 100) / 100;
    expect(out.map((s) => [r(s.start), r(s.end), s.times.length, !!s.image])).toEqual([
      [0, 0.7, 4, false],
      [0.7, 1.9, 6, true],
      [1.9, 2.3, 2, false],
      [2.3, 3.3, 5, true],
      [3.3, 3.9, 3, false],
    ]);
    // The picture is the line's second frame (the first may be fading in).
    expect(r(out[1]!.imageTime!)).toBe(1);
    expect(out[1]!.rect).toEqual({ x: 0, y: 0, width: W, height: H });
  });

  it('re-reads a line that stays longer than the recheck time', () => {
    const seg = new Segmenter({ recheck: 1 });
    const out: Segment[] = [];
    for (const f of clip(repeat('abcdefgh', 12))) out.push(...seg.push(f));
    out.push(...seg.cut());
    expect(out.length).toBe(3);
    expect(out.every((s) => s.image)).toBe(true);
  });

  it('cuts the run at a jump back or a long gap', () => {
    const seg = new Segmenter();
    const frames = clip(repeat('abc', 4));
    for (const f of frames) seg.push(f);
    const closed = seg.push({ ...frames[0]!, time: 30 });
    expect(closed.length).toBe(1);
    expect(closed[0]!.end).toBeCloseTo(0.7, 5);
  });

  it('reads only inside the band when one is given', () => {
    const seg = new Segmenter({ band: { x: 0, y: 30, width: W, height: 50 } });
    const out: Segment[] = [];
    for (const f of clip(['', 'abc', 'abc', 'abc', ''])) out.push(...seg.push(f));
    out.push(...seg.cut());
    const withText = out.filter((s) => s.image);
    expect(withText.length).toBe(1);
    expect(withText[0]!.image!.height).toBe(50);
    expect(withText[0]!.rect).toEqual({ x: 0, y: 30, width: W, height: 50 });
  });

  it('W41: pictures a wider part than the band it watches, and marks a picture taken only because the line lasted', () => {
    const seg = new Segmenter({ recheck: 1 });
    seg.setBand({ x: 0, y: 30, width: W, height: 50 }, { x: 0, y: 20, width: W, height: 80 });
    const out: Segment[] = [];
    for (const f of clip(['', ...repeat('abcdefgh', 8), ''])) out.push(...seg.push(f));
    out.push(...seg.cut());
    const withText = out.filter((s) => s.image);
    expect(withText.length).toBe(2);
    expect(withText[0]!.image!.height).toBe(80);
    expect(withText[0]!.rect).toEqual({ x: 0, y: 20, width: W, height: 80 });
    expect(withText.map((s) => !!s.cont)).toEqual([false, true]);
  });
});

describe('collector', () => {
  async function collect(texts: string[], { endRun = true } = {}) {
    const segmenter = new Segmenter();
    const finals: { cues: OcrCue[]; covered: Covered }[] = [];
    let calls = 0;
    const collector = new AheadCollector(
      async (_image, segment) => {
        calls++;
        // "Reads" what the clip had on screen at the segment's frames.
        const text = texts[Math.round((segment.times[1] ?? segment.times[0]!) / STEP)]!;
        // A blip is read unsurely; a short line surely (W41).
        const score = text === 'blip' ? 0.9 : text.startsWith('short') ? 0.99 : 0.95;
        return text ? [{ text, score, box: { x: 0, y: 0, width: 10, height: 10 } }] : [];
      },
      { interval: STEP },
      (cues, covered) => finals.push({ cues, covered }),
    );
    for (const f of clip(texts)) for (const s of segmenter.push(f)) await collector.add(s);
    for (const s of segmenter.cut()) await collector.add(s);
    if (endRun) collector.endRun();
    return { finals, calls, collector };
  }

  it('reads each line once and hands on final cues with the stretch they cover', async () => {
    const texts = [...repeat('', 3), ...repeat('first line', 8), ...repeat('', 3), ...repeat('second', 6), ...repeat('', 20)];
    const { finals, calls } = await collect(texts);
    const cues = finals.flatMap((f) => f.cues);
    expect(cues.map((c) => c.text)).toEqual(['first line', 'second']);
    expect(cues[0]!.start).toBeCloseTo(0.5, 5);
    expect(cues[0]!.end).toBeCloseTo(2.1, 5);
    expect(cues[1]!.start).toBeCloseTo(2.7, 5);
    expect(cues[1]!.end).toBeCloseTo(3.9, 5);
    expect(calls).toBe(2);
    const last = finals[finals.length - 1]!.covered;
    expect(last.start).toBeCloseTo(0, 5);
    expect(last.end).toBeGreaterThan(7.7);
    // Before the run ended, cues already came out final while reading went on.
    expect(finals.length).toBeGreaterThan(1);
  });

  it('keeps a line still on screen open: its stretch is not counted as read yet', async () => {
    const texts = [...repeat('', 10), ...repeat('still here', 10)];
    const { finals } = await collect(texts, { endRun: false });
    expect(finals.flatMap((f) => f.cues)).toEqual([]);
    const covered = finals[finals.length - 1]!.covered;
    expect(covered.end).toBeLessThanOrEqual(2);
  });

  it('drops a one-frame flicker', async () => {
    const texts = [...repeat('', 5), 'blip', ...repeat('', 5), ...repeat('real line', 5), ...repeat('', 10)];
    const { finals } = await collect(texts);
    expect(finals.flatMap((f) => f.cues).map((c) => c.text)).toEqual(['real line']);
  });

  it('keeps a line seen in one frame only when it was read surely (W41: fast speech)', async () => {
    const texts = [...repeat('', 5), ...repeat('real line', 5), 'short one', ...repeat('next line here', 5), ...repeat('', 10)];
    const { finals } = await collect(texts);
    expect(finals.flatMap((f) => f.cues).map((c) => c.text)).toEqual(['real line', 'short one', 'next line here']);
  });

  it('W41: a picture left unread counts as the line read before it', async () => {
    const finals: OcrCue[][] = [];
    const collector = new AheadCollector(async () => [{ text: 'still the same', score: 0.95, box: { x: 0, y: 0, width: 10, height: 10 } }], { interval: STEP }, (cues) => finals.push(cues));
    const at = (start: number, n: number) => ({ start, end: start + n * STEP, times: Array.from({ length: n }, (_, i) => start + i * STEP) });
    await collector.add({ ...at(0, 5), image: background(8, 8, 0, 1) });
    expect(collector.lastText).toBe('still the same');
    await collector.add({ ...at(1, 5), repeat: true });
    await collector.add(at(2, 5));
    collector.endRun();
    const cues = finals.flat();
    expect(cues.map((c) => c.text)).toEqual(['still the same']);
    // Its last frame (1.8 s, from the unread picture) plus half a frame step.
    expect(cues[0]!.end).toBeCloseTo(1.9, 5);
    expect(collector.lastText).toBe('');
  });
});

describe('plan', () => {
  const avail = [{ start: 0, end: 600 }];
  it('starts a little ahead of the playhead when nothing is read', () => {
    expect(plan({ now: 10, position: 0, covered: [], available: avail, window: 120 })).toEqual({ action: 'seek', to: 11.5 });
  });
  it('carries on while ahead of the playhead and past what was read', () => {
    expect(plan({ now: 12, position: 13, covered: [], available: avail, window: 120 })).toEqual({ action: 'continue' });
    expect(plan({ now: 12, position: 40, covered: [{ start: 11.5, end: 38 }], available: avail, window: 120 })).toEqual({ action: 'continue' });
  });
  it('jumps when playback overtook the copy', () => {
    expect(plan({ now: 50, position: 45, covered: [{ start: 10, end: 44 }], available: avail, window: 120 })).toEqual({ action: 'seek', to: 51.5 });
  });
  it('skips stretches already read', () => {
    expect(firstUnread([{ start: 0, end: 30 }, { start: 30.2, end: 60 }], 5)).toBeCloseTo(60, 5);
    expect(plan({ now: 5, position: 20, covered: [{ start: 0, end: 30 }, { start: 30.2, end: 60 }], available: avail, window: 120 })).toEqual({ action: 'seek', to: 60 });
  });
  it('rests when the window is full or the copy has nothing more to decode', () => {
    expect(plan({ now: 10, position: 130, covered: [{ start: 10, end: 128 }], available: avail, window: 120 })).toEqual({ action: 'rest', why: 'full' });
    expect(plan({ now: 10, position: 40, covered: [{ start: 10, end: 38 }], available: [{ start: 0, end: 40 }], window: 120 })).toEqual({ action: 'rest', why: 'waiting' });
    expect(plan({ now: 10, position: 5, covered: [], available: [{ start: 0, end: 8 }], window: 120 })).toEqual({ action: 'rest', why: 'waiting' });
  });
  it('waits for the next buffered stretch after a hole', () => {
    expect(plan({ now: 10, position: 0, covered: [{ start: 10, end: 30 }], available: [{ start: 0, end: 30 }, { start: 50, end: 80 }], window: 120 })).toEqual({ action: 'seek', to: 50 });
  });
});

describe('static text (a logo)', () => {
  it('is learnt and left out, so gaps between lines are empty and the logo does not split lines', () => {
    const texts = [...repeat('', 140), ...repeat('abcdefgh', 6), ...repeat('', 4), ...repeat('zyxwvut', 6), ...repeat('', 4)];
    const frames = texts.map((text, i) => {
      const img = background(W, H, i * 0.5, i + 7);
      drawText(img, '#@', 400, 20, 24); // a logo at the right, always there
      if (text) drawText(img, text, 60, 60, 24);
      return { ...img, time: i * STEP };
    });
    const seg = new Segmenter();
    const out: Segment[] = [];
    for (const f of frames) out.push(...seg.push(f));
    out.push(...seg.cut());
    const late = out.filter((s) => s.start > 27);
    expect(late.map((s) => !!s.image)).toEqual([true, false, true, false]);
    const logo = late[0]!.logo!;
    expect(logo.x).toBeGreaterThan(380);
    expect(logo.x + logo.width).toBeLessThan(470);
  });
});
