// @vitest-environment jsdom
/**
 * Wave 9 (W44), watching tools in the subtitle line: "Didn't catch that" (SUB-16), bookmarked lines
 * (SUB-18), speaker names and sound-only lines (SUB-20), listen-first (SUB-08), hover delay, click-only and
 * the easy-to-read font (UX-05), and Shift-drag phrases (SUB-17).
 */
import type { Cue, Token } from '@mitaii/engine/view';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { bookmarkedCues, findSame, MAX_BOOKMARKS, toggled, type LineBookmark, type NewBookmark } from '../lib/bookmarks.ts';
import { listenView, LISTEN_KEEP_MS, missedTarget, phraseKey, phraseTarget, snapToWords, soundOnly, speakerLabel, stepLine, vttVoices } from '../lib/overlay/lines.ts';
import { clashes, SHORTCUT_INFO } from '../lib/shortcuts.ts';
import { DEFAULT_WATCHING, FONTS, normalizeWatching } from '../lib/watching.ts';

// Extension APIs some overlay modules reach for at start (jsdom has none).
vi.hoisted(() => {
  const noop = () => {};
  (globalThis as Record<string, unknown>).chrome ??= {
    storage: { onChanged: { addListener: noop, removeListener: noop }, local: { get: async () => ({}), set: async () => {} } },
    runtime: { sendMessage: async () => undefined },
  };
});

const cue = (startMs: number, endMs: number, text: string, extra: Partial<Cue> = {}): Cue => ({ startMs, endMs, text, ...extra });

describe('sound-only lines and speakers (SUB-20)', () => {
  it('knows lines that are only a sound', () => {
    for (const text of ['[Musik]', '(laughs)', '♪…♪', '♪ ~ ♪', '（拍手）', '[door slams] (sighs)', '【音乐】']) expect(soundOnly(text), text).toBe(true);
    for (const text of ['(laughs) Very funny.', '♪ la la la ♪', 'Hallo', '', '[Musik]\nJa.']) expect(soundOnly(text), text).toBe(false);
  });

  it('shows names written in capitals as words, and other names as they are', () => {
    expect(speakerLabel({ speaker: 'MARIA' })).toBe('Maria');
    expect(speakerLabel({ speaker: 'MANN 2, MARIA' })).toBe('Mann 2, Maria');
    expect(speakerLabel({ speaker: 'Dr. Ben Weiß' })).toBe('Dr. Ben Weiß');
    expect(speakerLabel({ speaker: '田中' })).toBe('田中');
    expect(speakerLabel({ speaker: '  ' })).toBeUndefined();
    expect(speakerLabel(undefined)).toBeUndefined();
  });

  it('reads the speakers of a cue the browser parsed from its WebVTT voices', () => {
    expect(vttVoices('<v Maria>Ich habe heute keine Zeit.')).toBe('Maria');
    expect(vttVoices('<v.loud Dr. Ben Weiß>Ja!</v> <v Anna>Nein.</v> <v Anna>Doch.')).toBe('Dr. Ben Weiß, Anna');
    expect(vttVoices('<i>kein Sprecher</i>')).toBeUndefined();
  });

  it('steps over sound-only lines', () => {
    const cues = [cue(0, 1000, 'eins'), cue(1000, 2000, '[Musik]'), cue(2000, 3000, '♪♪'), cue(3000, 4000, 'vier')];
    expect(stepLine(cues, 0, 1)).toBe(3);
    expect(stepLine(cues, 3, -1)).toBe(0);
    expect(stepLine(cues, 0, -1)).toBe(-1);
  });
});

describe("Didn't catch that (SUB-16)", () => {
  const cues = [cue(1000, 3000, 'eins'), cue(4000, 6000, 'zwei'), cue(6000, 6500, '[Musik]'), cue(6500, 9000, 'drei')];

  it('goes back to the line just heard, not one that has only just begun', () => {
    expect(missedTarget(cues, 3500)).toBe(0); // in the gap after "eins"
    expect(missedTarget(cues, 4300)).toBe(0); // "zwei" has only just begun
    expect(missedTarget(cues, 5500)).toBe(1); // "zwei" heard for a while
    expect(missedTarget(cues, 6800)).toBe(1); // "drei" just began; the sound line is skipped
    expect(missedTarget(cues, 500)).toBe(-1);
  });

  it('goes one more line back on a second press', () => {
    expect(missedTarget(cues, 4001, 1)).toBe(0);
    expect(missedTarget(cues, 1001, 0)).toBe(-1);
  });
});

describe('listen-first (SUB-08)', () => {
  const cues = [cue(1000, 3000, 'eins'), cue(3000, 5000, 'zwei'), cue(5500, 6000, '[Musik]'), cue(20_000, 21_000, 'drei')];

  it('holds the line being said back, and shows it once it has ended', () => {
    expect(listenView(cues, 2000, new Set())).toEqual({ show: -1, held: 0 });
    expect(listenView(cues, 3500, new Set())).toEqual({ show: 0, held: 1 });
    expect(listenView(cues, 5200, new Set())).toEqual({ show: 1, held: -1 });
  });

  it('shows a line at once when asked for, and sound-only lines always', () => {
    expect(listenView(cues, 2000, new Set([0]))).toEqual({ show: 0, held: -1 });
    expect(listenView(cues, 5700, new Set())).toEqual({ show: 2, held: -1 });
  });

  it('lets the last line go after a while with nothing said', () => {
    expect(listenView(cues, 6000 + LISTEN_KEEP_MS - 10, new Set()).show).toBe(2);
    expect(listenView(cues, 6000 + LISTEN_KEEP_MS + 10, new Set()).show).toBe(-1);
  });
});

describe('Shift-drag phrases (SUB-17)', () => {
  const tokens: Token[] = [
    { text: 'wir', start: 0, end: 3, isWord: true, itemKey: 'wir|pron' },
    { text: ' ', start: 3, end: 4, isWord: false },
    { text: 'gehen', start: 4, end: 9, isWord: true, itemKey: 'gehen|verb' },
    { text: ' ', start: 9, end: 10, isWord: false },
    { text: 'nach', start: 10, end: 14, isWord: true, itemKey: 'nach|adp' },
  ];

  it('widens a drag to the whole words it touches', () => {
    expect(snapToWords(tokens, [6, 11])).toEqual({ span: [4, 14], words: [2, 4] });
    expect(snapToWords(tokens, [3, 4])).toBeUndefined();
  });

  it('saves a phrase as one expression with its words marked', () => {
    const found: Token = { text: 'gehen nach', start: 0, end: 10, isWord: true, lemma: 'gehen nach', gloss: 'go to' };
    expect(phraseTarget(tokens, [2, 4], found)).toMatchObject({ kind: 'expression', itemKey: 'gehen nach|phrase', headword: 'gehen nach', gloss: 'go to', marks: [[4, 9], [10, 14]], entryIds: [] });
    expect(phraseKey('  Nach  Hause ')).toBe('nach hause|phrase');
  });
});

describe('bookmarked lines (SUB-18)', () => {
  const source = { site: 'web' as const, id: 'https://example.com/v', title: 'Test', url: 'https://example.com/v', startMs: 4000, endMs: 6000 };
  const line: NewBookmark = { lang: 'de', text: 'wir gehen', source };
  let n = 0;
  const make = () => ({ id: `b${++n}`, at: n });

  it('adds a line, and takes it away when bookmarked again', () => {
    const first = toggled([], line, make);
    expect(first.saved).toBe(true);
    expect(first.list).toHaveLength(1);
    expect(findSame(first.list, { ...line, source: { ...source, startMs: 4400 } })).toBe(first.bookmark);
    const again = toggled(first.list, line, make);
    expect(again).toMatchObject({ saved: false, list: [] });
    // Another video's line with the same text is another bookmark.
    expect(toggled(first.list, { ...line, source: { ...source, id: 'other' } }, make).list).toHaveLength(2);
  });

  it('keeps the newest when full', () => {
    const full = Array.from({ length: MAX_BOOKMARKS }, (_, i): LineBookmark => ({ ...line, text: `t${i}`, id: `x${i}`, at: i }));
    const { list } = toggled(full, line, make);
    expect(list).toHaveLength(MAX_BOOKMARKS);
    expect(list[0]!.text).toBe('wir gehen');
  });

  it('finds the bookmarked lines in a track by text and nearest time', () => {
    const cues = [cue(1000, 2000, 'ja'), cue(4000, 6000, 'wir\ngehen'), cue(9000, 9500, 'ja')];
    const marks = bookmarkedCues([{ ...line, id: 'a', at: 0 }, { ...line, text: 'ja', id: 'b', at: 0, source: { ...source, startMs: 9100 } }, { ...line, text: 'fehlt', id: 'c', at: 0 }], cues, (ms) => ms);
    expect([...marks].sort()).toEqual([1, 2]);
  });
});

describe('keys and settings', () => {
  it('has free default keys for the new actions', () => {
    expect(SHORTCUT_INFO.missedLine.key).toBe('H');
    expect(SHORTCUT_INFO.bookmarkLine.key).toBe('B');
    expect(clashes({ keys: {}, sitesOff: {} }).size).toBe(0);
    expect(SHORTCUT_INFO.missedLine.label).toMatch(/catch/);
  });

  it('keeps today’s behaviour by default and reads older saves', () => {
    expect(DEFAULT_WATCHING).toMatchObject({ listenFirst: false, clickOnly: false, hoverDelayMs: 150 });
    expect(normalizeWatching({ sweep: false })).toMatchObject({ listenFirst: false, clickOnly: false });
    expect(FONTS.easyRead).toMatch(/Verdana/);
  });
});

// ---------------------------------------------------------------- the overlay

const sent: { type: string; [k: string]: unknown }[] = [];
const called: { type: string; [k: string]: unknown }[] = [];

vi.mock('../lib/protocol.ts', () => ({
  send: vi.fn(async (request: { type: string; lines?: string[]; card?: { itemKey?: string; headword?: string } }) => {
    sent.push(request);
    if (request.type === 'analyze') return { lines: request.lines!.map(tokenize), states: {}, classes: request.lines!.map(() => []) };
    if (request.type === 'entries') return [];
    if (request.type === 'event') return { state: 'lookedUp' };
    if (request.type === 'mine') return { outcome: 'created', card: { id: 'c1', itemKey: request.card!.itemKey, scenes: [{}] }, undo: { cardId: 'c1', sceneId: 's1' } };
    return null;
  }),
}));
vi.mock('../lib/modules/types.ts', () => ({
  callModule: vi.fn(async (message: { type: string; text?: string }) => {
    called.push(message);
    if (message.type === 'ai:status') return { enabled: false };
    if (message.type === 'ai:explain') return { state: 'off' };
    if (message.type === 'overlay:bookmark') return { saved: !called.some((m) => m !== message && m.type === 'overlay:bookmark') };
    if (message.type === 'overlay:bookmarks') return [];
    if (message.type === 'overlay:listenMiss') return 1;
    if (message.type === 'overlay:phrase') return { token: { text: message.text, start: 0, end: message.text!.length, isWord: true, lemma: 'nach Hause', itemKey: 'nach hause|phrase', gloss: 'home' }, state: 'new' };
    return null;
  }),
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

function tokenize(line: string): Token[] {
  const out: Token[] = [];
  let at = 0;
  for (const m of line.matchAll(/\p{L}+|[^\p{L}]+/gu)) {
    const word = /\p{L}/u.test(m[0]);
    out.push({ text: m[0], start: at, end: at + m[0].length, isWord: word, ...(word && { lemma: m[0].toLowerCase(), itemKey: `${m[0].toLowerCase()}|x`, gloss: `gloss of ${m[0]}` }) });
    at += m[0].length;
  }
  return out;
}

const press = (key: string, init: KeyboardEventInit = {}) => window.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, ...init }));

describe('the overlay with the watching tools', () => {
  const cues: Cue[] = [
    cue(1000, 3000, 'ich sehe dich', { speaker: 'MARIA' }),
    cue(4000, 6000, 'wir gehen nach Hause'),
    cue(6000, 7000, '[Musik]'),
    cue(7000, 9000, 'das Ende'),
  ];
  let video: HTMLVideoElement;
  let mount: HTMLElement;
  let overlay: import('../lib/overlay.ts').SubtitleOverlay;
  let state: { time: number; paused: boolean };

  beforeEach(async () => {
    sent.length = 0;
    called.length = 0;
    state = { time: 1.5, paused: false };
    video = document.createElement('video');
    Object.defineProperties(video, {
      currentTime: { get: () => state.time, set: (v: number) => (state.time = v) },
      paused: { get: () => state.paused },
      duration: { get: () => 80 },
      playbackRate: { get: () => 1, set: () => {} },
    });
    video.play = vi.fn(async () => {
      state.paused = false;
    });
    video.pause = vi.fn(() => {
      state.paused = true;
    });
    mount = document.createElement('div');
    document.body.append(video, mount);
    const { SubtitleOverlay } = await import('../lib/overlay.ts');
    overlay = new SubtitleOverlay({ video, mount, lang: 'de', source: () => ({ site: 'web', id: 'https://example.com/v', title: 'Test', url: 'https://example.com/v' }) });
    overlay.setCues(cues);
    await vi.waitFor(() => expect(sent.some((r) => r.type === 'analyze')).toBe(true));
    await Promise.resolve();
    at(1.5);
  });

  afterEach(() => {
    overlay.destroy();
    document.body.replaceChildren();
  });

  const root = () => mount.querySelector('[data-mitaii="overlay"]')!.shadowRoot!;
  const line = () => root().querySelector<HTMLElement>('.line')!;
  const words = () => [...root().querySelectorAll<HTMLElement>('.line .word')];
  const message = () => root().querySelector<HTMLElement>('.message')!;
  const at = (seconds: number) => {
    state.time = seconds;
    video.dispatchEvent(new Event('timeupdate'));
  };
  const watch = (w: Parameters<typeof normalizeWatching>[0]) => overlay.setWatching(normalizeWatching(w));

  it('names the speaker above the line, and dims a sound-only line', () => {
    const speaker = root().querySelector<HTMLElement>('.speaker')!;
    expect(speaker.hidden).toBe(false);
    expect(speaker.textContent).toBe('Maria:');
    expect(line().textContent).toBe('ich sehe dich');
    at(6.5);
    expect(speaker.hidden).toBe(true);
    expect(line().classList.contains('sound')).toBe(true);
    expect(words()).toHaveLength(0);
  });

  it('skips sound-only lines with the line keys and never mines one', async () => {
    at(5);
    press('d');
    expect(state.time).toBeCloseTo(7.001);
    at(7.5);
    press('a');
    expect(state.time).toBeCloseTo(4.001);
    at(6.5);
    press('e');
    await Promise.resolve();
    expect(sent.some((r) => r.type === 'mine')).toBe(false);
    expect(message().textContent).toMatch(/only a sound/);
  });

  it("goes back to the line just heard with its text, records a miss, and one more line on a second press", async () => {
    press('q'); // lines hidden (listening practice)
    at(4.3); // "wir gehen…" has only just begun
    press('h');
    expect(state.time).toBeCloseTo(1.001);
    expect(line().textContent).toBe('ich sehe dich');
    expect(line().classList.contains('masked')).toBe(false);
    await vi.waitFor(() => expect(called.find((m) => m.type === 'overlay:listenMiss')).toMatchObject({ lang: 'de', keys: ['ich|x', 'sehe|x', 'dich|x'] }));
    at(7.5);
    press('h');
    expect(state.time).toBeCloseTo(4.001);
    press('h'); // at once again: one more line back
    expect(state.time).toBeCloseTo(1.001);
  });

  it('goes back a few seconds where there are no lines', () => {
    overlay.setCues([]);
    state.time = 30;
    press('h');
    expect(state.time).toBe(25);
  });

  it('bookmarks the line without pausing, marks it in the transcript, and takes it back on a second press', async () => {
    at(4.5);
    press('b');
    await vi.waitFor(() => expect(message().textContent).toMatch(/bookmarked/));
    const request = called.find((m) => m.type === 'overlay:bookmark') as { line: NewBookmark } | undefined;
    expect(request?.line).toMatchObject({ lang: 'de', text: 'wir gehen nach Hause', source: { startMs: 4000, endMs: 6000, title: 'Test' } });
    expect(state.paused).toBe(false);
    expect(line().classList.contains('bookmarked')).toBe(true);
    press('T', { shiftKey: true });
    const rows = [...root().querySelectorAll<HTMLElement>('.transcript li')];
    expect(rows[1]!.querySelector('.transcript-mark')).not.toBeNull();
    expect(rows[0]!.textContent).toContain('Maria:');
    expect(rows[2]!.classList.contains('sound')).toBe(true);
    root().querySelector<HTMLButtonElement>('.transcript-saved')!.click();
    expect(rows.filter((r) => !r.hidden)).toEqual([rows[1]]);
    press('b');
    await vi.waitFor(() => expect(message().textContent).toMatch(/removed/));
    expect(line().classList.contains('bookmarked')).toBe(false);
  });

  it('holds lines back in listen-first, shows them at their end, and at once on the show key', () => {
    watch({ listenFirst: true });
    at(1.5);
    const held = root().querySelector<HTMLElement>('.held')!;
    expect(line().hidden).toBe(true);
    expect(held.hidden).toBe(false);
    at(3.5);
    expect(line().textContent).toBe('ich sehe dich');
    expect(held.hidden).toBe(true);
    at(4.5);
    expect(line().textContent).toBe('ich sehe dich'); // the line before stays while "wir gehen…" is said
    expect(held.hidden).toBe(false);
    press('q');
    expect(line().textContent).toBe('wir gehen nach Hause');
    expect(line().classList.contains('masked')).toBe(false);
  });

  it("shows the line again with Didn't catch that in listen-first", () => {
    watch({ listenFirst: true });
    at(3.5);
    press('h');
    expect(state.time).toBeCloseTo(1.001);
    expect(line().textContent).toBe('ich sehe dich');
    expect(root().querySelector<HTMLElement>('.held')!.hidden).toBe(true);
  });

  it('waits the hover delay before a word opens, and opens words only on click in click-only mode', async () => {
    watch({ hoverDelayMs: 300 });
    at(1.5);
    const popup = () => root().querySelector<HTMLElement>('.popup')!;
    words()[1]!.dispatchEvent(new MouseEvent('mouseover', { bubbles: true }));
    await new Promise((r) => setTimeout(r, 150));
    expect(popup().classList.contains('open')).toBe(false);
    await vi.waitFor(() => expect(popup().classList.contains('open')).toBe(true));
    words()[1]!.dispatchEvent(new MouseEvent('mouseleave', { bubbles: true }));
    root().querySelector('.stack')!.dispatchEvent(new MouseEvent('mouseleave'));
    expect(popup().classList.contains('open')).toBe(false);

    watch({ clickOnly: true, hoverDelayMs: 0 });
    at(1.6);
    words()[2]!.dispatchEvent(new MouseEvent('mouseover', { bubbles: true }));
    await new Promise((r) => setTimeout(r, 50));
    expect(popup().classList.contains('open')).toBe(false);
    words()[2]!.click();
    expect(popup().classList.contains('open')).toBe(true);
  });

  it('keeps a word panel open when subtitles read from the picture come again with the same line (OCR, paused)', async () => {
    const popup = () => root().querySelector<HTMLElement>('.popup')!;
    words()[2]!.click();
    expect(state.paused).toBe(true);
    expect(popup().classList.contains('open')).toBe(true);
    const shownWord = words()[2];
    // The OCR track closes the line on screen and adds the next one it read: same line, new copy.
    overlay.setCues([cue(1000, 2600, 'ich sehe dich', { speaker: 'MARIA' }), ...cues.slice(1), cue(9500, 11000, 'noch eine Zeile')]);
    overlay.setTranslation([cue(1000, 2600, 'I see you')]);
    at(1.5);
    expect(popup().classList.contains('open')).toBe(true);
    expect(words()[2]).toBe(shownWord);
    expect(root().querySelector('.translation')!.textContent).toBe('I see you');
    // A different line read in its place does close it.
    overlay.setCues([cue(1000, 2600, 'ich sehe euch'), ...cues.slice(1)]);
    at(1.5);
    expect(popup().classList.contains('open')).toBe(false);
  });

  it('switches the line and word panel to the easy-to-read font', () => {
    watch({ line: { font: 'easyRead', outline: 0, translationScale: 1 } });
    const host = mount.querySelector<HTMLElement>('[data-mitaii="overlay"]')!;
    expect(host.dataset.easyRead).toBe('true');
    expect(host.style.getPropertyValue('--mitaii-font')).toContain(FONTS.easyRead); // W70: the bundled font before it
    watch({});
    expect(host.dataset.easyRead).toBe('false');
  });

  it('looks up words picked with Shift-drag as one phrase and saves them as one expression', async () => {
    at(4.5);
    const [, , nach, hause] = words();
    const pointer = (type: string, target: Element, x: number, shiftKey = true) => target.dispatchEvent(new MouseEvent(type, { bubbles: true, cancelable: true, composed: true, button: 0, buttons: 1, clientX: x, clientY: 10, shiftKey }));
    pointer('pointerdown', nach!, 10);
    pointer('pointermove', hause!, 60);
    expect(message().textContent).toBe('Let go to look up “nach Hause”');
    pointer('pointerup', hause!, 60);
    await vi.waitFor(() => expect(called.some((m) => m.type === 'overlay:phrase' && m.text === 'nach Hause')).toBe(true));
    await vi.waitFor(() => expect(root().querySelector('.popup')!.textContent).toContain('nach Hause'));
    expect(state.paused).toBe(true);
    expect(hause!.classList.contains('linked')).toBe(true);
    press('e');
    await vi.waitFor(() => expect(sent.some((r) => r.type === 'mine')).toBe(true));
    const card = (sent.find((r) => r.type === 'mine') as unknown as { card: { kind: string; itemKey: string; headword: string; scene: { marks: [number, number][] } } }).card;
    expect(card).toMatchObject({ kind: 'word', itemKey: 'nach hause|phrase', headword: 'nach Hause' });
    expect(card.scene.marks).toEqual([
      [10, 14],
      [15, 20],
    ]);
  });
});
