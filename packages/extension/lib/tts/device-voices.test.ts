// W21: on a device without voices, only the first word waits for the browser to list its voices.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('wxt/browser', () => ({ browser: { storage: { local: { get: async () => ({}), set: async () => {} } }, runtime: { sendMessage: vi.fn() } } }));

const { deviceVoices, forgetVoiceList } = await import('../dictionaries/speak.ts');

describe('device voices', () => {
  let list: SpeechSynthesisVoice[] = [];
  let listeners: (() => void)[] = [];
  beforeEach(() => {
    vi.useFakeTimers();
    forgetVoiceList();
    list = [];
    listeners = [];
    vi.stubGlobal('speechSynthesis', { getVoices: () => list, addEventListener: (_: string, fn: () => void) => listeners.push(fn) });
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it('waits once for the list, then answers at once when the device has none', async () => {
    const first = deviceVoices();
    await vi.advanceTimersByTimeAsync(600);
    expect(await first).toEqual([]);
    let answered = false;
    void deviceVoices().then(() => (answered = true));
    await vi.advanceTimersByTimeAsync(0);
    expect(answered).toBe(true);
  });

  it('answers as soon as the browser lists its voices', async () => {
    const anna = { name: 'Anna', lang: 'de-DE' } as SpeechSynthesisVoice;
    const pending = deviceVoices();
    list = [anna];
    listeners.forEach((fn) => fn());
    expect(await pending).toEqual([anna]);
  });

  it('still sees voices that arrive later', async () => {
    const first = deviceVoices();
    await vi.advanceTimersByTimeAsync(600);
    await first;
    const anna = { name: 'Anna', lang: 'de-DE' } as SpeechSynthesisVoice;
    list = [anna];
    expect(await deviceVoices()).toEqual([anna]);
  });
});
