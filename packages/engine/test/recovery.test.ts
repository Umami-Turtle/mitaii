/** PLAT-21: after the engine crashes, a fresh WebAssembly instance takes over without a restart of the host. */
import { readFile } from 'node:fs/promises';
import { beforeAll, describe, expect, it } from 'vitest';
import {
  cleanText,
  crashEngineForTesting,
  createScheduler,
  createSpeechDetector,
  EngineRestartedError,
  engineRestarts,
  initEngine,
  onEngineReset,
  replayEvents,
  splitWords,
} from '../src/index';
import { hasPack, openLanguage, startEngine } from './helpers';

const NOW = 1_800_000_000_000;

beforeAll(startEngine);

/** What `initEngine` waits for after a restart; the source is not read again. */
const ready = async () => initEngine(await readFile(new URL('../pkg/mitaii_wasm_bg.wasm', import.meta.url)));

describe('engine crash recovery', () => {
  it('reports the panic, starts a fresh instance and keeps working', async () => {
    const scheduler = createScheduler(0.9);
    const before = scheduler.outcomes(undefined, NOW);
    const restarts = engineRestarts();
    const heard: number[] = [];
    const off = onEngineReset(() => heard.push(engineRestarts()));

    expect(() => crashEngineForTesting()).toThrow(/the language engine crashed: .*crash requested by a test/s);
    expect(engineRestarts()).toBe(restarts + 1);
    expect(heard).toEqual([restarts + 1]);
    await ready();

    // Plain functions, a scheduler made before the crash, and the knowledge model all work.
    expect(cleanText('<i>Guten</i> Morgen')).toBe('Guten Morgen');
    expect(splitWords(['Hallo Welt'])[0]!.filter((t) => t.isWord).map((t) => t.text)).toEqual(['Hallo', 'Welt']);
    expect(scheduler.outcomes(undefined, NOW)).toEqual(before);
    expect(replayEvents('de', 'x', [{ type: 'exposure', at: 1 }])?.state).toBe('seen');
    off();
  });

  it('recovers again and again', async () => {
    const start = engineRestarts();
    for (let i = 1; i <= 3; i++) {
      expect(() => crashEngineForTesting()).toThrow(/crashed/);
      await ready();
      expect(cleanText(' a ')).toBe('a');
    }
    expect(engineRestarts()).toBe(start + 3);
  });

  it('remakes a speech detector, which starts over', async () => {
    const detector = createSpeechDetector(16_000);
    detector.push(new Float32Array(1600));
    expect(() => crashEngineForTesting()).toThrow(/crashed/);
    await ready();
    expect(detector.push(new Float32Array(1600))).toEqual([]);
    expect(detector.finish()).toEqual([]);
    detector.free();
  });

  it('stops listening once the listener is removed', async () => {
    let calls = 0;
    const off = onEngineReset(() => calls++);
    off();
    expect(() => crashEngineForTesting()).toThrow(/crashed/);
    await ready();
    expect(calls).toBe(0);
  });

  it.skipIf(!hasPack('de'))('asks for a language to be loaded again', async () => {
    const de = await openLanguage('de');
    expect(de.has('Haus')).toBe(true);
    expect(() => crashEngineForTesting()).toThrow(/crashed/);
    await ready();
    expect(() => de.analyze(['Das Haus'])).toThrow(EngineRestartedError);
    expect(() => de.has('Haus')).toThrow(EngineRestartedError);
    de.free(); // harmless: the old instance is gone
    const again = await openLanguage('de');
    expect(again.analyze(['Das Haus'])[0]!.some((t) => t.lemma === 'Haus')).toBe(true);
    again.free();
  });
});
