/**
 * W53 (SUB-73, ACQ-08): line normalisation through the WebAssembly engine, after the clean-up as the
 * extension runs them (lib/subtitle-memory/handler.ts `cleanView`), and the speech recogniser's word
 * confidence kept from YouTube's json3. The rules themselves are tested in Rust
 * (crates/mitaii-core/src/subtitles/normalise.rs).
 */
import { readFile } from 'node:fs/promises';
import { beforeAll, describe, expect, it } from 'vitest';
import { cleanupCues, initEngine, normaliseCues, parseSubtitles } from '../src/index';
import type { Cue } from '../src/view';

beforeAll(async () => {
  await initEngine(await readFile(new URL('../pkg/mitaii_wasm_bg.wasm', import.meta.url)));
});

const cue = (startMs: number, endMs: number, text: string): Cue => ({ startMs, endMs, text });

describe('line normalisation (SUB-73)', () => {
  it('joins a sentence broken over two lines, and leaves the cues alone with every rule off', () => {
    const cues = [cue(0, 1500, 'Ich wollte dir noch sagen,'), cue(1600, 3000, 'dass ich morgen komme.'), cue(5000, 6000, 'Gut.')];
    expect(normaliseCues(cues, {})).toEqual(cues);
    const joined = normaliseCues(cues, { joinBroken: true });
    expect(joined.map((c) => [c.text, c.startMs, c.endMs])).toEqual([
      ['Ich wollte dir noch sagen, dass ich morgen komme.', 0, 3000],
      ['Gut.', 5000, 6000],
    ]);
  });

  it('runs after the clean-up, so a line freed of its notes can be joined', () => {
    const cues = [cue(0, 1500, '[Tür knallt] Ich wollte dir noch sagen,'), cue(1600, 3000, 'dass ich morgen komme.')];
    const cleaned = cleanupCues(cues, { hearingImpaired: true, speakers: true, music: true });
    expect(normaliseCues(cleaned, { joinBroken: true }).map((c) => c.text)).toEqual(['Ich wollte dir noch sagen, dass ich morgen komme.']);
  });

  it('splits an over-long line at a clause, timing the parts by their length', () => {
    const long = 'Das ist ein sehr langer Satz, der über die ganze Breite des Bildes geht und kaum noch zu lesen ist, wenn man das Video nicht rechtzeitig anhält.';
    const parts = normaliseCues([cue(0, 12_000, long)], { splitLong: true });
    expect(parts.length).toBeGreaterThan(1);
    expect(parts[0]!.startMs).toBe(0);
    expect(parts.at(-1)!.endMs).toBe(12_000);
    expect(parts.map((p) => p.text).join(' ')).toBe(long);
  });

  it('turns a space between Japanese words into a wide space', () => {
    expect(normaliseCues([cue(0, 1000, 'ありがとう ございます')], { cjkSpaces: true })[0]!.text).toBe('ありがとう　ございます');
  });
});

describe('machine-made lines (ACQ-08)', () => {
  it('keeps how sure speech recognition was of each word', () => {
    const json3 = JSON.stringify({
      events: [{ tStartMs: 0, dDurationMs: 2000, segs: [{ utf8: 'hallo', acAsrConf: 230 }, { utf8: ' welt', tOffsetMs: 600, acAsrConf: 51 }] }],
    });
    const parsed = parseSubtitles(json3, 'a.json3');
    expect(parsed.cues[0]!.words!.map((w) => Math.round((w.conf ?? -1) * 100))).toEqual([90, 20]);
  });
});
