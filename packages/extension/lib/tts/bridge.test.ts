// @vitest-environment jsdom
/**
 * Closing the page the voices run in once no voice is loaded (W23): a loaded Supertonic grew
 * Chromium's offscreen document by about 0.5 GB that WebAssembly never gives back, and nothing closed
 * the document (packages/e2e/voices.mjs, `supertonic`).
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const sendMessage = vi.hoisted(() => vi.fn(async (_m: unknown): Promise<unknown> => undefined));
vi.mock('wxt/browser', () => ({ browser: { runtime: { sendMessage, getURL: (p: string) => `moz-extension://id${p}` } } }));

type Bridge = typeof import('./bridge.ts');
let bridge: Bridge;
beforeEach(async () => {
  vi.resetModules();
  sendMessage.mockReset();
  bridge = await import('./bridge.ts');
});
afterEach(() => {
  delete (globalThis as { chrome?: unknown }).chrome;
  document.body.innerHTML = '';
});

/** Chromium's APIs with one offscreen document, recording `tabId` or nothing. */
function chromium(open = true) {
  const closeDocument = vi.fn(async () => undefined);
  const apis = {
    offscreen: { createDocument: vi.fn(async () => undefined), closeDocument },
    runtime: { getContexts: vi.fn(async () => (open ? [{}] : [])) },
  };
  return { apis, closeDocument };
}

describe('closing the voice page (Chromium: the offscreen document)', () => {
  it('closes it when no tab is being recorded', async () => {
    const { apis, closeDocument } = chromium();
    sendMessage.mockResolvedValue({ tabId: undefined });
    expect(await bridge.closeHost(apis)).toBe(true);
    expect(sendMessage).toHaveBeenCalledWith({ type: 'captureOffscreen:status' });
    expect(closeDocument).toHaveBeenCalledOnce();
  });

  it('leaves it open while it records a tab’s sound, or when it is not open', async () => {
    const recording = chromium();
    sendMessage.mockResolvedValue({ tabId: 7 });
    expect(await bridge.closeHost(recording.apis)).toBe(false);
    expect(recording.closeDocument).not.toHaveBeenCalled();
    const closed = chromium(false);
    expect(await bridge.closeHost(closed.apis)).toBe(false);
    expect(closed.closeDocument).not.toHaveBeenCalled();
  });

  it('leaves it open for a while after a voice was used, and opens it again for the next word', async () => {
    const { apis, closeDocument } = chromium();
    (globalThis as { chrome?: unknown }).chrome = apis;
    sendMessage.mockImplementation(async (m: unknown) => ((m as { type: string }).type === 'ttsHost:synth' ? { audio: 'AA==', sampleRate: 22050, ms: 1 } : { tabId: undefined }));
    await bridge.callHost({ type: 'ttsHost:synth', request: { voiceId: 'x', input: { kind: 'text', text: 'a' } } });
    expect(await bridge.closeHost(apis)).toBe(false);
    expect(await bridge.closeHost(apis, Date.now() + 6_000)).toBe(true);
    expect(closeDocument).toHaveBeenCalledOnce();
    // Removing a voice is no use: the page may close at once.
    const fresh = await (vi.resetModules(), import('./bridge.ts'));
    await fresh.callHost({ type: 'ttsHost:forget', voiceId: 'x' });
    expect(await fresh.closeHost(apis)).toBe(true);
  });

  it('asks again once the quiet time is over (a voice removed right after it spoke), unless the page was used meanwhile', async () => {
    vi.useFakeTimers();
    try {
      const { apis, closeDocument } = chromium();
      (globalThis as { chrome?: unknown }).chrome = apis;
      sendMessage.mockImplementation(async (m: unknown) => ((m as { type: string }).type === 'captureOffscreen:status' ? { tabId: undefined } : { ok: true }));
      await bridge.callHost({ type: 'ttsHost:warm', voiceId: 'x' });
      expect(await bridge.closeHost(apis)).toBe(false);
      await vi.advanceTimersByTimeAsync(5_100);
      expect(closeDocument).toHaveBeenCalledOnce();

      await bridge.callHost({ type: 'ttsHost:warm', voiceId: 'x' });
      expect(await bridge.closeHost(apis)).toBe(false);
      await vi.advanceTimersByTimeAsync(1_000);
      await bridge.callHost({ type: 'ttsHost:warm', voiceId: 'x' }); // used again: a voice is loaded now
      await vi.advanceTimersByTimeAsync(10_000);
      expect(closeDocument).toHaveBeenCalledOnce();
    } finally {
      vi.useRealTimers();
    }
  });

  it('opens the document again when it was closed between two attempts', async () => {
    const { apis } = chromium(false);
    (globalThis as { chrome?: unknown }).chrome = apis;
    let tries = 0;
    sendMessage.mockImplementation(async () => (++tries < 2 ? Promise.reject(new Error('Could not establish connection')) : { ok: true }));
    expect(await bridge.callHost({ type: 'ttsHost:warm', voiceId: 'x' })).toEqual({ ok: true });
    expect(apis.offscreen.createDocument).toHaveBeenCalledTimes(2);
  });
});

describe('closing the voice page (Firefox: the background page’s hidden frame)', () => {
  it('removes the frame, and makes a new one for the next word', async () => {
    const host = { handle: vi.fn(async () => ({ ok: true as const })) };
    const answer = () => {
      const iframe = document.querySelector('iframe')!;
      (iframe.contentWindow as unknown as { mitaiiTtsHost: unknown }).mitaiiTtsHost = host;
      iframe.dispatchEvent(new Event('load'));
    };
    const first = bridge.callHost({ type: 'ttsHost:warm', voiceId: 'x' });
    answer();
    await first;
    expect(document.querySelectorAll('iframe')).toHaveLength(1);
    expect(await bridge.closeHost(undefined, Date.now() + 6_000)).toBe(true);
    expect(document.querySelectorAll('iframe')).toHaveLength(0);
    expect(await bridge.closeHost(undefined, Date.now() + 6_000)).toBe(false);
    const again = bridge.callHost({ type: 'ttsHost:warm', voiceId: 'x' });
    await vi.waitFor(() => expect(document.querySelector('iframe')).toBeTruthy());
    answer();
    await again;
    expect(host.handle).toHaveBeenCalledTimes(2);
  });
});
