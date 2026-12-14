/** The helpers pages use without WebAssembly must agree with the engine's own. */
import { beforeAll, describe, expect, it } from 'vitest';
import * as wasm from '../pkg/mitaii_wasm.js';
import { findCueIndex, GLANCE_MS, isNonSpeech, pinyinMarks, type Cue } from '../src/view';
import { hasPack, openLanguage, startEngine } from './helpers';

beforeAll(startEngine);

it('uses the same glance threshold', () => {
  expect(GLANCE_MS).toBe(wasm.glanceMs());
});

describe('findCueIndex', () => {
  const cues: Cue[] = [{ startMs: 0, endMs: 10, text: 'a' }, { startMs: 20, endMs: 30, text: 'b' }];

  it('finds the showing cue and reports gaps', () => {
    expect([0, 9, 10, 15, 20, 29, 30].map((t) => findCueIndex(cues, t))).toEqual([0, 0, -1, -1, 1, 1, -1]);
    expect(findCueIndex([], 5)).toBe(-1);
  });

  it('agrees with the engine at every time, fractions included', () => {
    const many: Cue[] = Array.from({ length: 40 }, (_, i) => ({ startMs: i * 100 + (i % 3) * 7, endMs: i * 100 + 60 + (i % 5) * 8, text: String(i) }));
    const json = JSON.stringify(many);
    for (let t = -5; t < 4100; t += 0.5) expect(findCueIndex(many, t), `at ${t}`).toBe(wasm.findCueIndex(json, t));
  });
});

describe('isNonSpeech', () => {
  it('recognises sound descriptions', () => {
    expect(['[Musik]', '(lacht)', '♪ ♪', '【音楽】'].map(isNonSpeech)).toEqual([true, true, true, true]);
    expect(isNonSpeech('Ich [lacht] gehe')).toBe(false);
  });

  it('agrees with the engine', () => {
    const samples = ['[Musik]', ' (lacht) ', '♪ ♪', '♫', '【音楽】', '（笑）', '［拍手］', 'Ich [lacht] gehe', '[a] und [b]', '[', ']', '[]', '()', '', '   ', '♪ la la ♪', '[Musik]\n[Applaus]', 'Hallo', '(a', 'a)', ' ♪　', '[😀]'];
    for (const s of samples) expect(isNonSpeech(s), JSON.stringify(s)).toBe(wasm.isNonSpeech(s));
  });
});

describe('pinyinMarks', () => {
  it('places tone marks', () => {
    expect(['shang4 ban1', 'lu:4', 'nu:3 ren2', 'de5', 'Zhong1 guo2', 'liu2', 'gui4', 'xue2', 'r5', 'A1', 'm2', 'xx'].map(pinyinMarks)).toEqual(
      ['shàng bān', 'lǜ', 'nǚ rén', 'de', 'Zhōng guó', 'liú', 'guì', 'xué', 'r', 'Ā', 'm', 'xx'],
    );
  });

  it.skipIf(!hasPack('zh'))('agrees with the engine on every reading in the Chinese dictionary', async () => {
    const zh = await openLanguage('zh', false);
    const readings = new Set<string>();
    const last = zh.manifest.entryCount + 1;
    for (let from = 0; from <= last; from += 5000) {
      const ids = Array.from({ length: 5000 }, (_, i) => from + i);
      for (const e of zh.entries(ids)) if (e.reading) readings.add(e.reading);
    }
    zh.free();
    expect(readings.size).toBeGreaterThan(50_000);
    let different = 0;
    for (const r of readings) if (pinyinMarks(r) !== wasm.pinyinMarks(r) && different++ < 5) expect(pinyinMarks(r), r).toBe(wasm.pinyinMarks(r));
    expect(different).toBe(0);
  }, 60_000);
});
