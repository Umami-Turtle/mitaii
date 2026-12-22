// @vitest-environment jsdom
// W71 (SUB-21): couch mode: a remote's arrows and OK, and a game controller.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const area = vi.hoisted(() => ({ data: {} as Record<string, unknown> }));
vi.mock('wxt/browser', () => ({ browser: { storage: { local: { get: async (key: string) => ({ [key]: area.data[key] }), set: async (v: Record<string, unknown>) => void Object.assign(area.data, v) } } } }));
const { Couch, couchKey, PadReader, PAD } = await import('../lib/overlay/couch.ts');
const { SHORTCUTS } = await import('../lib/shortcuts.ts');

const pad = (buttons: number[] = [], axes = [0, 0], mapping = 'standard') => ({ connected: true, index: 0, mapping: mapping as GamepadMappingType, axes, buttons: Array.from({ length: 17 }, (_, i) => ({ pressed: buttons.includes(i) })) });
const press = (key: string, more: Partial<KeyboardEvent> = {}) => ({ key, shiftKey: false, ctrlKey: false, altKey: false, metaKey: false, ...more }) as KeyboardEvent;

describe('the remote', () => {
  it('goes by lines, and by words once one is chosen', () => {
    expect(['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Enter', 'GoBack', 'x'].map((k) => couchKey(press(k), false))).toEqual(['prevLine', 'nextLine', 'revealTranslation', 'nextWord', 'playPause', 'back', undefined]);
    expect(['ArrowLeft', 'ArrowRight', 'ArrowDown', 'Enter'].map((k) => couchKey(press(k), true))).toEqual(['prevWord', 'nextWord', 'leaveWord', 'pinWord']);
    // The timing keys stay what they are.
    expect(couchKey(press('ArrowLeft', { shiftKey: true }), false)).toBeUndefined();
  });
});

describe('the controller', () => {
  it('counts a button once, and goes on while a direction is held', () => {
    const r = new PadReader();
    expect(r.read([pad([0, 15])], 0)).toEqual([0, 15]);
    expect(r.read([pad([0, 15])], 100)).toEqual([]);
    expect(r.read([pad([0, 15])], 600)).toEqual([15]);
    expect(r.read([pad([0, 15])], 700)).toEqual([]);
    expect(r.read([pad([0, 15])], 800)).toEqual([15]);
    expect(r.read([pad()], 900)).toEqual([]);
    expect(r.read([pad([0])], 1000)).toEqual([0]);
  });

  it('reads the stick as the cross, without flicker at the edge', () => {
    const r = new PadReader();
    expect(r.read([pad([], [0.5, 0.1])], 0)).toEqual([]);
    expect(r.read([pad([], [0.7, 0.3])], 10)).toEqual([15]);
    expect(r.read([pad([], [0.5, 0.3])], 20)).toEqual([]);
    expect(r.read([pad([], [0.7, 0.3])], 30)).toEqual([]);
    expect(r.read([pad([], [0.1, 0.1])], 40)).toEqual([]);
    expect(r.read([pad([], [0.2, -0.9])], 50)).toEqual([12]);
  });

  it('leaves other layouts alone, and what was held when the page came to the front', () => {
    const r = new PadReader();
    expect(r.read([null, pad([0], [0, 0], '')], 0)).toEqual([]);
    r.settle([pad([1])]);
    expect(r.read([pad([1])], 10)).toEqual([]);
    expect(r.read([pad()], 20)).toEqual([]);
    expect(r.read([pad([1])], 30)).toEqual([1]);
  });

  it('knows only actions there are', () => {
    const known = new Set<string>([...SHORTCUTS.map((s) => s.action), 'left', 'right', 'up', 'down', 'ok', 'back', 'couch']);
    expect(Object.values(PAD).filter((a) => !known.has(a))).toEqual([]);
  });
});

describe('couch mode', () => {
  let word = false;
  let ready = true;
  const acts: string[] = [];
  const said: string[] = [];
  const make = () => new Couch({ frame: document.createElement('div'), word: () => word, ready: () => ready, act: (a) => (acts.push(a), a !== 'mine'), say: (text) => void said.push(text), key: () => 'Shift+G' });
  beforeEach(() => { area.data = {}; word = false; ready = true; acts.length = said.length = 0; });
  afterEach(() => void vi.unstubAllGlobals());

  it('leaves the arrows to the site until it is on, and without subtitles', async () => {
    const couch = make();
    expect(couch.key(press('ArrowLeft'))).toBe(false);
    couch.toggle();
    expect(said[0]).toContain('Shift+G');
    expect(couch.key(press('ArrowLeft'))).toBe(true);
    ready = false;
    expect(couch.key(press('ArrowLeft'))).toBe(false);
    expect(acts).toEqual(['prevLine']);
    // Kept for the next episode.
    await Promise.resolve();
    const next = make();
    await new Promise((r) => setTimeout(r));
    expect(next.on).toBe(true);
    expect(said).toHaveLength(1);
    couch.destroy(); next.destroy();
  });

  it('does not play and pause in turns while OK is held', () => {
    const couch = make();
    couch.toggle();
    expect(couch.key(press('Enter', { repeat: true }))).toBe(true);
    expect(acts).toEqual([]);
    couch.destroy();
  });

  it('comes on with the first button of a controller, and stays off once taken back', () => {
    const couch = make();
    couch.press(5);
    expect(couch.on).toBe(true);
    couch.press(9);
    expect(couch.on).toBe(false);
    couch.press(5);
    couch.press(0);
    expect(couch.on).toBe(false);
    word = true;
    couch.press(0);
    couch.press(13);
    couch.press(16); // the maker's own button
    expect(acts).toEqual(['nextLine', 'nextLine', 'playPause', 'pinWord', 'leaveWord']);
    couch.destroy();
  });

  it('reads the browser’s controllers only while there is one, and the page is in front', () => {
    const frames: FrameRequestCallback[] = [];
    vi.stubGlobal('requestAnimationFrame', (f: FrameRequestCallback) => frames.push(f));
    vi.stubGlobal('cancelAnimationFrame', () => {});
    let pads: unknown[] = [];
    Object.defineProperty(navigator, 'getGamepads', { value: () => pads, configurable: true });
    const focus = vi.spyOn(document, 'hasFocus').mockReturnValue(true);
    const couch = make();
    expect(frames).toHaveLength(0);
    pads = [pad([4])];
    window.dispatchEvent(new Event('gamepadconnected'));
    const step = (at: number) => frames.pop()!(at);
    step(0); // the press that made it known
    pads = [pad()];
    step(10);
    pads = [pad([4])];
    step(20);
    expect(acts).toEqual(['prevLine']);
    focus.mockReturnValue(false);
    pads = [pad([5])];
    step(30);
    expect(acts).toEqual(['prevLine']);
    pads = [null];
    step(40);
    expect(frames).toHaveLength(0);
    couch.destroy();
  });
});
