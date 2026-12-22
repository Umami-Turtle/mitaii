// @vitest-environment jsdom
/**
 * W63 inside the overlay: signs and songs of a styled file stay out of the line (SUB-23), two people
 * talking at once are two lines, the word being said is marked (ACQ-09), listen-first holds back by kind of
 * line (SUB-79), and the hard stretches show on the site's own bar (SUB-82).
 */
import type { Cue, Token } from '@mitaii/engine/view';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// The first test loads the whole overlay, slow on a busy machine.
vi.setConfig({ testTimeout: 30_000 });
const store = new Map<string, unknown>();
const listeners = new Set<(changes: Record<string, { newValue?: unknown }>, area: string) => void>();
vi.mock('wxt/browser', () => ({
  browser: {
    storage: {
      local: {
        get: async (keys?: string | string[] | null) => {
          const list = keys == null ? [...store.keys()] : Array.isArray(keys) ? keys : [keys];
          return Object.fromEntries(list.filter((k) => store.has(k)).map((k) => [k, structuredClone(store.get(k))]));
        },
        set: async (items: Record<string, unknown>) => {
          for (const [k, v] of Object.entries(items)) store.set(k, structuredClone(v));
          for (const l of listeners) l(Object.fromEntries(Object.entries(items).map(([k, v]) => [k, { newValue: v }])), 'local');
        },
        remove: async () => {},
      },
      session: { get: async () => ({}), set: async () => {}, remove: async () => {} },
      onChanged: { addListener: (l: never) => listeners.add(l), removeListener: (l: never) => listeners.delete(l) },
    },
    runtime: {
      sendMessage: async (message: { type: string }) => (message.type === 'overlay:states' ? { ok: true, value: {} } : { ok: false, error: 'not in this test' }),
      getURL: (path: string) => `chrome-extension://test${path}`,
      onMessage: { addListener: () => {}, removeListener: () => {} },
    },
  },
}));
vi.mock('../lib/protocol.ts', () => ({
  send: async (request: { type: string; lines?: string[] }) => (request.type === 'analyze' ? { lines: request.lines!.map(tokenize), states: { 'ja|x': 'known' } } : null),
}));
vi.mock('../lib/capture.ts', () => ({ LineCapture: class { lineShown() {} dispose() {} } }));

function tokenize(line: string): Token[] {
  return [...line.matchAll(/([\p{L}\p{N}]+)|[^\p{L}\p{N}]+/gu)].map((m) => ({ text: m[0], start: m.index, end: m.index + m[0].length, isWord: Boolean(m[1]), ...(m[1] && { lemma: m[0].toLowerCase(), itemKey: `${m[0].toLowerCase()}|x`, gloss: 'x' }) }));
}

const { saveToolbox } = await import('../lib/overlay/toolbox.ts');
const { DEFAULT_WATCHING } = await import('../lib/watching.ts');

describe('watching tools of wave 12 in the overlay', () => {
  let video: HTMLVideoElement;
  let player: HTMLElement;
  let overlay: import('../lib/overlay.ts').SubtitleOverlay;
  let time: number;
  const root = () => player.querySelector('[data-mitaii="overlay"]')!.shadowRoot!;
  const seen = (selector: string) => {
    const el = root().querySelector<HTMLElement>(selector);
    return el && !el.hidden ? el.textContent : '';
  };
  const line = () => seen('.line:not(.other)');
  /** Goes to a moment and lets a few frames pass. */
  const at = async (ms: number) => {
    time = ms / 1000;
    for (let i = 0; i < 4; i++) await new Promise((r) => requestAnimationFrame(r));
  };

  async function start(cues: Cue[]) {
    overlay = new (await import('../lib/overlay.ts')).SubtitleOverlay({ video, mount: player, lang: 'de', source: () => ({ site: 'web', id: 'v', title: 'Test', url: 'https://example.com/v' }) });
    overlay.setCues(cues);
    await new Promise((r) => setTimeout(r, 20));
  }

  beforeEach(() => {
    store.clear();
    time = 0;
    player = document.createElement('div');
    player.innerHTML = '<div><video></video></div><div class="vjs-progress-holder" style="position:relative"></div>';
    video = player.querySelector('video')!;
    Object.defineProperties(video, { currentTime: { get: () => time, set: (v: number) => (time = v) }, paused: { get: () => true }, duration: { get: () => 30 } });
    document.body.append(player);
  });
  afterEach(() => {
    overlay.destroy();
    document.body.replaceChildren();
    listeners.clear();
  });

  it('keeps signs and songs out of the line, and leaves them out when asked', async () => {
    await start([
      { startMs: 1000, endMs: 4000, text: 'wir gehen nach Hause' },
      { startMs: 1000, endMs: 4000, text: 'Hauptbahnhof', role: 'sign' },
    ]);
    await at(2000);
    expect(line()).toBe('wir gehen nach Hause');
    expect([...root().querySelectorAll('.sign')].map((s) => s.textContent)).toEqual(['Hauptbahnhof']);
    expect(overlay.currentCues.map((c) => c.text)).toEqual(['wir gehen nach Hause']);
    await saveToolbox({ signs: false });
    await at(2100);
    expect(root().querySelectorAll('.sign')).toHaveLength(0);
  });

  it('shows two people talking at once as two lines', async () => {
    await start([
      { startMs: 1000, endMs: 5000, text: 'das Wetter ist kalt' },
      { startMs: 2000, endMs: 4000, text: 'gib mir das Buch' },
    ]);
    await at(3000);
    expect(line()).toBe('gib mir das Buch');
    expect([...root().querySelectorAll('.line.other')].map((o) => o.textContent)).toEqual(['das Wetter ist kalt']);
    await at(4500);
    expect(line()).toBe('das Wetter ist kalt');
    expect(root().querySelectorAll('.line.other')).toHaveLength(0);
  });

  it('takes the other person’s line away also when the lines are drawn again just as it ends', async () => {
    await start([
      { startMs: 1000, endMs: 5000, text: 'das Wetter ist kalt' },
      { startMs: 2000, endMs: 4000, text: 'gib mir das Buch' },
    ]);
    await at(3000);
    expect(root().querySelectorAll('.line.other')).toHaveLength(1);
    overlay.setSoundOnly(true);
    await at(4500);
    expect(root().querySelectorAll('.line.other')).toHaveLength(0);
  });

  it('marks the word being said only when asked', async () => {
    await start([{ startMs: 1000, endMs: 4000, text: 'keine Zeit', words: [{ text: 'keine', startMs: 1000 }, { text: 'Zeit', startMs: 2500 }] } as Cue]);
    await at(3000);
    expect(root().querySelector('.saying')).toBeNull();
    await saveToolbox({ markSaying: true });
    await at(3100);
    expect(root().querySelector('.saying')?.textContent).toBe('Zeit');
    await at(1500);
    expect(root().querySelector('.saying')?.textContent).toBe('keine');
  });

  it('with listen-first holds speech back, shows songs, and the translation when asked', async () => {
    await start([
      { startMs: 1000, endMs: 3000, text: 'ich sehe dich' },
      { startMs: 4000, endMs: 6000, text: '♪ alle meine Entchen ♪' },
    ]);
    overlay.setTranslation([
      { startMs: 1000, endMs: 3000, text: 'I see you' },
      { startMs: 4000, endMs: 6000, text: 'all my ducklings' },
    ]);
    overlay.setWatching({ ...DEFAULT_WATCHING, listenFirst: true });
    await at(2000);
    expect([line(), seen('.held'), seen('.translation')]).toEqual(['', '• • •', '']);
    await at(5000);
    expect([line(), seen('.held'), seen('.translation')]).toEqual(['♪ alle meine Entchen ♪', '', 'all my ducklings']);
    await saveToolbox({ songsAtOnce: false, holdTranslation: false });
    await at(5100);
    expect([line(), seen('.held'), seen('.translation')]).toEqual(['ich sehe dich', '• • •', 'all my ducklings']);
    await at(2000);
    expect([line(), seen('.held'), seen('.translation')]).toEqual(['', '• • •', 'I see you']);
    overlay.setWatching({ ...DEFAULT_WATCHING, listenFirst: false });
    await at(2100);
    expect([line(), seen('.held'), seen('.translation')]).toEqual(['ich sehe dich', '', 'I see you']);
  });

  it('puts the hard stretches on the site’s own bar, not during an advert or with the setting off', async () => {
    const strip = () => player.querySelector<HTMLElement>('.vjs-progress-holder > [data-mitaii="difficulty"]');
    await start([
      { startMs: 1000, endMs: 4000, text: 'lauter unbekannte Wörter hier' },
      { startMs: 10_000, endMs: 13_000, text: 'ja ja ja' },
    ]);
    await saveToolbox({ difficultyMap: true });
    // Drawn once the lines are analysed: looked at every five seconds.
    for (let i = 0; i < 80 && !strip(); i++) await new Promise((r) => setTimeout(r, 100)).then(() => at(2000));
    expect(strip()).not.toBeNull();
    overlay.setHidden(true);
    expect(strip()).toBeNull();
    overlay.setHidden(false);
    expect(strip()).not.toBeNull();
    await saveToolbox({ difficultyMap: false });
    await at(2100);
    expect(strip()).toBeNull();
    await saveToolbox({ difficultyMap: true });
    await at(2200);
    expect(strip()).not.toBeNull();
    overlay.destroy();
    expect(strip()).toBeNull();
  });
});
