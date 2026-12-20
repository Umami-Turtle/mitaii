// @vitest-environment jsdom
/**
 * Wave 10 (W53), the subtitle toolbox's rules: fixing lines and keeping the fixes (SUB-70), the track
 * saved with its timing (SUB-71), the cover bar's place (SUB-14), the difficulty map (SUB-15), skipping
 * silences (SUB-24), lines top to bottom (SUB-26), mitaii's fullscreen (SUB-74), copy protection noticed
 * (SUB-67), machine-made lines (ACQ-08) and replaying a moment on any site (PLAT-24).
 */
import type { Cue } from '@mitaii/engine/view';
import type { FixOp } from '../lib/subtitle-memory/fixes.ts';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const store = new Map<string, unknown>();
const session = new Map<string, unknown>();
const area = (map: Map<string, unknown>) => ({
  get: vi.fn(async (keys?: string | string[] | null) => {
    const list = keys == null ? [...map.keys()] : Array.isArray(keys) ? keys : [keys];
    return Object.fromEntries(list.filter((k) => map.has(k)).map((k) => [k, structuredClone(map.get(k))]));
  }),
  set: vi.fn(async (items: Record<string, unknown>) => {
    for (const [k, v] of Object.entries(items)) map.set(k, structuredClone(v));
  }),
  remove: vi.fn(async (key: string) => void map.delete(key)),
});
const sendMessage = vi.fn(async (_message: unknown): Promise<unknown> => undefined);
const fakeBrowser = {
  storage: { local: area(store), session: area(session), onChanged: { addListener: vi.fn(), removeListener: vi.fn() } },
  runtime: { sendMessage, getURL: (path: string) => `chrome-extension://test${path}` },
};
vi.mock('wxt/browser', () => ({ browser: fakeBrowser }));

const fixes = await import('../lib/subtitle-memory/fixes.ts');
const { formatTime, parseTime } = await import('../lib/overlay/line-editor.ts');
const cover = await import('../lib/overlay/cover-bar.ts');
const difficulty = await import('../lib/overlay/difficulty.ts');
const silences = await import('../lib/overlay/silences.ts');
const vertical = await import('../lib/overlay/vertical.ts');
const drm = await import('../lib/overlay/drm.ts');
const fullscreen = await import('../lib/overlay/fullscreen.ts');
const machine = await import('../lib/overlay/machine.ts');
const moment = await import('../lib/adapters/moment.ts');
const toolbox = await import('../lib/overlay/toolbox.ts');
const sourceLines = await import('../lib/overlay/source-lines.ts');

const cue = (startMs: number, endMs: number, text: string, extra: Partial<Cue> = {}): Cue => ({ startMs, endMs, text, ...extra });

beforeEach(() => {
  store.clear();
  session.clear();
});

// ---------------------------------------------------------------- SUB-70

describe('fixing lines (SUB-70)', () => {
  const track = [cue(1000, 3000, 'Hallo Welt'), cue(3200, 5000, 'wie geht'), cue(5100, 7000, 'es dir?'), cue(8000, 9000, 'Gut.')];
  const at = (i: number) => fixes.refOf(track[i]!);

  it('changes a line’s words and times, keeping the track as it came', () => {
    const r = fixes.applyFixes(track, [{ kind: 'edit', at: at(0), text: 'Hallo, Welt!', endMs: 3100, when: 1 }]);
    expect(r.cues[0]).toMatchObject({ text: 'Hallo, Welt!', startMs: 1000, endMs: 3100, fixed: true });
    expect(track[0]!.text).toBe('Hallo Welt');
    expect(r).toMatchObject({ applied: 1, missing: 0 });
  });

  it('keeps lines in time order when a start moves past another line', () => {
    const r = fixes.applyFixes(track, [{ kind: 'edit', at: at(3), startMs: 4000, endMs: 4500, when: 1 }]);
    expect(r.cues.map((c) => c.text)).toEqual(['Hallo Welt', 'wie geht', 'Gut.', 'es dir?']);
  });

  it('drops the word times of a line whose words changed, keeps them when only times did', () => {
    const timed = [cue(0, 2000, 'a b', { words: [{ text: 'a', startMs: 0 }, { text: ' b', startMs: 900 }] })];
    expect(fixes.applyFixes(timed, [{ kind: 'edit', at: fixes.refOf(timed[0]!), text: 'a c', when: 1 }]).cues[0]!.words).toBeUndefined();
    expect(fixes.applyFixes(timed, [{ kind: 'edit', at: fixes.refOf(timed[0]!), endMs: 2500, when: 1 }]).cues[0]!.words).toHaveLength(2);
  });

  it('joins a line with the next, with a space or, in Japanese and Chinese, without', () => {
    const r = fixes.applyFixes(track, [{ kind: 'merge', at: at(1), next: at(2), when: 1 }]);
    expect(r.cues).toHaveLength(3);
    expect(r.cues[1]).toMatchObject({ text: 'wie geht es dir?', startMs: 3200, endMs: 7000, fixed: true });
    expect(fixes.joinTexts('今日は、', 'いい天気')).toBe('今日は、いい天気');
    expect(fixes.joinTexts('你好，', '朋友')).toBe('你好，朋友');
  });

  it('splits a line at a place in its text, timed by the share of its letters', () => {
    const line = cue(0, 4000, 'eins zwei drei vier');
    expect(fixes.splitTime(line, 10)).toBe(Math.round((4000 * 8) / 16));
    const r = fixes.applyFixes([line], [{ kind: 'split', at: fixes.refOf(line), offset: 10, splitMs: 2000, when: 1 }]);
    expect(r.cues.map((c) => [c.text, c.startMs, c.endMs])).toEqual([
      ['eins zwei', 0, 2000],
      ['drei vier', 2000, 4000],
    ]);
  });

  it('splits the word times with the line', () => {
    const line = cue(0, 2000, 'a b', { words: [{ text: 'a', startMs: 0 }, { text: ' b', startMs: 1200 }] });
    const r = fixes.applyFixes([line], [{ kind: 'split', at: fixes.refOf(line), offset: 1, splitMs: 1000, when: 1 }]);
    expect(r.cues[0]!.words).toEqual([{ text: 'a', startMs: 0 }]);
    expect(r.cues[1]!.words).toEqual([{ text: ' b', startMs: 1200 }]);
  });

  it('leaves out a fix whose line is not in the track, and one that would make no sense', () => {
    const r = fixes.applyFixes(track, [
      { kind: 'edit', at: { startMs: 1000, text: 'Something else' }, text: 'x', when: 1 },
      { kind: 'merge', at: at(1), next: at(3), when: 2 },
      { kind: 'split', at: at(0), offset: 0, splitMs: 2000, when: 3 },
      { kind: 'edit', at: at(0), startMs: 4000, endMs: 3000, when: 4 },
    ]);
    expect(r).toMatchObject({ applied: 0, missing: 4 });
    expect(r.cues.map((c) => c.text)).toEqual(track.map((c) => c.text));
  });

  it('finds a line again in a copy of the track timed a few milliseconds apart', () => {
    expect(fixes.findLine([cue(1012, 3000, 'Hallo  Welt')], { startMs: 1000, text: 'Hallo Welt' })).toBe(0);
    expect(fixes.findLine([cue(1100, 3000, 'Hallo Welt')], { startMs: 1000, text: 'Hallo Welt' })).toBe(-1);
  });

  it('lays several fixes over the track in the order they were made', () => {
    const edit: FixOp = { kind: 'edit', at: at(1), text: 'wie geht’s', when: 1 };
    const merge: FixOp = { kind: 'merge', at: { startMs: 3200, text: 'wie geht’s' }, next: at(2), when: 2 };
    expect(fixes.applyFixes(track, [edit, merge]).cues[1]!.text).toBe('wie geht’s es dir?');
  });

  it('keeps fixes per title, forgets a title with none, and the oldest titles past the limit', async () => {
    const op: FixOp = { kind: 'edit', at: at(0), text: 'x', when: 1 };
    await fixes.saveFixes('yt:a', [op], 10);
    expect(await fixes.loadFixes('yt:a')).toEqual([op]);
    // Undo is saving the list without its last fix.
    await fixes.saveFixes('yt:a', [], 11);
    expect(await fixes.loadFixes('yt:a')).toEqual([]);
    expect(store.get(fixes.FIXES_KEY)).toEqual({});
    for (let i = 0; i <= fixes.MAX_TITLES; i++) await fixes.saveFixes(`t${i}`, [op], i);
    const kept = store.get(fixes.FIXES_KEY) as Record<string, unknown>;
    expect(Object.keys(kept)).toHaveLength(fixes.MAX_TITLES);
    expect(kept.t0).toBeUndefined();
    expect(kept[`t${fixes.MAX_TITLES}`]).toBeDefined();
  });

  it('travels in backups: a restore puts the backup’s fixes in place of today’s', async () => {
    const op: FixOp = { kind: 'edit', at: at(0), text: 'x', when: 1 };
    store.delete(fixes.FIXES_KEY);
    await fixes.saveFixes('yt:a', [op], 10);
    const backup = await fixes.dumpFixes();
    expect(backup).toEqual({ 'yt:a': { ops: [op], updated: 10 } });
    await fixes.saveFixes('yt:b', [op], 11);
    // Damaged entries are left out.
    expect(await fixes.restoreFixes({ ...backup, broken: { ops: 'no' }, empty: { ops: [] } })).toBe(1);
    expect(await fixes.loadFixes('yt:a')).toEqual([op]);
    expect(await fixes.loadFixes('yt:b')).toEqual([]);
    expect(await fixes.restoreFixes(null)).toBe(0);
    expect(await fixes.loadFixes('yt:a')).toEqual([]);
  });

  it('reads and writes the times the editor shows', () => {
    expect(formatTime(62_500)).toBe('1:02.5');
    expect(formatTime(3_723_250)).toBe('1:02:03.25');
    expect(formatTime(5000)).toBe('0:05');
    expect(parseTime('1:02.5')).toBe(62_500);
    expect(parseTime('1:02,5')).toBe(62_500);
    expect(parseTime('62.5')).toBe(62_500);
    expect(parseTime('00:01:02,500')).toBe(62_500);
    expect(parseTime('1:02:03.25')).toBe(3_723_250);
    for (const bad of ['', 'abc', '1:75', '1:2:3:4', '-3']) expect(parseTime(bad), bad).toBeUndefined();
    for (const ms of [0, 999, 61_001, 3_600_000]) expect(parseTime(formatTime(ms))).toBe(ms);
  });
});

// ---------------------------------------------------------------- SUB-71

describe('saving the track (SUB-71)', () => {
  const lines = [cue(500, 1500, 'Eins'), cue(2000, 3000, 'Zwei\nund drei', { speaker: 'Anna' }), cue(4000, 5000, 'a < b & c --> d')];

  it('writes SRT with the offset and speed built into every time', () => {
    const srt = fixes.exportCues(lines, { offsetMs: 1000, ratio: 2 }, 'srt');
    expect(srt.split('\n').slice(0, 7)).toEqual(['1', '00:00:02,000 --> 00:00:04,000', 'Eins', '', '2', '00:00:05,000 --> 00:00:07,000', 'Zwei']);
  });

  it('clips a line starting before the video and leaves out one ending before it', () => {
    const srt = fixes.exportCues(lines, { offsetMs: -1000, ratio: 1 }, 'srt');
    expect(srt.startsWith('1\n00:00:00,000 --> 00:00:00,500\nEins')).toBe(true);
    const gone = fixes.exportCues(lines, { offsetMs: -1600, ratio: 1 }, 'srt');
    expect(gone.startsWith('1\n00:00:00,400 --> 00:00:01,400\nZwei')).toBe(true);
  });

  it('writes WebVTT with speakers as voices and the text made safe', () => {
    const vtt = fixes.exportCues(lines, { offsetMs: 0, ratio: 1 }, 'vtt');
    expect(vtt.startsWith('WEBVTT\n\n00:00:00.500 --> 00:00:01.500\nEins\n')).toBe(true);
    expect(vtt).toContain('<v Anna>Zwei\nund drei');
    expect(vtt).toContain('a &lt; b &amp; c → d');
  });

  it('names the file after the title and language', () => {
    expect(fixes.exportName('Folge 1: "Der Anfang"', 'de', 'srt')).toBe('Folge 1 Der Anfang.de.srt');
    expect(fixes.exportName('', 'ja', 'vtt')).toBe('subtitles.ja.vtt');
  });
});

// ---------------------------------------------------------------- SUB-14

describe('the cover bar (SUB-14)', () => {
  it('stays inside the video and keeps a least size', () => {
    expect(cover.clampCover({ left: -5, top: 99, width: 2, height: 1 })).toEqual({ left: 0, top: 100 - cover.MIN_H, width: cover.MIN_W, height: cover.MIN_H });
    expect(cover.clampCover({ left: 50, top: 10, width: 80, height: 10 })).toEqual({ left: 20, top: 10, width: 80, height: 10 });
  });

  it('is remembered per site and per title, the title’s place first', () => {
    const memory = toolbox.normalizeMemory(undefined);
    expect(cover.coverFor(memory, 'www.example.com', 'web:a')).toEqual({ ...cover.DEFAULT_COVER, on: false });
    cover.rememberCover(memory, 'www.example.com', 'web:a', { left: 5, top: 70, width: 90, height: 20, on: true });
    // Another title on the site starts from the site's place.
    expect(cover.coverFor(memory, 'example.com', 'web:b')).toEqual({ left: 5, top: 70, width: 90, height: 20, on: true });
    cover.rememberCover(memory, 'example.com', 'web:b', { left: 10, top: 10, width: 30, height: 10, on: false });
    expect(cover.coverFor(memory, 'example.com', 'web:a')).toMatchObject({ left: 5, on: true });
    expect(cover.coverFor(memory, 'example.com', 'web:b')).toMatchObject({ left: 10, on: false });
    expect(cover.coverFor(memory, 'example.com', 'web:c')).toMatchObject({ left: 10, on: false });
  });

  it('moves with the arrows and grows with Shift and the arrows, Delete puts it away', () => {
    const g = { left: 10, top: 78, width: 80, height: 14 };
    expect(cover.coverKey(g, 'ArrowUp', false)).toEqual({ ...g, top: 77 });
    expect(cover.coverKey(g, 'ArrowRight', false)).toEqual({ ...g, left: 11 });
    expect(cover.coverKey(g, 'ArrowDown', true)).toEqual({ ...g, height: 15 });
    expect(cover.coverKey({ ...g, left: 20 }, 'ArrowRight', true)).toEqual({ ...g, left: 20, width: 80 });
    expect(cover.coverKey(g, 'Delete', false)).toBe('hide');
    expect(cover.coverKey(g, ' ', false)).toBeUndefined();
  });

  it('takes only its own keys from the overlay', () => {
    const el = document.createElement('div');
    el.dataset.ownKeys = cover.OWN_KEYS;
    const inner = el.appendChild(document.createElement('span'));
    expect(cover.ownsKey(inner, 'ArrowLeft')).toBe(true);
    expect(cover.ownsKey(inner, ' ')).toBe(false);
    el.dataset.ownKeys = 'true';
    expect(cover.ownsKey(inner, ' ')).toBe(true);
    expect(cover.ownsKey(document.body, 'ArrowLeft')).toBe(false);
  });

  it('is drawn where it was left, and says when the learner moves it', () => {
    const changed = vi.fn();
    const bar = new cover.CoverBar(changed);
    bar.show({ left: 5, top: 70, width: 90, height: 20, on: true });
    expect(bar.on).toBe(true);
    expect(bar.el.style.left).toBe('5%');
    bar.el.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowLeft', bubbles: true }));
    expect(changed).toHaveBeenLastCalledWith({ left: 4, top: 70, width: 90, height: 20, on: true });
    bar.el.dispatchEvent(new KeyboardEvent('keydown', { key: 'Delete', bubbles: true }));
    expect(bar.on).toBe(false);
    expect(changed).toHaveBeenLastCalledWith({ left: 4, top: 70, width: 90, height: 20, on: false });
  });
});

// ---------------------------------------------------------------- SUB-15

describe('the difficulty map (SUB-15)', () => {
  const s = (startMs: number, unknown: number, words: number, index = 0) => ({ startMs, endMs: startMs + 2000, unknown, words, index });

  it('calls a line hard by its unknown words and their share', () => {
    expect(difficulty.isHard({ unknown: 2, words: 6 })).toBe(true);
    expect(difficulty.isHard({ unknown: 2, words: 10 })).toBe(false);
    expect(difficulty.isHard({ unknown: 4, words: 40 })).toBe(true);
    expect(difficulty.isHard({ unknown: 1, words: 1 })).toBe(false);
    expect(difficulty.densityOf({ unknown: 0, words: 0 })).toBe(0);
  });

  it('draws the densest line in each part of the video, nothing where all is known', () => {
    const parts = difficulty.strip([s(0, 0, 5), s(50_000, 3, 6), s(52_000, 1, 10)], 100_000, 10);
    expect(parts.filter((p) => p > 0)).toHaveLength(1);
    expect(parts[5]).toBeGreaterThan(0.5);
    expect(difficulty.gradient(new Array(10).fill(0))).toBe('none');
    expect(difficulty.gradient(parts)).toContain('linear-gradient');
  });

  it('joins hard lines close together and keeps the hardest stretches, in time order', () => {
    const spots = difficulty.hardSpots([s(0, 3, 6, 0), s(4000, 3, 6, 1), s(60_000, 5, 8, 2), s(120_000, 2, 6, 3)], 2);
    expect(spots).toEqual([
      { startMs: 0, endMs: 6000, index: 0, unknown: 6, lines: 2 },
      { startMs: 60_000, endMs: 62_000, index: 2, unknown: 5, lines: 1 },
    ]);
    expect(difficulty.hardSpots([s(0, 0, 6), s(5000, 1, 8)])).toEqual([]);
  });

  it('draws spots too close for a 24 px button each as one', () => {
    const spot = (startMs: number, unknown: number) => ({ startMs, endMs: startMs + 3000, index: 0, unknown, lines: 1 });
    // 9% of ten minutes is 54 s.
    expect(difficulty.spreadSpots([spot(0, 4), spot(30_000, 5), spot(100_000, 6)], 600_000)).toEqual([
      { startMs: 0, endMs: 33_000, index: 0, unknown: 9, lines: 2 },
      { startMs: 100_000, endMs: 103_000, index: 0, unknown: 6, lines: 1 },
    ]);
  });

  it('shows buttons for the hard stretches that jump there', () => {
    const jump = vi.fn();
    const map = new difficulty.DifficultyMap(jump);
    map.update([s(30_000, 4, 6, 3)], 60_000);
    const spot = map.el.querySelector<HTMLButtonElement>('.diffmap-spot')!;
    expect(spot.style.getPropertyValue('--at')).toBe('50.00%');
    expect(spot.getAttribute('aria-label')).toBeTruthy();
    spot.click();
    expect(jump).toHaveBeenCalledWith(30_000);
    expect(map.empty).toBe(false);
    map.update([s(30_000, 0, 6)], 60_000);
    expect(map.empty).toBe(true);
  });
});

// ---------------------------------------------------------------- SUB-24

describe('skipping silences (SUB-24)', () => {
  const track = [cue(1000, 3000, 'Hallo'), cue(3500, 5000, 'Na?'), cue(12_000, 14_000, 'Da bist du.'), cue(15_000, 16_000, '[Musik]'), cue(16_100, 17_000, '♪ la la ♪'), cue(25_000, 26_000, 'Ende.')];

  it('finds a long gap between spoken lines, with room left before the next', () => {
    expect(silences.gapAt(track, 6000, 4000)).toEqual({ fromMs: 5000, toMs: 12_000 });
    expect(silences.gapAt(track, 4000, 4000)).toBeUndefined(); // a line is playing
    expect(silences.gapAt(track, 3200, 4000)).toBeUndefined(); // a short gap
    expect(silences.gapAt(track, 5300, 4000)).toBeUndefined(); // the line just ended
    expect(silences.gapAt(track, 11_000, 4000)).toBeUndefined(); // the next one is about to start
  });

  it('counts music and lines that are only a sound as silence', () => {
    expect(silences.gapAt(track, 15_500, 4000)).toEqual({ fromMs: 14_000, toMs: 25_000 });
    expect(silences.gapLine(cue(0, 1, 'la la'), '♪ la la ♪')).toBe(true);
    expect(silences.gapLine(cue(0, 1, 'Ja'), 'Ja')).toBe(false);
  });

  it('skips the start before the first line, never past the last', () => {
    expect(silences.gapAt([cue(10_000, 12_000, 'Hallo')], 2000, 4000)).toEqual({ fromMs: 0, toMs: 10_000 });
    expect(silences.gapAt(track, 40_000, 4000)).toBeUndefined();
  });

  it('lands a moment before the next line', () => {
    expect(silences.landing({ fromMs: 5000, toMs: 12_000 })).toBe(12_000 - silences.LEAD_IN_MS);
  });

  it('is on when rewatching (or always) unless the key said otherwise for this video', () => {
    expect(silences.silencesOn('off', true, undefined)).toBe(false);
    expect(silences.silencesOn('rewatch', false, undefined)).toBe(false);
    expect(silences.silencesOn('rewatch', true, undefined)).toBe(true);
    expect(silences.silencesOn('always', false, undefined)).toBe(true);
    expect(silences.silencesOn('always', false, false)).toBe(false);
    expect(silences.silencesOn('off', false, true)).toBe(true);
  });

  it('keeps the setting within sensible bounds', () => {
    expect(toolbox.normalizeToolbox({ silences: { when: 'sometimes', how: 'x', minGapS: 0.5 } }).silences).toEqual({ when: 'rewatch', how: 'skip', minGapS: toolbox.MIN_GAP_S });
    expect(toolbox.normalizeToolbox({ silences: { when: 'rewatch', how: 'fast', minGapS: 99 } }).silences).toEqual({ when: 'rewatch', how: 'fast', minGapS: 30 });
    expect(toolbox.normalizeToolbox(undefined)).toEqual(toolbox.DEFAULT_TOOLBOX);
  });
});

// ---------------------------------------------------------------- SUB-26

describe('lines top to bottom (SUB-26)', () => {
  it('is for Japanese and Chinese, per language', () => {
    expect(vertical.mayBeVertical('ja')).toBe(true);
    expect(vertical.mayBeVertical('zh-Hant')).toBe(true);
    expect(vertical.mayBeVertical('ko')).toBe(false);
    expect(vertical.verticalFor('ja-JP', ['ja'])).toBe(true);
    expect(vertical.verticalFor('zh', ['ja'])).toBe(false);
    expect(vertical.toggleVertical(['ja'], 'zh-CN')).toEqual(['ja', 'zh']);
    expect(vertical.toggleVertical(['ja', 'zh'], 'ja')).toEqual(['zh']);
    expect(vertical.toggleVertical([], 'de')).toEqual([]);
  });

  it('puts the column at the right, clear of the pinned word panel and a cover bar there', () => {
    expect(vertical.columnPlace(1000, 500)).toEqual({ right: 30, top: 30, maxHeight: 420 });
    expect(vertical.columnPlace(1000, 500, { drawerInside: true }).right).toBe(30 + 340 + 15);
    expect(vertical.columnPlace(1000, 500, { cover: { left: 85, width: 12 } }).right).toBe(158);
    // A bar across the bottom leaves the column where it was.
    expect(vertical.columnPlace(1000, 500, { cover: { left: 10, width: 80 } }).right).toBe(30);
  });
});

// ---------------------------------------------------------------- SUB-74

describe('mitaii’s fullscreen (SUB-74)', () => {
  const video = { width: 800, height: 450 };

  it('takes the outermost box still the size of the player', () => {
    expect(fullscreen.playerBox([{ width: 800, height: 450 }, { width: 800, height: 500 }, { width: 1280, height: 2000 }], video)).toBe(1);
    expect(fullscreen.playerBox([{ width: 1280, height: 2000 }], video)).toBe(-1);
    expect(fullscreen.aroundVideo({ width: 800, height: 450 }, { width: 0, height: 0 })).toBe(false);
  });

  it('wraps a bare video for the time of the fullscreen and puts it back after', async () => {
    const page = document.createElement('main');
    const v = document.createElement('video');
    page.append(v);
    document.body.append(page);
    page.getBoundingClientRect = () => ({ width: 1280, height: 3000 }) as DOMRect;
    v.getBoundingClientRect = () => ({ width: 640, height: 360 }) as DOMRect;
    let full: Element | null = null;
    Object.defineProperty(document, 'fullscreenElement', { configurable: true, get: () => full });
    HTMLElement.prototype.requestFullscreen = async function (this: HTMLElement) {
      full = this;
      document.dispatchEvent(new Event('fullscreenchange'));
    };
    document.exitFullscreen = async () => {
      full = null;
      document.dispatchEvent(new Event('fullscreenchange'));
    };
    v.style.width = '640px';
    const own = new fullscreen.OwnFullscreen(v);
    expect(await own.toggle()).toBe('entered');
    expect(v.parentElement?.dataset.mitaii).toBe('fullscreen');
    expect(own.active).toBe(true);
    expect(v.style.getPropertyValue('width')).toBe('100%');
    expect(await own.toggle()).toBe('left');
    expect(v.parentElement).toBe(page);
    expect(page.querySelector('[data-mitaii="fullscreen"]')).toBeNull();
    expect(v.style.width).toBe('640px');
    own.destroy();
    page.remove();
  });
});

// ---------------------------------------------------------------- SUB-67

describe('copy-protected video (SUB-67)', () => {
  it('knows a video with media keys', () => {
    expect(drm.isEncrypted({ mediaKeys: null })).toBe(false);
    expect(drm.isEncrypted({ mediaKeys: {} })).toBe(true);
    expect(drm.drmNoteKey(true)).toBe('subTools.drm.firefox');
    expect(drm.drmNoteKey(false)).toBe('subTools.drm.chromium');
  });

  it('says so once, as soon as the stream turns out to be protected', async () => {
    vi.useFakeTimers();
    const v = document.createElement('video');
    let keys: unknown = null;
    Object.defineProperty(v, 'mediaKeys', { get: () => keys });
    const said = vi.fn();
    const stop = drm.watchProtection(v, said);
    v.dispatchEvent(new Event('playing'));
    expect(said).not.toHaveBeenCalled();
    // The page sets its keys and the stream goes on: only the video's own property is read.
    keys = {};
    v.dispatchEvent(new Event('waiting'));
    expect(said).toHaveBeenCalledTimes(1);
    v.dispatchEvent(new Event('playing'));
    expect(said).toHaveBeenCalledTimes(1);
    stop();
    vi.useRealTimers();
  });

  it('notices keys set a moment after the video loaded, with no event', () => {
    vi.useFakeTimers();
    const v = document.createElement('video');
    let keys: object | null = null;
    Object.defineProperty(v, 'mediaKeys', { get: () => keys });
    const said = vi.fn();
    const stop = drm.watchProtection(v, said);
    v.dispatchEvent(new Event('loadedmetadata'));
    keys = {};
    vi.advanceTimersByTime(3000);
    expect(said).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(10_000);
    expect(said).toHaveBeenCalledTimes(1);
    stop();
    vi.useRealTimers();
  });

  it('notices a video protected from the start', () => {
    const v = document.createElement('video');
    Object.defineProperty(v, 'mediaKeys', { get: () => ({}) });
    const said = vi.fn();
    drm.watchProtection(v, said)();
    expect(said).toHaveBeenCalledTimes(1);
  });
});

// ---------------------------------------------------------------- ACQ-08

describe('machine-made lines (ACQ-08)', () => {
  it('knows tracks made by speech recognition or read from the picture', () => {
    expect(machine.machineKind({ kind: 'auto', origin: 'site' })).toBe('speech');
    expect(machine.machineKind({ origin: 'picture' })).toBe('picture');
    expect(machine.machineKind({ kind: 'cc', origin: 'site' })).toBeUndefined();
    expect(machine.machineKind(undefined)).toBeUndefined();
  });

  const words = (confs: number[]) => confs.map((conf, i) => ({ text: `${i ? ' ' : ''}w${i}`, startMs: i * 100, conf }));

  it('uses the recogniser’s confidences only when they say something', () => {
    const line = (confs: number[]) => cue(0, 1000, confs.map((_, i) => `w${i}`).join(' '), { words: words(confs) });
    expect(machine.confidenceUseful([line([0.9, 0.2, 0.8, 0.95, 0.7]), line([0.9, 0.9, 0.85, 0.3, 0.9])])).toBe(true);
    expect(machine.confidenceUseful([line(new Array(12).fill(0))])).toBe(false); // every word 0
    expect(machine.confidenceUseful([line([0.9, 0.2])])).toBe(false); // too few
    expect(machine.confidenceUseful([cue(0, 1, 'a')])).toBe(false);
  });

  it('finds the tokens of the words it was unsure of', () => {
    const line = cue(0, 1000, 'ich habe Hunger', { words: [{ text: 'ich', startMs: 0, conf: 0.9 }, { text: ' habe', startMs: 300, conf: 0.2 }, { text: ' Hunger', startMs: 600, conf: 0.8 }] });
    const tokens = [
      { start: 0, end: 3, isWord: true },
      { start: 3, end: 4, isWord: false },
      { start: 4, end: 8, isWord: true },
      { start: 8, end: 9, isWord: false },
      { start: 9, end: 15, isWord: true },
    ];
    expect([...machine.doubtfulTokens(line, tokens)]).toEqual([2]);
    expect(machine.doubtfulTokens(cue(0, 1, 'x'), tokens).size).toBe(0);
  });
});

// ---------------------------------------------------------------- PLAT-24

describe('replaying a moment on any site (PLAT-24)', () => {
  it('puts the time in the address where the site reads one', () => {
    expect(moment.addressWithTime('https://vimeo.com/123', 75)).toBe('https://vimeo.com/123#t=75s');
    expect(moment.addressWithTime('https://www.dailymotion.com/video/x8', 75)).toBe('https://www.dailymotion.com/video/x8?start=75');
    expect(moment.addressWithTime('https://www.twitch.tv/videos/1?x=1', 3725)).toBe('https://www.twitch.tv/videos/1?x=1&t=1h2m5s');
    expect(moment.addressWithTime('https://www.nicovideo.jp/watch/sm9', 30)).toBe('https://www.nicovideo.jp/watch/sm9?from=30');
    expect(moment.addressWithTime('https://archive.org/details/film', 30)).toBe('https://archive.org/details/film?start=30');
    expect(moment.addressWithTime('https://cdn.example.org/a/clip.mp4', 12.7)).toBe('https://cdn.example.org/a/clip.mp4#t=12');
    expect(moment.addressWithTime('https://news.example.org/story', 12)).toBeUndefined();
    expect(moment.addressWithTime('javascript:alert(1)', 12)).toBeUndefined();
  });

  it('links through mitaii’s moment page, and a page read rather than watched as it is', () => {
    const getURL = (p: string) => `chrome-extension://id${p}`;
    expect(moment.anySiteMoment('https://example.org/v?a=1', 42, getURL)).toBe('chrome-extension://id/moment.html?u=https%3A%2F%2Fexample.org%2Fv%3Fa%3D1&t=42');
    expect(moment.anySiteMoment('https://example.org/article', 0, getURL)).toBe('https://example.org/article');
    expect(moment.anySiteMoment('', 42, getURL)).toBe('');
  });

  it('opens only web addresses from the moment page', () => {
    expect(moment.momentTarget('?u=https%3A%2F%2Fexample.org%2Fv&t=42')).toEqual({ url: 'https://example.org/v', seconds: 42 });
    expect(moment.momentTarget('?u=javascript%3Aalert(1)&t=42')).toBeUndefined();
    expect(moment.momentTarget('?u=chrome%3A%2F%2Fsettings&t=1')).toBeUndefined();
    expect(moment.momentTarget('?u=https%3A%2F%2Fexample.org%2Fv&t=x')).toEqual({ url: 'https://example.org/v', seconds: 0 });
  });

  it('hands the moment to the same page only, and only soon after', () => {
    const pending = { url: 'https://example.org/v/', seconds: 42, at: 1000 };
    expect(moment.momentFor(pending, 'https://example.org/v#t=42', 2000)).toBe(42);
    expect(moment.momentFor(pending, 'https://example.org/v?start=42', 2000)).toBe(42);
    expect(moment.momentFor(pending, 'https://example.org/w', 2000)).toBeUndefined();
    expect(moment.momentFor(pending, 'https://example.org/v', 1000 + moment.MOMENT_TTL_MS + 1)).toBeUndefined();
    expect(moment.momentFor(undefined, 'https://example.org/v')).toBeUndefined();
  });

  it('seeks the page’s video there once it is ready, and takes the moment only once', async () => {
    const { subtitleMemoryHandler } = await import('../lib/subtitle-memory/handler.ts');
    session.set(`${moment.MOMENT_PREFIX}7`, { url: location.href, seconds: 42, at: Date.now() });
    sendMessage.mockImplementation(async (message) => ({ ok: true, value: await subtitleMemoryHandler(message as never, { tab: { id: 7 } } as never) }));
    const v = document.createElement('video');
    Object.defineProperty(v, 'readyState', { get: () => 0 });
    Object.defineProperty(v, 'duration', { get: () => 600 });
    expect(await moment.takeMoment(v)).toBe(true);
    expect(v.currentTime).toBe(0);
    v.dispatchEvent(new Event('loadedmetadata'));
    expect(v.currentTime).toBe(42);
    expect(session.has(`${moment.MOMENT_PREFIX}7`)).toBe(false);
    expect(await moment.takeMoment(document.createElement('video'))).toBe(false);
    sendMessage.mockReset();
  });
});

// ---------------------------------------------------------------- SUB-72

describe('the track as written behind the lines shown (SUB-72)', () => {
  it('is kept for a cleaned list, and not for a list shown as it came', () => {
    const written = [cue(0, 1000, '[Musik] Hallo')];
    const shown = [cue(0, 1000, 'Hallo')];
    sourceLines.noteSource(shown, written);
    expect(sourceLines.sourceOf(shown)).toBe(written);
    sourceLines.noteSource(written, written);
    expect(sourceLines.sourceOf(written)).toBeUndefined();
  });
});

describe('notes said once (SUB-67, SUB-74)', () => {
  afterEach(() => store.clear());
  it('is true the first time only', async () => {
    expect(await toolbox.onceFor('drm:example.com', 5)).toBe(true);
    expect(await toolbox.onceFor('drm:example.com', 6)).toBe(false);
    expect(await toolbox.onceFor('drm:other.com', 6)).toBe(true);
  });
});
