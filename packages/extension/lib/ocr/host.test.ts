import { describe, expect, it, vi } from 'vitest';

vi.mock('wxt/browser', () => ({ browser: { runtime: { onMessage: { addListener: vi.fn() }, sendMessage: vi.fn() } } }));

const { OcrRuntime, createOcrHost } = await import('./host.ts');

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
