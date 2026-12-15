// @vitest-environment jsdom
/**
 * Wave 5 (W25) in the subtitle line: nouns coloured by gender (LANG-23), and a mined line marked when
 * someone else speaks during it (MINE-10).
 */
import type { Cue, Token } from '@mitaii/engine/view';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { genderClass } from '../lib/overlay-appearance.ts';
import { DEFAULT_WATCHING, normalizeWatching } from '../lib/watching.ts';

const word = (text: string, start: number, extra: Partial<Token> = {}): Token => ({ text, start, end: start + text.length, isWord: true, lemma: text.toLowerCase(), itemKey: `${text.toLowerCase()}|x`, entryIds: [start + 1], gloss: `gloss of ${text}`, ...extra });
const gap = (text: string, start: number): Token => ({ text, start, end: start + text.length, isWord: false });

const sent: { type: string; [k: string]: unknown }[] = [];
const analysis = new Map<string, Token[]>();
const initialStates: Record<string, string> = {};

vi.mock('../lib/protocol.ts', () => ({
  send: vi.fn(async (request: { type: string; lines?: string[]; card?: { itemKey?: string } }) => {
    sent.push(request);
    if (request.type === 'analyze') return { lines: request.lines!.map((l) => analysis.get(l) ?? []), states: initialStates, classes: request.lines!.map(() => []) };
    if (request.type === 'entries') return [];
    if (request.type === 'mine') return { outcome: 'created', card: { id: 'c1', itemKey: request.card!.itemKey, scenes: [{}] }, undo: { cardId: 'c1', sceneId: 's1' } };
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
      return undefined;
    }
    dispose() {}
  },
}));

describe('gender classes', () => {
  it('knows masculine, feminine and neuter, and nothing else', () => {
    expect(genderClass('m')).toBe('g-m');
    expect(genderClass('f')).toBe('g-f');
    expect(genderClass('n')).toBe('g-n');
    expect(genderClass('c')).toBeUndefined();
    expect(genderClass(undefined)).toBeUndefined();
  });

  it('is off by default and kept when older settings are read', () => {
    expect(DEFAULT_WATCHING.colours.gender).toBe(false);
    expect(normalizeWatching({ colours: { monochrome: true } as never }).colours.gender).toBe(false);
    expect(normalizeWatching({ colours: { gender: true } as never }).colours).toMatchObject({ gender: true, monochrome: false });
  });
});

describe('the line', () => {
  let video: HTMLVideoElement;
  let mount: HTMLElement;
  let overlay: import('../lib/overlay.ts').SubtitleOverlay;
  let time = 1.5;

  async function open(cues: Cue[]): Promise<void> {
    const { SubtitleOverlay } = await import('../lib/overlay.ts');
    overlay = new SubtitleOverlay({ video, mount, lang: 'de', source: () => ({ site: 'web', id: 'v', title: 'Test', url: 'https://example.com/' }) });
    overlay.setCues(cues);
    await vi.waitFor(() => expect(sent.some((r) => r.type === 'analyze')).toBe(true));
    await new Promise((r) => setTimeout(r, 0));
    video.dispatchEvent(new Event('timeupdate'));
  }

  beforeEach(() => {
    sent.length = 0;
    analysis.clear();
    time = 1.5;
    video = document.createElement('video');
    Object.defineProperties(video, {
      currentTime: { get: () => time, set: (v: number) => (time = v) },
      paused: { get: () => false },
      duration: { get: () => 80 },
    });
    video.pause = vi.fn();
    mount = document.createElement('div');
    document.body.append(video, mount);
  });

  afterEach(() => {
    overlay?.destroy();
    document.body.replaceChildren();
  });

  const root = () => mount.querySelector('[data-mitaii="overlay"]')!.shadowRoot!;
  const host = () => mount.querySelector<HTMLElement>('[data-mitaii="overlay"]')!;
  const wordEl = (text: string) => [...root().querySelectorAll<HTMLElement>('.line .word')].find((w) => w.textContent === text)!;
  const mined = () => sent.filter((r) => r.type === 'mine').map((r) => r.card as { scene: Record<string, unknown> });

  it('gives nouns their gender class next to their state, and colours them only when the setting is on', async () => {
    const text = 'Der Hund und die Katzen';
    analysis.set(text, [word('Der', 0), gap(' ', 3), word('Hund', 4, { gender: 'm' }), gap(' ', 8), word('und', 9), gap(' ', 12), word('die', 13), gap(' ', 16), word('Katzen', 17, { gender: 'f' })]);
    Object.assign(initialStates, { 'hund|x': 'known' });
    await open([{ startMs: 1000, endMs: 3000, text }]);
    expect(wordEl('Hund').className).toBe('word known g-m');
    expect(wordEl('Katzen').className).toBe('word new g-f');
    expect(wordEl('und').className).toBe('word new');

    expect(host().dataset.gender).toBeUndefined();
    overlay.setWatching(normalizeWatching({ colours: { ...DEFAULT_WATCHING.colours, gender: true } }));
    expect(host().dataset.gender).toBe('true');
    expect(host().style.getPropertyValue('--g-f')).toBe('#ffada4');
    overlay.setWatching(DEFAULT_WATCHING);
    expect(host().dataset.gender).toBe('false');
  });

  it('marks a mined line when another line overlaps it or it holds two speakers', async () => {
    const cues = [
      { startMs: 1000, endMs: 3000, text: 'Wo warst du?' },
      { startMs: 2000, endMs: 3500, text: 'Draußen.' },
      { startMs: 5000, endMs: 6000, text: 'Ach so.' },
      { startMs: 7000, endMs: 8000, text: 'Kommst du?\n- Ja.' },
    ];
    for (const c of cues) analysis.set(c.text, [word(c.text, 0)]);
    await open(cues);
    const mineAt = async (seconds: number, count: number) => {
      time = seconds;
      video.dispatchEvent(new Event('timeupdate'));
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'e', bubbles: true, cancelable: true }));
      await vi.waitFor(() => expect(mined().length).toBe(count));
      await new Promise((r) => setTimeout(r, 0));
    };
    await mineAt(1.5, 1);
    expect(mined()[0]!.scene.overlapping).toBe(true);
    await mineAt(5.5, 2);
    expect('overlapping' in mined()[1]!.scene).toBe(false);
    await mineAt(7.5, 3);
    expect(mined()[2]!.scene).toMatchObject({ sentence: 'Kommst du? - Ja.', overlapping: true });
  });
});
