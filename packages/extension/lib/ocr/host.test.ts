import { describe, expect, it, vi } from 'vitest';

vi.mock('wxt/browser', () => ({ browser: { runtime: { onMessage: { addListener: vi.fn() }, sendMessage: vi.fn() } } }));

const { OcrRuntime, createOcrHost, noneInLanguage } = await import('./host.ts');

const yml = 'PostProcess:\n  character_dict:\n  - 你\n  - 好\n';

function setup(files: Record<string, Uint8Array | undefined> = { det: new Uint8Array([1]), rec: new Uint8Array([2]), recConfig: new TextEncoder().encode(yml) }) {
  const timers: { run: () => void; ms: number }[] = [];
  const released = vi.fn(async () => {});
  const load = vi.fn(async (_ort: unknown, models: { dict: string[] }) => ({
    recognize: vi.fn(async () => [{ text: models.dict.join(''), score: 0.99, box: { x: 0, y: 0, width: 10, height: 10 } }]),
    release: released,
  }));
  const onIdle = vi.fn();
  const runtime = new OcrRuntime({
    ort: async () => ({}) as never,
    readFile: async (_id, role) => files[role],
    decode: async () => ({ width: 2, height: 2, data: new Uint8ClampedArray(16) }),
    load,
    idleMs: 1000,
    setTimer: (run, ms) => timers.push({ run, ms }),
    clearTimer: () => {},
    onIdle,
  });
  return { runtime, load, released, onIdle, timers };
}

describe('the recogniser page', () => {
  it('loads the models once, reads bands, and unloads them when idle', async () => {
    const { runtime, load, released, onIdle, timers } = setup();
    const host = createOcrHost(runtime);
    expect(await host.handle({ type: 'ocrHost:busy' })).toEqual({ busy: false });
    const first = await host.handle({ type: 'ocrHost:read', modelId: 'm', image: 'data:' });
    expect(first).toMatchObject({ lines: [{ text: '你好' }] });
    await host.handle({ type: 'ocrHost:read', modelId: 'm', image: 'data:' });
    expect(load).toHaveBeenCalledTimes(1);
    expect(await host.handle({ type: 'ocrHost:busy' })).toEqual({ busy: true });
    timers[timers.length - 1]!.run();
    expect(onIdle).toHaveBeenCalledTimes(1);
    await Promise.resolve();
    await Promise.resolve();
    expect(released).toHaveBeenCalled();
    expect(await host.handle({ type: 'ocrHost:busy' })).toEqual({ busy: false });
  });

  it('says when the models are not downloaded, and loads them once they are', async () => {
    const files: Record<string, Uint8Array | undefined> = {};
    const { runtime, load } = setup(files);
    const host = createOcrHost(runtime);
    expect(await host.handle({ type: 'ocrHost:read', modelId: 'm', image: 'data:' })).toEqual({ error: 'not installed', notInstalled: true });
    Object.assign(files, { det: new Uint8Array([1]), rec: new Uint8Array([2]), recConfig: new TextEncoder().encode(yml) });
    expect(await host.handle({ type: 'ocrHost:read', modelId: 'm', image: 'data:' })).toMatchObject({ lines: [{ text: '你好' }] });
    expect(load).toHaveBeenCalledTimes(1);
  });

  it('forgets the models when they are removed', async () => {
    const { runtime, released, onIdle } = setup();
    const host = createOcrHost(runtime);
    await host.handle({ type: 'ocrHost:read', modelId: 'm', image: 'data:' });
    expect(await host.handle({ type: 'ocrHost:forget' })).toEqual({ ok: true });
    await Promise.resolve();
    await Promise.resolve();
    expect(released).toHaveBeenCalled();
    expect(onIdle).not.toHaveBeenCalled();
    expect(runtime.busy).toBe(false);
  });
});

describe('W38: reading raw pixels with the lines known', () => {
  const pixels = { width: 2, height: 2, rgb: btoa(String.fromCharCode(...new Array(12).fill(200))) };

  function boxSetup(boxes: { text: string; score: number }[]) {
    const recognize = vi.fn(async () => [{ text: 'detector', score: 0.9, box: { x: 0, y: 0, width: 2, height: 2 } }]);
    const recognizeBoxes = vi.fn(async (_band: unknown, given: readonly unknown[]) => {
      const lines = boxes.filter((b) => b.score >= 0.7).map((b) => ({ ...b, box: { x: 0, y: 0, width: 2, height: 1 } }));
      const near = boxes.filter((b) => b.score < 0.7 && b.score >= 0.5 && [...b.text].length >= 2).length;
      return { lines, unsure: given.length - lines.length, near };
    });
    const decode = vi.fn(async () => ({ width: 2, height: 2, data: new Uint8ClampedArray(16) }));
    const runtime = new OcrRuntime({
      ort: async () => ({}) as never,
      readFile: async (_id, role) => (role === 'recConfig' ? new TextEncoder().encode(yml) : new Uint8Array([1])),
      decode,
      load: async () => ({ recognize, recognizeBoxes }),
      setTimer: () => 1,
      clearTimer: () => {},
    });
    return { host: createOcrHost(runtime), recognize, recognizeBoxes, decode };
  }

  it('reads the boxes given, without the detector or an image to decode', async () => {
    const { host, recognize, recognizeBoxes, decode } = boxSetup([{ text: '你好', score: 0.95 }]);
    const reply = await host.handle({ type: 'ocrHost:read', modelId: 'm', pixels, lines: [{ x: 0, y: 0, width: 2, height: 1 }] });
    expect(reply).toMatchObject({ lines: [{ text: '你好' }], path: 'boxes' });
    expect(recognizeBoxes).toHaveBeenCalledTimes(1);
    expect(recognize).not.toHaveBeenCalled();
    expect(decode).not.toHaveBeenCalled();
    const band = recognizeBoxes.mock.calls[0]![0] as { width: number; data: Uint8ClampedArray };
    expect([...band.data.slice(0, 4)]).toEqual([200, 200, 200, 255]);
  });

  it('falls back to the detector when a box nearly reads as text, or none came', async () => {
    const { host, recognize } = boxSetup([{ text: '你好吗', score: 0.55 }]);
    expect(await host.handle({ type: 'ocrHost:read', modelId: 'm', pixels, lines: [{ x: 0, y: 0, width: 2, height: 1 }] })).toMatchObject({ lines: [{ text: 'detector' }], path: 'detector' });
    expect(await host.handle({ type: 'ocrHost:read', modelId: 'm', pixels, lines: [] })).toMatchObject({ path: 'detector' });
    expect(recognize).toHaveBeenCalledTimes(2);
  });

  it('takes boxes that read as nothing or a stray letter as scenery: no detector', async () => {
    const { host, recognize } = boxSetup([{ text: 'V', score: 0.3 }, { text: '', score: 0 }]);
    const lines = [{ x: 0, y: 0, width: 2, height: 1 }, { x: 0, y: 1, width: 2, height: 1 }];
    expect(await host.handle({ type: 'ocrHost:read', modelId: 'm', pixels, lines })).toMatchObject({ lines: [], path: 'boxes' });
    expect(recognize).not.toHaveBeenCalled();
  });

  it('W40: asks the detector when the boxes read as text, none of it in the subtitle language', async () => {
    const line = [{ x: 0, y: 0, width: 2, height: 1 }];
    const english = boxSetup([{ text: 'I said I was hungry', score: 0.95 }]);
    expect(await english.host.handle({ type: 'ocrHost:read', modelId: 'm', pixels, lines: line, lang: 'zh' })).toMatchObject({ lines: [{ text: 'detector' }], path: 'detector' });
    // The same reading with no language given, or in the subtitle's own script, keeps the boxes.
    expect(await english.host.handle({ type: 'ocrHost:read', modelId: 'm', pixels, lines: line })).toMatchObject({ path: 'boxes' });
    const chinese = boxSetup([{ text: '我说我饿了', score: 0.95 }]);
    expect(await chinese.host.handle({ type: 'ocrHost:read', modelId: 'm', pixels, lines: line, lang: 'zh' })).toMatchObject({ path: 'boxes' });
    expect(english.recognize).toHaveBeenCalledTimes(1);
    expect(chinese.recognize).not.toHaveBeenCalled();
  });

  it('W42: keeps German read from the boxes (not taken for English); an English row goes to the detector', async () => {
    const line = [{ x: 0, y: 0, width: 2, height: 1 }];
    // The fixture's lines, with their spaces and run together as Firefox once read them.
    for (const text of ['Das Wetter ist schön, aber kalt.', 'Erwohnt seit zwei Jahren in Berlin.', 'Ich habe heute leider keine Zeit.', 'Kannst du mir bitte das Buch geben?', 'Wir gehen morgen zusammen ins Kino.']) {
      const german = boxSetup([{ text, score: 0.97 }]);
      expect(await german.host.handle({ type: 'ocrHost:read', modelId: 'm', pixels, lines: line, lang: 'de' })).toMatchObject({ lines: [{ text }], path: 'boxes' });
      expect(german.recognize).not.toHaveBeenCalled();
    }
    const english = boxSetup([{ text: 'I think the weather is nice, but it is cold.', score: 0.97 }]);
    expect(await english.host.handle({ type: 'ocrHost:read', modelId: 'm', pixels, lines: line, lang: 'de' })).toMatchObject({ path: 'detector' });
    expect(noneInLanguage([{ text: 'Sie trinkt jeden Morgen einen Kaffee.', score: 0.98, box: line[0]! }], 'de')).toBe(false);
  });

  it('loads the models on request, before any band', async () => {
    const { runtime, load } = setup();
    const host = createOcrHost(runtime);
    expect(await host.handle({ type: 'ocrHost:warm', modelId: 'm' })).toEqual({ ok: true });
    expect(load).toHaveBeenCalledTimes(1);
    expect(await host.handle({ type: 'ocrHost:busy' })).toEqual({ busy: true });
  });
});
