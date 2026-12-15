import { describe, expect, it } from 'vitest';
import { bandFromLines, defaultBand } from './band.ts';
import { BurnedInReader, focusArea } from './reader.ts';
import { background, drawText } from './synthetic.ts';
import type { OcrEngine, OcrLine, RgbaImage } from './types.ts';

const W = 640;
const H = 360;
const band = { x: 0, y: 270, width: W, height: 80 };

/** Frames of a short clip: (text or '') per sample, drawn in the band on a moving background. */
function clip(texts: string[]) {
  return texts.map((text, i) => {
    const img = background(W, H, i * 0.7, i + 3);
    if (text) drawText(img, text, 120, 295, 24);
    return { ...img, time: i * 0.25, text };
  });
}

/** Stands in for the recogniser: "reads" whatever the test says is on screen. */
class ScriptedEngine implements OcrEngine {
  current = '';
  calls = 0;
  async recognize(_image: RgbaImage): Promise<OcrLine[]> {
    this.calls++;
    return this.current ? [{ text: this.current, score: 0.97, box: { x: 110, y: 20, width: 330, height: 34 } }] : [];
  }
}

describe('burned-in reader', () => {
  it('turns frames into cues, running the recogniser only when the text changes', async () => {
    const texts = ['', '', '你今天怎么来得这么早', '你今天怎么来得这么早', '你今天怎么来得这么早', '你今天怎么来得这么早', '', '', '别担心一切都会好起来的', '别担心一切都会好起来的', '别担心一切都会好起来的', '', '', '', '', '', '', ''];
    const engine = new ScriptedEngine();
    const reader = new BurnedInReader(engine, { band, interval: 0.25 });
    for (const frame of clip(texts)) {
      engine.current = frame.text;
      await reader.push(frame);
    }
    expect(reader.cues().map((c) => [c.start, c.end, c.text])).toEqual([
      [0.375, 1.375, '你今天怎么来得这么早'],
      [1.875, 2.625, '别担心一切都会好起来的'],
    ]);
    // Two lines, each read once; empty frames and repeats cost nothing.
    expect(engine.calls).toBe(2);
    expect(reader.stats).toMatchObject({ frames: texts.length, recognised: 2, reused: 5 });
    expect(reader.finished()).toHaveLength(2);
  });

  it('re-reads a line that stays on screen every `recheck` seconds', async () => {
    const engine = new ScriptedEngine();
    const reader = new BurnedInReader(engine, { band, interval: 0.25, recheck: 1 });
    for (const frame of clip(Array.from({ length: 12 }, () => '所有人都在找那个女孩'))) {
      engine.current = frame.text;
      await reader.push(frame);
    }
    expect(engine.calls).toBe(3);
    expect(reader.cues()).toHaveLength(1);
  });

  it('compares masks around the last line read, or the band centre when nothing was read', () => {
    const mask = { width: 480, height: 60, bits: new Uint8Array(0), count: 0 };
    expect(focusArea([], 640, mask)).toEqual({ x: 160, y: 0, width: 160, height: 60 });
    const area = focusArea([{ text: 'x', score: 1, box: { x: 200, y: 10, width: 240, height: 30 } }], 640, mask);
    expect(area.x).toBeCloseTo((200 - 60) * 0.75);
    expect(area.width).toBeCloseTo((240 + 120) * 0.75);
  });
});

describe('band from recognised lines', () => {
  const region = defaultBand(1280, 720);
  const line = (y: number, height: number, text = '字幕', x = 440, width = 400, score = 0.95) => ({ text, score, box: { x, y, width, height } });

  it('wraps the centred subtitle lines, with room above for a second line', () => {
    const found = [[line(170, 40)], [], [line(168, 42)], [line(120, 40), line(170, 40)], [line(171, 39)]];
    const b = bandFromLines(found, region, 1280);
    expect(b.y).toBeLessThanOrEqual(region.y + 120);
    expect(b.y + b.height).toBeGreaterThanOrEqual(region.y + 212);
    expect(b.height).toBeLessThan(region.height);
  });

  it('ignores an off-centre sign and unsure reads; falls back to the region with nothing found', () => {
    const found = [[line(170, 40), line(10, 30, 'EXIT', 1100, 120)], [line(172, 40), line(60, 30, '??', 600, 80, 0.3)]];
    const b = bandFromLines(found, region, 1280);
    expect(b.y).toBeGreaterThan(region.y + 60);
    expect(bandFromLines([[], []], region, 1280)).toEqual(region);
  });
});
