/** The subtitle and knowledge functions, called through WebAssembly with the cases the TypeScript core was tested with. */
import { beforeAll, describe, expect, it } from 'vitest';
import { applyEvent, cleanText, comprehension, emptyRecord, parseVttOrSrt, parseYouTubeJson3, type KnowledgeEvent } from '../src/index';
import { startEngine } from './helpers';

beforeAll(startEngine);

describe('subtitles', () => {
  it('reads manual YouTube captions', () => {
    const body = JSON.stringify({ events: [
      { tStartMs: 1000, dDurationMs: 2000, segs: [{ utf8: 'Hallo\nWelt' }] },
      { tStartMs: 4000, dDurationMs: 1500, segs: [{ utf8: '  ' }] },
      { tStartMs: 6000, dDurationMs: 1000, segs: [{ utf8: 'Tschüss' }] },
    ] });
    expect(parseYouTubeJson3(body)).toEqual([
      { startMs: 1000, endMs: 3000, text: 'Hallo\nWelt' },
      { startMs: 6000, endMs: 7000, text: 'Tschüss' },
    ]);
  });

  it('keeps word times and removes the overlap of rolling auto-captions', () => {
    const body = JSON.stringify({ events: [
      { tStartMs: 0, dDurationMs: 20400, id: 1 },
      { tStartMs: 300, dDurationMs: 5700, segs: [{ utf8: 'Zeit' }, { utf8: ' für', tOffsetMs: 300 }, { utf8: ' mehr.', tOffsetMs: 700 }] },
      { tStartMs: 3890, dDurationMs: 2110, aAppend: 1, segs: [{ utf8: '\n' }] },
      { tStartMs: 3900, dDurationMs: 3700, segs: [{ utf8: 'für' }, { utf8: ' noch', tOffsetMs: 200 }] },
    ] });
    const cues = parseYouTubeJson3(body);
    expect(cues.map((c) => [c.startMs, c.endMs, c.text])).toEqual([[300, 3900, 'Zeit für mehr.'], [3900, 7600, 'für noch']]);
    expect(cues[0]!.words).toEqual([{ text: 'Zeit', startMs: 300 }, { text: 'für', startMs: 600 }, { text: 'mehr.', startMs: 1000 }]);
  });

  it('throws when the caption body is not JSON', () => {
    expect(() => parseYouTubeJson3('<html>')).toThrow();
  });

  it('reads WebVTT with tags and cue settings', () => {
    const vtt = 'WEBVTT\n\nNOTE x\n\n1\n00:00:01.000 --> 00:00:02.500 line:90%\n<v Anna>Guten <i>Morgen</i>\n\n00:01:00.000 --> 00:01:01.000\nZwei &amp; drei';
    expect(parseVttOrSrt(vtt)).toEqual([
      { startMs: 1000, endMs: 2500, text: 'Guten Morgen', speaker: 'Anna' }, // W44 (SUB-20): the voice's name is kept
      { startMs: 60000, endMs: 61000, text: 'Zwei & drei' },
    ]);
  });

  it('reads SRT with comma decimals, CRLF and ASS overrides', () => {
    const srt = '1\r\n00:00:01,5 --> 00:00:02,000\r\n{\\an8}こんにちは\r\n\r\n2\r\n01:00:00,000 --> 01:00:01,000\r\n世界\r\n';
    expect(parseVttOrSrt(srt)).toEqual([
      { startMs: 1500, endMs: 2000, text: 'こんにちは' },
      { startMs: 3600000, endMs: 3601000, text: '世界' },
    ]);
    expect(cleanText('<i>Guten</i>   {\\an8}Morgen')).toBe('Guten Morgen');
  });
});

describe('knowledge model', () => {
  const run = (...events: KnowledgeEvent[]) => events.reduce((record, event) => applyEvent(record, event), emptyRecord('de', 'gehen|verb', 0));

  it('starts empty', () => {
    expect(emptyRecord('de', 'gehen|verb', 5)).toEqual({
      lang: 'de', key: 'gehen|verb', state: 'new', confirmed: false, exposures: 0, glances: 0, lookups: 0, lapses: 0, firstSeen: 5, lastSeen: 5, updated: 5,
      sessions: 0, streak: 0, streakSessions: 0, card: 'none', pKnown: 0.12, undone: 0,
    });
  });

  it('moves new → seen → looked up', () => {
    expect(run({ type: 'exposure', at: 1 }).state).toBe('seen');
    expect(run({ type: 'exposure', at: 1 }, { type: 'glance', at: 2 }).state).toBe('lookedUp');
    expect(run({ type: 'lookup', at: 1 })).toMatchObject({ state: 'lookedUp', lookups: 1 });
  });

  it('drops an assumed-known word on a lookup, not on a glance', () => {
    const assumed = { ...emptyRecord('de', 'x', 0), state: 'known' as const, confirmed: false };
    expect(applyEvent(assumed, { type: 'lookup', at: 1 }).state).toBe('lookedUp');
    expect(applyEvent(assumed, { type: 'glance', at: 1 }).state).toBe('known');
  });

  it('records a lapse, not a demotion, when a confirmed word is looked up', () => {
    // The glance and the lookup in separate visits: one right after a glance would take its place.
    const r = run({ type: 'mark', at: 1, state: 'known' }, { type: 'glance', at: 2 }, { type: 'lookup', at: 3_600_000 });
    expect(r).toMatchObject({ state: 'known', confirmed: true, lapses: 1, glances: 1, lookups: 1 });
  });

  it('follows flashcards and manual marks', () => {
    expect(run({ type: 'card', at: 1, mature: false }).state).toBe('learning');
    expect(run({ type: 'card', at: 1, mature: true })).toMatchObject({ state: 'known', confirmed: true });
    expect(run({ type: 'mark', at: 1, state: 'ignored' }).state).toBe('ignored');
    expect(run({ type: 'mark', at: 1, state: 'known' }, { type: 'mark', at: 2, state: 'new' })).toMatchObject({ state: 'new', confirmed: false });
  });

  it('takes times as they come from the clock, fractions included', () => {
    expect(run({ type: 'exposure', at: 1_800_000_000_000.25 }).lastSeen).toBe(1_800_000_000_000);
  });

  it('leaves ignored items out of comprehension', () => {
    expect(comprehension(['known', 'known', 'seen', 'ignored', undefined])).toEqual({ known: 2, total: 4, ratio: 0.5, excluded: 1 });
  });
});
