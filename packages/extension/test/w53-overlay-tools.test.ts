// @vitest-environment jsdom
/**
 * Wave 10 (W53): the subtitle toolbox inside the overlay: a fix made in the transcript shows in the line,
 * is kept for the title and undone with the undo key (SUB-70); the saved track has the fixes and the
 * timing (SUB-71); the transcript shows the notes the line leaves out (SUB-72); the cover bar comes with
 * its key (SUB-14); machine-made lines are marked, doubtful words shaded, and cards say so (ACQ-08);
 * a silence is skipped and the skip undone (SUB-24); a Japanese line goes top to bottom (SUB-26).
 */
import type { Cue, Token } from '@mitaii/engine/view';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const sent: { type: string; [k: string]: unknown }[] = [];
const store = new Map<string, unknown>();
const fakeBrowser = {
  storage: {
    local: {
      get: vi.fn(async (keys?: string | string[] | null) => {
        const list = keys == null ? [...store.keys()] : Array.isArray(keys) ? keys : [keys];
        return Object.fromEntries(list.filter((k) => store.has(k)).map((k) => [k, structuredClone(store.get(k))]));
      }),
      set: vi.fn(async (items: Record<string, unknown>) => {
        for (const [k, v] of Object.entries(items)) store.set(k, structuredClone(v));
      }),
      remove: vi.fn(async () => {}),
    },
    session: { get: vi.fn(async () => ({})), set: vi.fn(async () => {}), remove: vi.fn(async () => {}) },
    onChanged: { addListener: vi.fn(), removeListener: vi.fn() },
  },
  runtime: {
    sendMessage: vi.fn(async (message: { type: string }) => {
      sent.push(message);
      // Nothing answers here but the word states; the rest fail as when the background is not there.
      return message.type === 'overlay:states' ? { ok: true, value: {} } : { ok: false, error: 'not in this test' };
    }),
    getURL: (path: string) => `chrome-extension://test${path}`,
    onMessage: { addListener: vi.fn(), removeListener: vi.fn() },
  },
};
vi.mock('wxt/browser', () => ({ browser: fakeBrowser }));
vi.mock('../lib/protocol.ts', () => ({
  send: vi.fn(async (request: { type: string; lines?: string[] }) => {
    sent.push(request);
    if (request.type === 'analyze') return { lines: request.lines!.map(tokenize), states: {} };
    if (request.type === 'mine') return { outcome: 'created', card: { id: 'c1', scenes: [{}] }, undo: undefined };
    if (request.type === 'event') return { state: 'learning' }; // a lookup, recorded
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
  for (const m of line.matchAll(/[\p{L}\p{N}]+/gu)) {
    const word = m[0];
    out.push({ text: word, start: m.index, end: m.index + word.length, isWord: true, lemma: word.toLowerCase(), itemKey: `${word.toLowerCase()}|x`, gloss: `gloss of ${word}` });
    const next = line.slice(m.index + word.length).match(/^[^\p{L}\p{N}]+/u)?.[0];
    if (next) out.push({ text: next, start: m.index + word.length, end: m.index + word.length + next.length, isWord: false });
  }
  return out;
}

const { FIXES_KEY } = await import('../lib/subtitle-memory/fixes.ts');
const { noteSource } = await import('../lib/overlay/source-lines.ts');
const { TOOLBOX_KEY, TOOLBOX_MEMORY_KEY } = await import('../lib/overlay/toolbox.ts');

const press = (key: string, init: KeyboardEventInit = {}) => window.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, ...init }));
const settle = async () => {
  for (let i = 0; i < 6; i++) await new Promise((r) => setTimeout(r, 0));
};

describe('the subtitle toolbox in the overlay', () => {
  const cues: Cue[] = [
    { startMs: 1000, endMs: 3000, text: 'ich sehe dich' },
    { startMs: 4000, endMs: 6000, text: 'wir gehen nach Hause' },
    { startMs: 20_000, endMs: 22_000, text: 'das Ende' },
  ];
  let video: HTMLVideoElement;
  let mount: HTMLElement;
  let overlay: import('../lib/overlay.ts').SubtitleOverlay;
  let state: { time: number; paused: boolean; rate: number };
  const root = () => mount.querySelector('[data-mitaii="overlay"]')!.shadowRoot!;

  async function start(lang = 'de', list = cues) {
    overlay = new (await import('../lib/overlay.ts')).SubtitleOverlay({ video, mount, lang, fixesKey: 'web:example.com/v', source: () => ({ site: 'web', id: 'v', title: 'Test video', url: 'https://example.com/v' }) });
    overlay.setCues(list);
    await settle();
    video.dispatchEvent(new Event('timeupdate'));
  }

  beforeEach(() => {
    sent.length = 0;
    store.clear();
    state = { time: 1.5, paused: true, rate: 1 };
    video = document.createElement('video');
    Object.defineProperties(video, {
      currentTime: { get: () => state.time, set: (v: number) => (state.time = v) },
      paused: { get: () => state.paused },
      duration: { get: () => 30 },
      playbackRate: { get: () => state.rate, set: (v: number) => (state.rate = v) },
    });
    video.play = vi.fn(async () => {
      state.paused = false;
    });
    video.pause = vi.fn(() => {
      state.paused = true;
    });
    mount = document.createElement('div');
    document.body.append(video, mount);
  });

  afterEach(() => {
    overlay.destroy();
    document.body.replaceChildren();
  });

  it('fixes a line from the transcript, keeps the fix for the title and undoes it with the undo key', async () => {
    await start();
    press('T', { shiftKey: true });
    const rows = () => [...root().querySelectorAll<HTMLElement>('.transcript-list li')];
    rows()[0]!.querySelector<HTMLButtonElement>('.transcript-edit')!.click();
    const editor = root().querySelector<HTMLElement>('.line-editor')!;
    expect(editor.hidden).toBe(false);
    const text = editor.querySelector('textarea')!;
    expect(text.lang).toBe('de');
    text.value = 'ich sehe dich nicht';
    const [, end] = editor.querySelectorAll<HTMLInputElement>('input');
    end!.value = '0:03.5';
    [...editor.querySelectorAll('button')].find((b) => b.classList.contains('primary'))!.click();
    expect(editor.hidden).toBe(true);
    expect(overlay.currentCues[0]).toMatchObject({ text: 'ich sehe dich nicht', endMs: 3500, fixed: true });
    await settle();
    video.dispatchEvent(new Event('timeupdate'));
    expect(root().querySelector('.line')!.textContent).toBe('ich sehe dich nicht');
    expect(rows()[0]!.classList.contains('fixed')).toBe(true);
    await settle();
    expect((store.get(FIXES_KEY) as Record<string, { ops: unknown[] }>)['web:example.com/v']!.ops).toHaveLength(1);
    expect(overlay.fixes).toEqual({ count: 1, missing: 0 });

    press('z');
    await settle();
    expect(overlay.currentCues[0]!.text).toBe('ich sehe dich');
    expect(store.get(FIXES_KEY)).toEqual({});
  });

  it('lays the kept fixes over the track when the title is played again', async () => {
    store.set(FIXES_KEY, { 'web:example.com/v': { ops: [{ kind: 'merge', at: { startMs: 1000, text: 'ich sehe dich' }, next: { startMs: 4000, text: 'wir gehen nach Hause' }, when: 1 }], updated: 1 } });
    await start();
    expect(overlay.currentCues.map((c) => c.text)).toEqual(['ich sehe dich wir gehen nach Hause', 'das Ende']);
  });

  it('splits at the cursor and joins with the next line from the editor', async () => {
    await start();
    overlay['tools'].edit(1);
    const editor = root().querySelector<HTMLElement>('.line-editor')!;
    const text = editor.querySelector('textarea')!;
    text.setSelectionRange(9, 9);
    [...editor.querySelectorAll('button')].find((b) => b.textContent === 'Split at the cursor')!.click();
    expect(overlay.currentCues.map((c) => c.text)).toEqual(['ich sehe dich', 'wir gehen', 'nach Hause', 'das Ende']);
    overlay['tools'].edit(0);
    [...root().querySelectorAll<HTMLButtonElement>('.line-editor button')].find((b) => b.textContent === 'Join with the next line')!.click();
    expect(overlay.currentCues.map((c) => c.text)).toEqual(['ich sehe dich wir gehen', 'nach Hause', 'das Ende']);
    overlay.fixesCommand('undo');
    overlay.fixesCommand('undo');
    expect(overlay.currentCues.map((c) => c.text)).toEqual(cues.map((c) => c.text));
  });

  it('saves the track with the fixes and the timing', async () => {
    await start();
    overlay.setTiming({ offsetMs: 2000, ratio: 1 });
    const file = overlay.exportTrack('srt')!;
    expect(file.name).toBe('Test video.de.srt');
    expect(file.text.split('\n').slice(0, 3)).toEqual(['1', '00:00:03,000 --> 00:00:05,000', 'ich sehe dich']);
  });

  it('shows the track as written, with its notes, in the transcript', async () => {
    const written: Cue[] = [{ startMs: 1000, endMs: 3000, text: '[Musik] ich sehe dich' }, ...cues.slice(1)];
    const shown = cues.slice();
    noteSource(shown, written);
    await start('de', shown);
    press('T', { shiftKey: true });
    const notes = root().querySelector<HTMLButtonElement>('.transcript-notes')!;
    expect(notes.hidden).toBe(false);
    notes.click();
    expect(root().querySelector('.transcript-list li .transcript-text')!.textContent).toBe('[Musik] ich sehe dich');
    expect(root().querySelector('.transcript-edit')).toBeNull();
  });

  it('puts the cover bar up and away with its key, and remembers it for the site and title', async () => {
    await start();
    const bar = root().querySelector<HTMLElement>('.cover')!;
    expect(bar.hidden).toBe(true);
    press('C', { shiftKey: true });
    expect(bar.hidden).toBe(false);
    await settle();
    const memory = store.get(TOOLBOX_MEMORY_KEY) as { cover: Record<string, { on: boolean }> };
    expect(memory.cover['title:web:example.com/v']!.on).toBe(true);
    expect(memory.cover[`site:${location.hostname}`]!.on).toBe(true);
    // Arrows on the focused bar move it; Space still belongs to the video.
    bar.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowUp', bubbles: true, composed: true }));
    expect(bar.style.top).toBe('77%');
    press('C', { shiftKey: true });
    expect(bar.hidden).toBe(true);
  });

  it('marks a speech-recognition line, shades its doubtful words and tells the card', async () => {
    const words = (text: string, confs: number[]) => text.split(' ').map((w, i) => ({ text: i ? ` ${w}` : w, startMs: i * 100, conf: confs[i] }));
    const asr: Cue[] = [
      { startMs: 1000, endMs: 3000, text: 'ich sehe dich', words: words('ich sehe dich', [0.9, 0.2, 0.95]) },
      { startMs: 4000, endMs: 6000, text: 'wir gehen nach Hause', words: words('wir gehen nach Hause', [0.9, 0.85, 0.8, 0.9]) },
      { startMs: 7000, endMs: 9000, text: 'das ist gut', words: words('das ist gut', [0.9, 0.7, 0.9]) },
    ];
    overlay = new (await import('../lib/overlay.ts')).SubtitleOverlay({ video, mount, lang: 'de', fixesKey: 'yt:x', source: () => ({ site: 'youtube', id: 'x', title: 'T', url: 'https://www.youtube.com/watch?v=x' }) });
    overlay.setTrack({ kind: 'auto', origin: 'site' });
    overlay.setCues(asr);
    await settle();
    video.dispatchEvent(new Event('timeupdate'));
    const tag = root().querySelector<HTMLElement>('.machine-tag')!;
    expect(tag.hidden).toBe(false);
    expect(tag.getAttribute('aria-label')).toMatch(/speech recognition/);
    expect([...root().querySelectorAll('.word.doubtful')].map((w) => w.textContent)).toEqual(['sehe']);
    press('e');
    await settle();
    const mine = sent.find((r) => r.type === 'mine') as { card: { scene: { machine?: string; doubtful?: boolean } } } | undefined;
    expect(mine?.card.scene).toMatchObject({ machine: 'speech', doubtful: true });
  });

  it('skips a long silence when switched on with its key, and goes back with the undo key', async () => {
    await start();
    state.paused = false;
    state.time = 8; // between "wir gehen nach Hause" (ends 6 s) and "das Ende" (20 s)
    press('g');
    // A moment after the key (not right after a seek): the next frame jumps.
    overlay['tools']['lastSeekAt'] = -Infinity;
    overlay['tools'].tick();
    expect(state.time).toBeCloseTo(20 - 0.7, 3);
    press('z');
    expect(state.time).toBe(8);
    // The same gap is not skipped again.
    overlay['tools'].tick();
    expect(state.time).toBe(8);
  });

  it('sets a Japanese line top to bottom with its key, and remembers it for the language', async () => {
    await start('ja', [{ startMs: 1000, endMs: 3000, text: '今日はいい天気' }]);
    press('V', { shiftKey: true });
    expect(root().querySelector('.frame')!.classList.contains('vertical')).toBe(true);
    await settle();
    expect((store.get(TOOLBOX_KEY) as { vertical: string[] }).vertical).toEqual(['ja']);
    // A word of the column opens as across.
    const word = [...root().querySelectorAll<HTMLElement>('.line .word')].find((w) => w.textContent === '今日はいい天気')!;
    word.click();
    await settle();
    expect(root().querySelector('.popup')!.classList.contains('open')).toBe(true);
    press('Escape');
    press('V', { shiftKey: true });
    expect(root().querySelector('.frame')!.classList.contains('vertical')).toBe(false);
  });
});
