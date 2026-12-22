// @vitest-environment jsdom
/** W70: values per language (UX-13), the fonts of a line, slowing hard lines (SUB-19), the bundled font (UX-12). */
import type { Cue } from '@mitaii/engine/view';
import { describe, expect, it, vi } from 'vitest';

vi.mock('wxt/browser', () => ({ browser: { storage: { local: { get: async () => ({}) } }, runtime: { getURL: (p: string) => p } } }));
const { cleanFontName, fontsFor, fontStack } = await import('../lib/line-font.ts');
const { languageValues, setLanguageValue, watchingFor } = await import('../lib/per-language.ts');
const { fastLines, Pace, slowdown, SLOWER, SLOWEST, talkRate } = await import('../lib/overlay/pace.ts');
const { DEFAULT_LINE_STYLE, DEFAULT_WATCHING, modeSettings } = await import('../lib/watching.ts');
const { normalizeToolbox } = await import('../lib/overlay/toolbox.ts');

describe('settings per language (UX-13)', () => {
  it('gives one language its own font, size, pausing and wait, and leaves the others alone', () => {
    let w = setLanguageValue(DEFAULT_WATCHING, 'ja', 'font', 'textbook');
    w = setLanguageValue(w, 'ja', 'size', 1.3);
    w = setLanguageValue(w, 'ja', 'autoPause', 'every');
    w = setLanguageValue(w, 'ja', 'hoverDelayMs', 0);
    const ja = watchingFor(w, 'ja');
    expect(ja.line).toMatchObject({ font: 'textbook', size: 1.3, outline: DEFAULT_LINE_STYLE.outline });
    expect(modeSettings(ja).autoPause).toBe('every');
    expect(ja.hoverDelayMs).toBe(0);
    expect(watchingFor(w, 'de')).toBe(w);
    w = setLanguageValue(w, 'ja', 'font', undefined);
    expect(languageValues(w).ja).toEqual({ size: 1.3, autoPause: 'every', hoverDelayMs: 0 });
  });

  it('drops values it does not know and keeps the rest within reason', () => {
    const w = { ...DEFAULT_WATCHING, languages: { ja: { font: 'comic', size: 9, autoPause: 'maybe', hoverDelayMs: 'x', fontName: 'A"; } body { x', readings: false } } } as never;
    expect(languageValues(w).ja).toEqual({ size: 1.7, fontName: 'A body x', readings: false });
  });
});

describe('the fonts of a line', () => {
  it('names fonts made for the language first', () => {
    const line = { ...DEFAULT_LINE_STYLE };
    expect(fontStack(line, 'zh')).toMatch(/^'PingFang SC'.*Noto Sans CJK SC.*system-ui/);
    expect(fontStack(line, 'ja').indexOf('Noto Sans CJK JP')).toBeLessThan(fontStack(line, 'ja').indexOf('system-ui'));
    expect(fontStack(line, 'zh-HK')).toContain('PingFang HK');
    expect(fontStack(line, 'de')).toMatch(/^system-ui/);
    expect(fontStack({ ...line, font: 'textbook' }, 'ja')).toMatch(/^'UD Digi Kyokasho/);
    expect(fontStack({ ...line, font: 'easyRead' }, 'de')).toMatch(/^'OpenDyslexic', 'mitaii Easy Read'/);
    expect(fontStack({ ...line, fontName: 'Klee One' }, 'ja')).toMatch(/^'Klee One', /);
  });
  it('offers the textbook style only where children learn such shapes', () => {
    expect(fontsFor('ja')).toContain('textbook');
    expect(fontsFor('de')).not.toContain('textbook');
    expect(cleanFontName("  Yu  Mincho'; } ")).toBe('Yu Mincho');
  });
});

describe('slowing hard lines (SUB-19)', () => {
  const cue = (text: string, startMs: number, endMs: number): Cue => ({ text, startMs, endMs });
  it('calls a line fast when it is said clearly faster than the rest', () => {
    const lines = [cue('Das ist ein ganz normaler Satz.', 0, 2400), cue('Und noch einer von der Sorte.', 3000, 5200), cue('Ein ruhiger Satz ist das hier.', 6000, 8300), cue('Hastdudasnichtgesehenwieerdawiederweggelaufenist', 9000, 10200)];
    expect([...fastLines(lines)]).toEqual([3]);
    expect(talkRate(cue('今日は雨', 0, 1000))).toBeGreaterThan(talkRate(cue('abcd', 0, 1000)));
    expect(talkRate(cue('a', 5, 5))).toBe(0);
  });
  it('slows by 10 to 15 %, and very short lines not at all', () => {
    const long = { startMs: 0, endMs: 2000 };
    expect(slowdown(long, true, true)).toBe(SLOWEST);
    expect(slowdown(long, true, false)).toBe(SLOWER);
    expect(slowdown(long, false, false)).toBe(1);
    expect(slowdown({ startMs: 0, endMs: 500 }, true, true)).toBe(1);
    for (const f of [SLOWER, SLOWEST]) expect(1 - f).toSatisfy((v: number) => v >= 0.1 && v <= 0.1501);
  });
  it('gives the speed back after the line, and keeps the speed the learner chooses meanwhile', () => {
    const video = { playbackRate: 1.25 } as HTMLVideoElement;
    const pace = new Pace(video);
    expect(pace.at(3, SLOWER)).toBe(true);
    expect(video.playbackRate).toBeCloseTo(1.1);
    expect(pace.at(3, SLOWER)).toBe(false);
    pace.at(4, 1);
    expect(video.playbackRate).toBe(1.25);
    pace.at(5, SLOWEST);
    video.playbackRate = 1.5; // the learner's key
    pace.at(5, SLOWEST);
    expect(video.playbackRate).toBe(1.5);
    pace.at(6, 1);
    expect(video.playbackRate).toBe(1.5);
    video.playbackRate = 0.75; // slow already
    expect(pace.at(7, SLOWEST)).toBe(false);
    pace.end();
    expect(video.playbackRate).toBe(0.75);
  });
  it('is off until chosen, as hiding known lines is', () => {
    expect(normalizeToolbox(undefined)).toMatchObject({ slowDense: false, hideKnown: false });
    expect(normalizeToolbox({ slowDense: true, hideKnown: true })).toMatchObject({ slowDense: true, hideKnown: true });
  });
});
