// @vitest-environment jsdom
/**
 * W29: mining a line whose picture and sound both come with a note (a video from another site: the
 * poster stands in for the picture, and the sound cannot be recorded). The two share the overlay's
 * message line, so the sound's note must not wipe out the picture's.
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

describe('notes after mining', () => {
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

  it('shows the picture’s note and the sound’s together', async () => {
    const { SubtitleOverlay } = await import('../lib/overlay.ts');
    overlay = new SubtitleOverlay({ video, mount, lang: 'de', source: () => ({ site: 'web', id: 'v', title: 'Test', url: 'https://example.com/' }) });
    const cues: Cue[] = [{ startMs: 1000, endMs: 3000, text: 'Hallo' }];
    overlay.setCues(cues);
    await vi.waitFor(() => expect(sent.some((r) => r.type === 'analyze')).toBe(true));
    await new Promise((r) => setTimeout(r, 0));
    video.dispatchEvent(new Event('timeupdate'));
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'e', bubbles: true, cancelable: true }));
    await vi.waitFor(() => expect(sent.some((r) => r.type === 'mine')).toBe(true));
    const message = () => mount.querySelector('[data-mitaii="overlay"]')!.shadowRoot!.querySelector<HTMLElement>('.message')!;
    await vi.waitFor(() => expect(message().textContent).toContain('SOUND NOTE.'));
    expect(message().textContent).toContain('PICTURE NOTE.');
    expect(message().hidden).toBe(false);
  });
});
