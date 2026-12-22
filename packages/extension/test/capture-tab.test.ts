import { readFile } from 'node:fs/promises';
import { initEngine } from '@mitaii/engine';
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { packSpeech } from '../lib/capture/speech.ts';
import { TabRecorder } from '../lib/capture/tab-recorder.ts';

const sendMessage = vi.fn();
const session = vi.hoisted(() => ({ data: {} as Record<string, unknown> }));
const action = vi.hoisted(() => ({ setBadgeText: vi.fn(async (_d: { tabId: number; text: string }) => {}), setBadgeBackgroundColor: vi.fn(async () => {}), setTitle: vi.fn(async (_d: { tabId: number; title: string }) => {}) }));
vi.mock('wxt/browser', () => ({
  browser: {
    runtime: { sendMessage: (m: unknown) => sendMessage(m) },
    storage: {
      local: { get: async () => ({}), set: async () => {} },
      session: { get: async (key: string) => ({ [key]: session.data[key] }), set: async (items: Record<string, unknown>) => void Object.assign(session.data, items) },
    },
    action,
  },
}));
vi.mock('../lib/languages.ts', () => ({ engineReady: async () => undefined }));

const { protectedSeen, startTabAudio, stopTabAudio, tabAudioStatus, tabAudioSupported } = await import('../lib/capture/tab-audio.ts');
const { captureHandler } = await import('../lib/capture/handler.ts');

function fakeChrome(options: { invoked?: boolean } = {}) {
  const contexts: unknown[] = [];
  return {
    contexts,
    tabCapture: {
      getMediaStreamId: vi.fn(async ({ targetTabId }: { targetTabId: number }) => {
        if (!options.invoked) throw new Error('Extension has not been invoked for the current page (see activeTab permission). Chrome pages cannot be captured.');
        return `stream-${targetTabId}`;
      }),
    },
    offscreen: {
      createDocument: vi.fn(async (_options: { url: string; reasons: string[]; justification: string }) => {
        contexts.push({ contextType: 'OFFSCREEN_DOCUMENT' });
      }),
    },
    runtime: { getContexts: vi.fn(async () => contexts), getURL: (p: string) => `chrome-extension://id${p}` },
  };
}

beforeEach(() => {
  sendMessage.mockReset();
  session.data = {};
  action.setBadgeText.mockClear();
  action.setTitle.mockClear();
});

describe('tab sound (Chromium, protected sites)', () => {
  it('is unavailable without tabCapture (Firefox)', async () => {
    expect(tabAudioSupported(undefined)).toBe(false);
    expect(await tabAudioStatus(3, { runtime: { getURL: (p) => p } })).toEqual({ supported: false, running: false });
    await expect(startTabAudio(3, { runtime: { getURL: (p) => p } })).rejects.toThrow('cannot record the sound of a tab');
  });

  it('is possible in Chromium before the optional tabCapture permission is granted', async () => {
    const chrome = fakeChrome();
    delete (chrome as { tabCapture?: unknown }).tabCapture;
    expect(tabAudioSupported(chrome)).toBe(false);
    // The popup still offers the button (it asks for the permission), and the overlay says to use it.
    expect(await tabAudioStatus(3, chrome)).toEqual({ supported: true, running: false });
  });

  it('asks the learner to use the toolbar button when the tab was not invoked', async () => {
    await expect(startTabAudio(3, fakeChrome())).rejects.toThrow('Click the mitaii button');
  });

  it('marks the toolbar button on a tab playing a protected video, and says so to the popup (W32)', async () => {
    const chrome = fakeChrome({ invoked: true });
    sendMessage.mockResolvedValue(null);
    await protectedSeen(5, chrome);
    expect(action.setBadgeText).toHaveBeenLastCalledWith({ tabId: 5, text: '♪' });
    expect(action.setTitle.mock.calls.at(-1)![0].title).toMatch(/record this tab’s sound/);
    expect(await tabAudioStatus(5, chrome)).toEqual({ supported: true, running: false, protectedVideo: true });
    expect(await tabAudioStatus(6, chrome)).toEqual({ supported: true, running: false });
    // Recording shows ●, stopping goes back to ♪.
    await startTabAudio(5, chrome);
    expect(action.setBadgeText).toHaveBeenLastCalledWith({ tabId: 5, text: '●' });
    await stopTabAudio(5, chrome);
    expect(action.setBadgeText).toHaveBeenLastCalledWith({ tabId: 5, text: '♪' });
    // The popup names its tab: the status is for that tab, not the popup's (it has none).
    sendMessage.mockResolvedValue({ tabId: 5 });
    const handled = captureHandler({ type: 'capture:tabStatus', tabId: 5 }, {} as never) as Promise<{ protectedVideo?: boolean }>;
    expect(await handled).toMatchObject({ protectedVideo: true });
  });

  it('marks nothing in Firefox, which cannot record a tab', async () => {
    await protectedSeen(5, { runtime: { getURL: (p) => p } });
    expect(action.setBadgeText).not.toHaveBeenCalled();
    expect(await tabAudioStatus(5, { runtime: { getURL: (p) => p } })).toEqual({ supported: false, running: false, protectedVideo: true });
  });

  it('opens one offscreen document and hands it the stream', async () => {
    const chrome = fakeChrome({ invoked: true });
    sendMessage.mockResolvedValue(null);
    expect(await startTabAudio(7, chrome)).toEqual({ supported: true, running: true });
    await startTabAudio(7, chrome);
    expect(chrome.offscreen.createDocument).toHaveBeenCalledTimes(1);
    expect(chrome.offscreen.createDocument.mock.calls[0]![0]).toMatchObject({ url: '/offscreen.html', reasons: ['USER_MEDIA'] });
    expect(sendMessage).toHaveBeenCalledWith({ type: 'captureOffscreen:start', streamId: 'stream-7', tabId: 7 });
    sendMessage.mockResolvedValue({ tabId: 7 });
    expect(await tabAudioStatus(7, chrome)).toEqual({ supported: true, running: true });
    expect(await tabAudioStatus(8, chrome)).toEqual({ supported: true, running: false });
  });
});

describe('offscreen recorder', () => {
  function fakeContext() {
    const nodes: { connect: ReturnType<typeof vi.fn> }[] = [];
    const node = () => {
      const n = { connect: vi.fn(), gain: { value: 1 }, onaudioprocess: null as null | ((e: unknown) => void) };
      nodes.push(n);
      return n;
    };
    const context = {
      sampleRate: 8000,
      destination: { name: 'speakers' },
      createMediaStreamSource: vi.fn(node),
      createScriptProcessor: vi.fn(node),
      createGain: vi.fn(node),
      close: vi.fn(async () => {}),
    };
    return { context, nodes };
  }

  it('keeps the tab audible, buffers its sound and builds clips for the page’s pieces', async () => {
    const { context, nodes } = fakeContext();
    let wall = 0;
    const track = { stop: vi.fn(), addEventListener: vi.fn() };
    const getUserMedia = vi.fn(async (_constraints: MediaStreamConstraints) => ({ getAudioTracks: () => [track], getTracks: () => [track] }) as unknown as MediaStream);
    const encode = vi.fn(async () => ({ data: 'data:audio/ogg;base64,', mime: 'audio/ogg' }));
    const recorder = new TabRecorder({ getUserMedia, createContext: () => context as unknown as AudioContext, tools: { encode }, now: () => wall });
    await recorder.handle({ type: 'captureOffscreen:start', streamId: 's', tabId: 4 });
    expect(getUserMedia.mock.calls[0]![0]).toMatchObject({ audio: { mandatory: { chromeMediaSource: 'tab', chromeMediaSourceId: 's' } } });
    const source = nodes[0]!;
    expect(source.connect.mock.calls.map((c) => c[0])).toContain(context.destination); // capturing mutes the tab
    const processor = context.createScriptProcessor.mock.results[0]!.value as { onaudioprocess: (e: unknown) => void };
    for (wall = 100; wall <= 5000; wall += 100) {
      const block = Float32Array.from({ length: 800 }, (_, i) => 0.2 * Math.sin(i / 3));
      processor.onaudioprocess({ inputBuffer: { numberOfChannels: 1, getChannelData: () => block } });
    }
    expect(await recorder.handle({ type: 'captureOffscreen:status' })).toEqual({ tabId: 4 });
    const pieces = [{ mediaFrom: 9300, mediaTo: 12_700, wallFrom: 1000, wallTo: 4400, rate: 1 }];
    const clip = (await recorder.handle({ type: 'captureOffscreen:clip', tabId: 4, pieces, startMs: 10_000, endMs: 12_000 })) as { origin: string; lineStartMs: number; lineEndMs: number };
    expect(clip.origin).toBe('tab');
    expect(clip.lineEndMs - clip.lineStartMs).toBe(2000);
    expect(await recorder.handle({ type: 'captureOffscreen:clip', tabId: 5, pieces, startMs: 10_000, endMs: 12_000 })).toBeNull();
    await recorder.handle({ type: 'captureOffscreen:stop' });
    expect(track.stop).toHaveBeenCalled();
    expect(await recorder.handle({ type: 'captureOffscreen:status' })).toEqual({ tabId: undefined });
  });
});

describe('background handler', () => {
  beforeAll(async () => {
    await initEngine(await readFile(new URL('../../engine/pkg/mitaii_wasm_bg.wasm', import.meta.url)));
  });

  it('runs speech detection on what the page sends', async () => {
    const spans = await captureHandler({ type: 'capture:speech', ...packSpeech(new Float32Array(48_000), 48_000) }, {});
    expect(spans).toEqual([]);
  });

  it('ignores messages that are not capture’s', () => {
    expect(captureHandler({ type: 'ai:explain' }, {})).toBeUndefined();
    expect(captureHandler({} as never, {})).toBeUndefined();
  });

  it('asks the recorder, in its own words, for the clip the overlay wants (W63)', async () => {
    const clip = { data: 'x', mime: 'audio/ogg' };
    sendMessage.mockImplementation(async (m: { type: string }) => (m.type === 'captureOffscreen:clip' ? clip : undefined));
    const pieces = [{ mediaFrom: 0, mediaTo: 1, wallFrom: 5, wallTo: 6, rate: 1 }];
    expect(await captureHandler({ type: 'capture:tabClip', pieces, startMs: 0, endMs: 1 }, { tab: { id: 7 } } as never)).toEqual(clip);
    expect(sendMessage).toHaveBeenCalledWith({ type: 'captureOffscreen:clip', tabId: 7, pieces, startMs: 0, endMs: 1 });
  });

  it('only builds tab clips for the tab that asks', async () => {
    expect(await captureHandler({ type: 'capture:tabClip', pieces: [], startMs: 0, endMs: 1 }, {})).toBeNull();
  });
});
