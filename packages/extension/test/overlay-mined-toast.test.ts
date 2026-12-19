// @vitest-environment jsdom
/**
 * MINE-24: the mining toast counts the cards saved while watching and has a way to the reviews.
 */
import type { Cue, Token } from '@mitaii/engine/view';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const sent: { type: string; [k: string]: unknown }[] = [];
const word = (text: string, start: number): Token => ({ text, start, end: start + text.length, isWord: true, lemma: text.toLowerCase(), itemKey: `${text.toLowerCase()}|x`, entryIds: [start + 1], gloss: `gloss of ${text}` });

vi.mock('../lib/protocol.ts', () => ({
  send: vi.fn(async (request: { type: string; lines?: string[] }) => {
    sent.push(request);
    if (request.type === 'analyze') return { lines: request.lines!.map((l) => [word(l, 0)]), states: {}, classes: request.lines!.map(() => []) };
    if (request.type === 'entries') return [];
    if (request.type === 'mine') return { outcome: 'created', card: { id: 'c1', scenes: [{}] }, undo: { cardId: 'c1', sceneId: 's1' } };
    return null;
  }),
}));
vi.mock('../lib/modules/types.ts', () => ({
  callModule: vi.fn(async (message: { type: string }) => (message.type === 'ai:status' ? { enabled: false } : null)),
}));
vi.mock('../lib/capture.ts', () => ({
  LineCapture: class {
    lineShown() {}
    prepareLine() {}
    async captureLine() {
      return { frame: 'data:image/jpeg;base64,POSTER', frameSource: 'poster', notes: ['PICTURE NOTE.'], audio: Promise.resolve({ note: 'SOUND NOTE.' }) };
    }
    async markPoster() {
      return null;
    }
    async saveAudio(audio: Promise<{ note?: string }>) {
      return (await audio).note;
    }
    dispose() {}
  },
}));

describe('the mining toast', () => {
  let video: HTMLVideoElement;
  let mount: HTMLElement;
  let overlay: import('../lib/overlay.ts').SubtitleOverlay;

  beforeEach(() => {
    sent.length = 0;
    video = document.createElement('video');
    Object.defineProperties(video, { currentTime: { get: () => 1.5 }, paused: { get: () => false }, duration: { get: () => 80 } });
    video.pause = vi.fn();
    mount = document.createElement('div');
    document.body.append(video, mount);
  });

  afterEach(() => {
    overlay?.destroy();
    document.body.replaceChildren();
  });

  it('counts the cards saved while watching, and opens the reviews', async () => {
    const { SubtitleOverlay } = await import('../lib/overlay.ts');
    overlay = new SubtitleOverlay({ video, mount, lang: 'de', source: () => ({ site: 'web', id: 'v', title: 'Test', url: 'https://example.com/' }) });
    overlay.setCues([{ startMs: 1000, endMs: 3000, text: 'Hallo' }] as Cue[]);
    await vi.waitFor(() => expect(sent.some((r) => r.type === 'analyze')).toBe(true));
    await new Promise((r) => setTimeout(r, 0));
    video.dispatchEvent(new Event('timeupdate'));
    const shadow = () => mount.querySelector('[data-mitaii="overlay"]')!.shadowRoot!;
    const mine = async (n: number) => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'e', bubbles: true, cancelable: true }));
      await vi.waitFor(() => expect(sent.filter((r) => r.type === 'mine')).toHaveLength(n));
      await vi.waitFor(() => expect(shadow().querySelector('.toast.open .toast-note')).toBeTruthy());
    };
    await mine(1);
    expect(shadow().querySelector('.toast-note')!.textContent).toBe('1 card saved while watching');
    await mine(2);
    await vi.waitFor(() => expect(shadow().querySelector('.toast-note')!.textContent).toBe('2 cards saved while watching'));
    const link = shadow().querySelector<HTMLButtonElement>('.toast-link')!;
    expect(link.textContent).toBe('Review');
    expect(link.getAttribute('aria-label')).toBe('Review your cards');
    link.click();
    await vi.waitFor(() => expect(sent.some((r) => r.type === 'openReviews')).toBe(true));
    expect(shadow().querySelector('.toast')!.classList.contains('open')).toBe(false);
  });
});
