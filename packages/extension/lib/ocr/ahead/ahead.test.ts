// @vitest-environment jsdom
import { describe, expect, it, vi } from 'vitest';

vi.mock('wxt/browser', () => ({ browser: { storage: { local: { get: async () => ({}), set: async () => {} } } } }));

const { AheadReading, armAhead, withoutDoubles, withoutLogo } = await import('./ahead.ts');
const { AHEAD_FROM_PAGE, AHEAD_TO_PAGE, readDetail } = await import('./bridge.ts');
import type { FromPage, ToPage } from './bridge.ts';
import type { OcrCue } from '../types.ts';

/** A page-world half that answers `open` and lets the test send engine messages. */
function fakePage(answer: 'opened' | 'not-mse' | 'silent' = 'opened') {
  const received: ToPage[] = [];
  let id = '';
  const listener = (e: Event) => {
    const m = readDetail<ToPage>(e);
    if (!m) return;
    received.push(m);
    if (m.type === 'open') {
      id = m.id;
      if (answer === 'silent') return;
      const reply: FromPage = answer === 'opened' ? { type: 'opened', id, mime: 'video/webm; codecs="vp9"' } : { type: 'unavailable', id, why: 'not-mse' };
      queueMicrotask(() => document.dispatchEvent(new CustomEvent(AHEAD_FROM_PAGE, { detail: JSON.stringify(reply) })));
    }
  };
  document.addEventListener(AHEAD_TO_PAGE, listener);
  return {
    received,
    send: (message: Extract<FromPage, { type: 'engine' }>['message']) => document.dispatchEvent(new CustomEvent(AHEAD_FROM_PAGE, { detail: JSON.stringify({ type: 'engine', id, message } satisfies FromPage) })),
    close: () => document.removeEventListener(AHEAD_TO_PAGE, listener),
  };
}

function video(src: string) {
  const v = document.createElement('video');
  Object.defineProperty(v, 'currentSrc', { get: () => src });
  Object.defineProperty(v, 'currentTime', { get: () => 10, configurable: true });
  return v;
}

function target() {
  const added: { cues: readonly OcrCue[]; covered: { start: number; end: number } }[] = [];
  return {
    added,
    addAhead: (cues: readonly OcrCue[], covered: { start: number; end: number }) => void added.push({ cues, covered }),
    aheadState: () => ({ covered: [], stopped: false }),
  };
}

const tick = () => new Promise((r) => setTimeout(r, 0));
const frames = (from: number, to: number) => Array.from({ length: Math.round((to - from) / 0.2) }, (_, i) => from + i * 0.2);

describe('AheadReading (reading side)', () => {
  it('opens a copy in the page world for a media-source video, reads each picture once and hands on final cues', async () => {
    const page = fakePage();
    const t = target();
    const recognize = vi.fn(async (jpeg: string) => [{ text: jpeg === 'data:a' ? '第一句' : '第二句', score: 0.95, box: { x: 0, y: 0, width: 10, height: 10 } }]);
    const reading = new AheadReading({ video: video('blob:https://site/x'), target: t, band: 'bottom', recognize, settings: async () => ({ enabled: true, onBattery: true }) });
    await reading.start();
    await tick();
    expect(reading.status.path).toBe('page');
    expect(reading.status.mime).toContain('vp9');
    const state = page.received.find((m) => m.type === 'engine' && m.message.type === 'state');
    expect(state).toBeTruthy();
    page.send({ type: 'jump' });
    page.send({ type: 'segment', segment: { start: 11.5, end: 12, times: frames(11.6, 12) } });
    page.send({ type: 'segment', segment: { start: 12, end: 13.4, times: frames(12, 13.4), jpeg: 'data:a' } });
    page.send({ type: 'segment', segment: { start: 13.4, end: 14.6, times: frames(13.4, 14.6), jpeg: 'data:b' } });
    page.send({ type: 'segment', segment: { start: 14.6, end: 17, times: frames(14.6, 17) } });
    for (let i = 0; i < 5; i++) await tick();
    expect(recognize).toHaveBeenCalledTimes(2);
    const acks = page.received.filter((m) => m.type === 'engine' && m.message.type === 'ack');
    expect(acks.length).toBe(2);
    const cues = t.added.flatMap((a) => a.cues);
    expect(cues.map((c) => c.text)).toEqual(['第一句', '第二句']);
    expect(cues[0]!.start).toBeCloseTo(11.9, 5); // halfway between the last empty frame and the first with text
    expect(cues[1]!.end).toBeCloseTo(14.5, 5);
    expect(t.added.at(-1)!.covered.start).toBeCloseTo(11.5, 5);
    // A jump ends the run: the rest is final.
    page.send({ type: 'jump' });
    await tick();
    expect(t.added.at(-1)!.covered.end).toBeCloseTo(17, 5);
    reading.stop();
    expect(page.received.some((m) => m.type === 'engine' && m.message.type === 'stop')).toBe(true);
    page.close();
  });

  it('stays off when turned off, and on protected video', async () => {
    const page = fakePage();
    const off = new AheadReading({ video: video('blob:x'), target: target(), band: 'auto', recognize: vi.fn(), settings: async () => ({ enabled: false, onBattery: true }) });
    await off.start();
    expect(off.status).toMatchObject({ path: 'none', why: 'off' });
    const v = video('blob:x');
    Object.defineProperty(v, 'mediaKeys', { get: () => ({}) });
    const prot = new AheadReading({ video: v, target: target(), band: 'auto', recognize: vi.fn(), settings: async () => ({ enabled: true, onBattery: true }) });
    await prot.start();
    expect(prot.status).toMatchObject({ path: 'none', why: 'protected' });
    expect(page.received.filter((m) => m.type === 'open').length).toBe(0);
    page.close();
  });

  it('a recogniser failure ends the run and the stretch is left to live reading', async () => {
    const page = fakePage();
    const t = target();
    const reading = new AheadReading({ video: video('blob:y'), target: t, band: 'bottom', recognize: async () => Promise.reject(new Error('host gone')), settings: async () => ({ enabled: true, onBattery: true }) });
    await reading.start();
    await tick();
    page.send({ type: 'segment', segment: { start: 12, end: 13.4, times: frames(12, 13.4), jpeg: 'data:a' } });
    for (let i = 0; i < 3; i++) await tick();
    expect(t.added.flatMap((a) => a.cues)).toEqual([]);
    expect(page.received.filter((m) => m.type === 'engine' && m.message.type === 'ack').length).toBe(1);
    reading.stop();
    page.close();
  });

  it('W41: leaves a picture unread when its line shows before the read could end, and that stretch to live reading', async () => {
    const page = fakePage();
    const t = target();
    const v = video('blob:z');
    Object.defineProperty(v, 'paused', { get: () => false });
    const recognize = vi.fn(async () => [{ text: '第二句', score: 0.95, box: { x: 0, y: 0, width: 10, height: 10 } }]);
    const reading = new AheadReading({ video: v, target: t, band: 'bottom', recognize, settings: async () => ({ enabled: true, onBattery: true }) });
    await reading.start();
    await tick();
    // The playhead is at 10 s: a line from 10.3 s would show before a read (0.3 s at first) ended.
    page.send({ type: 'segment', segment: { start: 10.3, end: 11.5, times: frames(10.3, 11.5), jpeg: 'data:a' } });
    page.send({ type: 'segment', segment: { start: 11.5, end: 13, times: frames(11.5, 13), jpeg: 'data:b' } });
    page.send({ type: 'segment', segment: { start: 13, end: 15, times: frames(13, 15) } });
    page.send({ type: 'jump' });
    for (let i = 0; i < 5; i++) await tick();
    expect(recognize).toHaveBeenCalledTimes(1);
    expect(reading.status.late).toBe(1);
    expect(page.received.filter((m) => m.type === 'engine' && m.message.type === 'ack').length).toBe(2);
    expect(t.added.flatMap((a) => a.cues).map((c) => c.text)).toEqual(['第二句']);
    expect(Math.min(...t.added.map((a) => a.covered.start))).toBeGreaterThanOrEqual(11.5);
    reading.stop();
    page.close();
  });

  it('W41: reads raw rows with their boxes without the detector, and asks the copy for them', async () => {
    const page = fakePage();
    const t = target();
    const recognize = vi.fn(async () => []);
    const readPixels = vi.fn(async () => [{ text: '第一句', score: 0.95, box: { x: 2, y: 3, width: 40, height: 20 } }]);
    const reading = new AheadReading({ video: video('blob:w'), target: t, band: 'bottom', recognize, readPixels, settings: async () => ({ enabled: true, onBattery: true }) });
    await reading.start();
    await tick();
    const open = page.received.find((m) => m.type === 'open');
    expect(open?.type === 'open' && open.options.pixels).toBe(true);
    const pixels = { width: 60, height: 30, rgb: 'AAAA' };
    page.send({ type: 'segment', segment: { start: 12, end: 13.4, times: frames(12, 13.4), pixels, lines: [{ x: 1, y: 2, width: 50, height: 22 }], offset: { x: 100, y: 10 }, rect: { x: 0, y: 300, width: 960, height: 120 } } });
    page.send({ type: 'jump' });
    for (let i = 0; i < 5; i++) await tick();
    expect(recognize).not.toHaveBeenCalled();
    expect(readPixels).toHaveBeenCalledWith({ pixels, lines: [{ x: 1, y: 2, width: 50, height: 22 }] });
    expect(reading.readLog[0]!.read[0]!.box).toEqual({ x: 102, y: 13, width: 40, height: 20 });
    expect(t.added.flatMap((a) => a.cues).map((c) => c.text)).toEqual(['第一句']);
    reading.stop();
    page.close();
  });

  it('tells the page how much to keep', async () => {
    const page = fakePage();
    await armAhead(document, true, async () => ({ enabled: true, onBattery: true }));
    await armAhead(document, false, async () => ({ enabled: true, onBattery: true }));
    await armAhead(document, true, async () => ({ enabled: false, onBattery: true }));
    expect(page.received.map((m) => (m.type === 'keep' ? m.bytes > 0 : null))).toEqual([true, false, false]);
    page.close();
  });
});

describe('withoutDoubles (W41)', () => {
  const line = (text: string, x: number, y: number, width: number, height: number, score = 0.9) => ({ text, score, box: { x, y, width, height } });
  it('keeps one reading of a line read from two overlapping boxes, the longer', () => {
    expect(withoutDoubles([line('我忘了', 300, 20, 90, 30), line('我忘了。', 296, 18, 110, 34)]).map((l) => l.text)).toEqual(['我忘了。']);
    expect(withoutDoubles([line('一样', 300, 20, 60, 30, 0.8), line('一样', 302, 21, 60, 30, 0.95)]).map((l) => l.score)).toEqual([0.95]);
  });
  it('keeps the two rows of a two-line subtitle and pieces side by side', () => {
    expect(withoutDoubles([line('第一行', 300, 10, 90, 30), line('第二行', 300, 45, 90, 30), line('右边', 420, 10, 60, 30)]).length).toBe(3);
  });
});

describe('withoutLogo', () => {
  const line = (text: string, x: number, width: number) => ({ text, score: 0.95, box: { x, y: 60, width, height: 30 } });

  it('leaves out what was read inside the logo and keeps the line', () => {
    const lines = [line('多数 第一人称', 860, 90), line('我们明天一起去看电影吧。', 300, 360)];
    expect(withoutLogo(lines, { x: 850, y: 50, width: 110, height: 50 }).map((l) => l.text)).toEqual(['我们明天一起去看电影吧。']);
  });

  it('keeps a line that only touches the logo, and everything when there is none', () => {
    const lines = [line('一句很长的字幕一直写到右边', 400, 500)];
    expect(withoutLogo(lines, { x: 850, y: 50, width: 110, height: 50 })).toEqual(lines);
    expect(withoutLogo(lines, undefined)).toBe(lines);
  });
});
