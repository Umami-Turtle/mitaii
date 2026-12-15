// @vitest-environment jsdom
import type { Cue, Token } from '@mitaii/engine/view';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { clock } from '../lib/overlay-panels.ts';
import { summarize } from '../lib/perf.ts';
import { describeAlignment, sameTrack } from '../lib/session.ts';
import { actionFor, clashes, displayKey, keyName, resolveKeys, sameKey } from '../lib/shortcuts.ts';
import { DEFAULT_WATCHING, modeSettings, normalizeWatching, type WatchSettings } from '../lib/watching.ts';

const sent: { type: string; [k: string]: unknown }[] = [];

vi.mock('../lib/protocol.ts', () => ({
  send: vi.fn(async (request: { type: string; lines?: string[]; keys?: string[] }) => {
    sent.push(request);
    if (request.type === 'analyze') return { lines: request.lines!.map(tokenize), states: { 'ich|pron': 'known' } };
    if (request.type === 'markItems') return Object.fromEntries(request.keys!.map((k) => [k, 'known']));
    if (request.type === 'event') return { state: 'known' };
    return null;
  }),
}));
vi.mock('../lib/capture.ts', () => ({
  LineCapture: class {
    lineShown() {}
    async captureLine() {
      return { frame: undefined, notes: [], audio: Promise.resolve({}) };
    }
    async saveAudio() {
      return undefined;
    }
    dispose() {}
  },
}));

function tokenize(line: string): Token[] {
  const out: Token[] = [];
  for (const m of line.matchAll(/\p{L}+/gu)) {
    const word = m[0];
    out.push({ text: word, start: m.index, end: m.index + word.length, isWord: true, lemma: word.toLowerCase(), itemKey: `${word.toLowerCase()}|${word === 'ich' ? 'pron' : 'x'}`, gloss: `gloss of ${word}` });
  }
  return out;
}

const press = (key: string, init: KeyboardEventInit = {}) => window.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, ...init }));

describe('shortcuts', () => {
  it('names key presses the way they are stored', () => {
    expect(keyName({ key: 'e', shiftKey: false, ctrlKey: false, altKey: false, metaKey: false })).toBe('E');
    expect(keyName({ key: 'E', shiftKey: true, ctrlKey: false, altKey: false, metaKey: false })).toBe('Shift+E');
    expect(keyName({ key: ' ', shiftKey: false, ctrlKey: false, altKey: false, metaKey: false })).toBe('Space');
    expect(keyName({ key: 'ArrowLeft', shiftKey: true, ctrlKey: true, altKey: false, metaKey: false })).toBe('Ctrl+Shift+ArrowLeft');
  });

  it('matches shifted symbols with or without the Shift spelled out', () => {
    expect(sameKey('Shift+?', '?')).toBe(true);
    expect(sameKey('Shift+?', 'Shift+?')).toBe(true);
    expect(sameKey('Shift+E', 'E')).toBe(false);
  });

  it('applies remapping and per-site switches', () => {
    const keys = resolveKeys({ keys: { mine: 'M', loopLine: '' }, sitesOff: { 'example.com': ['playPause'] } }, 'www.example.com');
    expect(actionFor(keys, 'M')).toBe('mine');
    expect(actionFor(keys, 'E')).toBeUndefined();
    expect(keys.has('loopLine')).toBe(false);
    expect(keys.has('playPause')).toBe(false);
    expect(resolveKeys({ keys: {}, sitesOff: { 'example.com': ['playPause'] } }, 'other.org').has('playPause')).toBe(true);
  });

  it('finds clashes after remapping', () => {
    expect(clashes({ keys: {}, sitesOff: {} }).size).toBe(0);
    expect([...clashes({ keys: { mine: 'D' }, sitesOff: {} }).values()][0]).toEqual(['nextLine', 'mine']);
  });

  it('shows keys readably', () => {
    expect(displayKey('Shift+ArrowLeft')).toBe('Shift + ←');
    expect(displayKey('')).toBe('off');
  });
});

describe('watching settings', () => {
  it('lets overrides win over the mode bundle', () => {
    const w = normalizeWatching({ mode: 'study', overrides: { autoPause: 'every' } });
    expect(modeSettings(w).autoPause).toBe('every');
    expect(modeSettings({ ...w, overrides: {} }).autoPause).toBe('unknown');
    expect(modeSettings(DEFAULT_WATCHING).autoPause).toBe('off');
  });

  it('fills in what older saves lack', () => {
    const w = normalizeWatching({ colours: { monochrome: true } as WatchSettings['colours'] });
    expect(w.colours.fresh).toBe(DEFAULT_WATCHING.colours.fresh);
    expect(w.shortcuts.keys).toEqual({});
  });
});

describe('small helpers', () => {
  it('formats clock times', () => {
    expect(clock(65_000)).toBe('1:05');
    expect(clock(3_725_000)).toBe('1:02:05');
  });

  it('summarizes timings against a budget', () => {
    expect(summarize([1, 2, 3, 200], 100)).toMatchObject({ count: 4, max: 200, over: 1 });
  });

  it('describes an automatic sync in words', () => {
    expect(describeAlignment([{ offsetMs: -2300 }], 1)).toBe('2.3 s late');
    expect(describeAlignment([{ offsetMs: 800 }, { offsetMs: 30_000 }], 1.0427)).toBe('0.8 s early, timed for a different frame rate, cut differently (2 parts)');
  });

  it('recognises a remembered track', () => {
    expect(sameTrack({ id: 's1', label: 'German', lang: 'de', origin: 'site' }, { label: 'German', lang: 'de', origin: 'site' })).toBe(true);
    expect(sameTrack({ id: 's1', label: 'German', lang: 'de', origin: 'site' }, { label: 'German', lang: 'de', origin: 'page' })).toBe(false);
    expect(sameTrack({ id: 's1', label: 'German', origin: 'site' }, undefined)).toBe(false);
  });
});

describe('overlay', () => {
  const cues: Cue[] = [
    { startMs: 1000, endMs: 3000, text: 'ich sehe dich' },
    { startMs: 4000, endMs: 6000, text: 'wir gehen nach Hause' },
    { startMs: 70_000, endMs: 72_000, text: 'das Ende' },
  ];
  let video: HTMLVideoElement;
  let mount: HTMLElement;
  let overlay: import('../lib/overlay.ts').SubtitleOverlay;
  let state: { time: number; paused: boolean; rate: number };

  beforeEach(async () => {
    sent.length = 0;
    state = { time: 1.5, paused: false, rate: 1 };
    video = document.createElement('video');
    Object.defineProperties(video, {
      currentTime: { get: () => state.time, set: (v: number) => (state.time = v) },
      paused: { get: () => state.paused },
      duration: { get: () => 80 },
      playbackRate: { get: () => state.rate, set: (v: number) => (state.rate = v) },
    });
    video.play = vi.fn(async () => {
      state.paused = false;
      video.dispatchEvent(new Event('play'));
    });
    video.pause = vi.fn(() => {
      state.paused = true;
      video.dispatchEvent(new Event('pause'));
    });
    mount = document.createElement('div');
    document.body.append(video, mount);
    const { SubtitleOverlay } = await import('../lib/overlay.ts');
    overlay = new SubtitleOverlay({ video, mount, lang: 'de', source: () => ({ site: 'web', id: 'v', title: 'Test', url: 'https://example.com/' }) });
    overlay.setCues(cues);
    await vi.waitFor(() => expect(sent.some((r) => r.type === 'analyze')).toBe(true));
    await Promise.resolve();
    video.dispatchEvent(new Event('timeupdate'));
  });

  afterEach(() => {
    overlay.destroy();
    document.body.replaceChildren();
  });

  const root = () => mount.querySelector('[data-mitaii="overlay"]')!.shadowRoot!;
  const words = () => [...root().querySelectorAll<HTMLElement>('.line .word')];

  it('renders the current line as words coloured by state', () => {
    expect(words().map((w) => w.textContent)).toEqual(['ich', 'sehe', 'dich']);
    expect(words()[0]!.classList.contains('known')).toBe(true);
    expect(words()[1]!.classList.contains('new')).toBe(true);
  });

  it('moves between lines with the line keys', () => {
    press('d');
    expect(state.time).toBeCloseTo(4.001);
    press('a');
    expect(state.time).toBeCloseTo(1.001);
  });

  it('leaves keys alone while typing and when no subtitles are loaded', () => {
    const input = document.createElement('input');
    document.body.append(input);
    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'd', bubbles: true, cancelable: true }));
    expect(state.time).toBe(1.5);
    overlay.setCues([]);
    press('d');
    expect(state.time).toBe(1.5);
  });

  it('walks words with the word cursor and marks one known', async () => {
    press(']');
    press(']');
    expect(root().querySelector('.word.cursor')!.textContent).toBe('sehe');
    expect(state.paused).toBe(true);
    press('k');
    await vi.waitFor(() => expect(sent.some((r) => r.type === 'event')).toBe(true));
    expect(sent.find((r) => r.type === 'event')).toMatchObject({ key: 'sehe|x', event: { type: 'mark', state: 'known' } });
  });

  it('nudges the timing with small and large steps', () => {
    press('ArrowRight', { shiftKey: true });
    press('ArrowUp', { shiftKey: true });
    expect(overlay.currentTiming.offsetMs).toBe(1100);
  });

  it('works out offset and speed from two sync points', () => {
    // Line 1 (1.0 s) heard at 2.0 s; line 3 (70.0 s) heard at 74.0 s.
    state.time = 2.0;
    press('F', { shiftKey: true });
    state.time = 74.0;
    overlay.setTiming({ offsetMs: 0, ratio: 1 });
    state.time = 70.5;
    video.dispatchEvent(new Event('timeupdate'));
    state.time = 74.0;
    press('F', { shiftKey: true });
    const { ratio, offsetMs } = overlay.currentTiming;
    expect(ratio).toBeCloseTo(72 / 69, 4);
    expect(offsetMs).toBeCloseTo(2000 - 1000 * (72 / 69), -1);
  });

  it('auto-pauses at lines with unknown words in study mode', () => {
    overlay.setWatching(normalizeWatching({ mode: 'study' }));
    state.time = 2.97;
    (overlay as unknown as { lineEnds(): void }).lineEnds();
    expect(state.paused).toBe(true);
  });

  it('does not auto-pause in watch mode', () => {
    overlay.setWatching(normalizeWatching({ mode: 'watch' }));
    state.time = 2.97;
    (overlay as unknown as { lineEnds(): void }).lineEnds();
    expect(state.paused).toBe(false);
  });

  it('loops a line until asked to stop', () => {
    press('r');
    state.time = 3.05;
    (overlay as unknown as { lineEnds(): void }).lineEnds();
    expect(state.time).toBeCloseTo(1.001);
    press('r');
    state.time = 3.05;
    (overlay as unknown as { lineEnds(): void }).lineEnds();
    expect(state.time).toBe(3.05);
  });

  it('replays slowly, then restores the speed', () => {
    press('x');
    expect(state.rate).toBe(DEFAULT_WATCHING.slowRate);
    state.time = 3.1;
    (overlay as unknown as { lineEnds(): void }).lineEnds();
    expect(state.rate).toBe(1);
  });

  it('shows the transcript, follows the line and jumps on click', () => {
    press('T', { shiftKey: true });
    const panel = root().querySelector<HTMLElement>('.transcript')!;
    expect(panel.hidden).toBe(false);
    expect(panel.querySelector('li.current')!.textContent).toContain('ich sehe dich');
    (panel.querySelectorAll('li')[1] as HTMLElement).click();
    expect(state.time).toBeCloseTo(4.001);
    const search = panel.querySelector('input')!;
    search.value = 'ende';
    search.dispatchEvent(new Event('input'));
    expect([...panel.querySelectorAll('li')].filter((li) => !li.hidden)).toHaveLength(1);
  });

  it('lets Enter and Space press a focused button of its own (the word panel’s audio controls)', () => {
    const button = document.createElement('button');
    root().append(button);
    // Without the focus (a mouse click elsewhere), Space is still the video's.
    const unfocused = new KeyboardEvent('keydown', { key: ' ', bubbles: true, composed: true, cancelable: true });
    button.dispatchEvent(unfocused);
    expect(unfocused.defaultPrevented).toBe(true);
    expect(state.paused).toBe(true);
    press(' ');
    expect(state.paused).toBe(false);
    button.focus();
    for (const key of [' ', 'Enter']) {
      const event = new KeyboardEvent('keydown', { key, bubbles: true, composed: true, cancelable: true });
      button.dispatchEvent(event);
      expect(event.defaultPrevented).toBe(false);
    }
    expect(state.paused).toBe(false);
    // Elsewhere, Space still pauses.
    press(' ');
    expect(state.paused).toBe(true);
    press(' ');
    // Pressed with the mouse, the button keeps the focus, but Space stays the video's until the focus moves.
    button.blur();
    button.dispatchEvent(new Event('pointerdown', { bubbles: true, composed: true }));
    button.focus();
    const afterClick = new KeyboardEvent('keydown', { key: ' ', bubbles: true, composed: true, cancelable: true });
    button.dispatchEvent(afterClick);
    expect(afterClick.defaultPrevented).toBe(true);
    expect(state.paused).toBe(true);
    button.blur();
    expect(button.hasAttribute('data-pointer')).toBe(false);
  });

  it('keeps the release of a key it took from the page, so the player cannot toggle play back', () => {
    // YouTube in Firefox toggles play on Space's keyup: without this, Space paused and resumed at once.
    const pageSaw: string[] = [];
    const listener = (e: KeyboardEvent) => pageSaw.push(`${e.type} ${e.key}`);
    document.addEventListener('keyup', listener);
    document.addEventListener('keypress', listener);
    try {
      const wasPaused = state.paused;
      press(' ', { code: 'Space' });
      expect(state.paused).toBe(!wasPaused);
      document.dispatchEvent(new KeyboardEvent('keypress', { key: ' ', code: 'Space', bubbles: true, cancelable: true }));
      const up = new KeyboardEvent('keyup', { key: ' ', code: 'Space', bubbles: true, cancelable: true });
      document.dispatchEvent(up);
      expect(pageSaw).toEqual([]);
      expect(up.defaultPrevented).toBe(true);
      // Holding Space does not flip play back and forth.
      press(' ', { code: 'Space', repeat: true });
      expect(state.paused).toBe(!wasPaused);
      // A key the overlay did not take still reaches the page, release and all.
      document.dispatchEvent(new KeyboardEvent('keyup', { key: ' ', code: 'Space', bubbles: true }));
      document.dispatchEvent(new KeyboardEvent('keyup', { key: 'k', code: 'KeyK', bubbles: true }));
      expect(pageSaw).toEqual(['keyup k']);
    } finally {
      document.removeEventListener('keyup', listener);
      document.removeEventListener('keypress', listener);
    }
  });

  it('opens the cheat sheet on one key and closes it with Escape', () => {
    press('?', { shiftKey: true });
    const sheet = root().querySelector<HTMLElement>('.cheatsheet')!;
    expect(sheet.hidden).toBe(false);
    expect(sheet.textContent).toContain('Loop this line');
    press('Escape');
    expect(sheet.hidden).toBe(true);
  });

  it('offers the end-of-episode sweep only once playback has ended', async () => {
    video.dispatchEvent(new Event('pause'));
    expect(root().querySelector<HTMLElement>('.sweep')!.hidden).toBe(true);
    await vi.waitFor(() => expect(sent.filter((r) => r.type === 'analyze').length).toBeGreaterThan(0));
    video.dispatchEvent(new Event('ended'));
    const sweep = root().querySelector<HTMLElement>('.sweep')!;
    expect(sweep.hidden).toBe(false);
    const buttons = [...sweep.querySelectorAll<HTMLButtonElement>('.sweep-word')];
    expect(buttons.map((b) => b.querySelector('b')!.textContent)).not.toContain('ich');
    buttons[0]!.click();
    const mark = [...sweep.querySelectorAll<HTMLButtonElement>('button')].find((b) => /^Mark/.test(b.textContent!))!;
    expect(mark.textContent).toBe(`Mark ${buttons.length - 1} as known`);
    mark.click();
    await vi.waitFor(() => expect(sent.some((r) => r.type === 'markItems')).toBe(true));
    expect((sent.find((r) => r.type === 'markItems')!.keys as string[]).length).toBe(buttons.length - 1);
  });
});
