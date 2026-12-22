// @vitest-environment jsdom
/**
 * How the subtitle line draws and mines words (wave 2, W9): expressions (MINE-12), compound parts (LANG-22),
 * faded lines (KNOW-05), auto-ignored words (KNOW-18), zhuyin (LANG-52), the meaning key (MINE-23), the
 * drag that re-splits Chinese (LANG-50), and the lookahead that makes the card key quick (MINE-02).
 */
import type { Cue, Entry, Token } from '@mitaii/engine/view';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { FramePicker, type FrameSource } from '../lib/capture/frames.ts';
import { perf } from '../lib/perf.ts';
import { addUserWord, loadUserWords, removeUserWord, type WordStore } from '../lib/overlay/user-words.ts';
import { alignParts, canResplit, countUnknown, DRAG_START_PX, fades, insideExpression, mineTarget, readingText, ResplitGesture } from '../lib/overlay/words.ts';
import { SHORTCUT_INFO } from '../lib/shortcuts.ts';

// ------------------------------------------------------------------ fixtures

const word = (text: string, start: number, extra: Partial<Token> = {}): Token => ({ text, start, end: start + text.length, isWord: true, lemma: text.toLowerCase(), itemKey: `${text.toLowerCase()}|x`, entryIds: [start + 1], gloss: `gloss of ${text}`, ...extra });
const gap = (text: string, start: number): Token => ({ text, start, end: start + text.length, isWord: false });

/** "Das ist auf jeden Fall gut": "auf jeden Fall" is an expression. */
function expressionLine(): Token[] {
  const expression = { start: 8, end: 22, text: 'auf jeden Fall', lemma: 'auf jeden Fall', entryIds: [900], gloss: 'definitely', itemKey: 'auf jeden fall|expr' };
  return [word('Das', 0), gap(' ', 3), word('ist', 4), gap(' ', 7), word('auf', 8, { expression }), gap(' ', 11), word('jeden', 12, { expression }), gap(' ', 17), word('Fall', 18, { expression }), gap(' ', 22), word('gut', 23)];
}

/** "Krankenversicherungskarte" split into three parts, each its own item. */
function compound(): Token {
  return word('Krankenversicherungskarte', 0, {
    itemKey: 'krankenversicherungskarte|noun',
    parts: [
      { text: 'Kranke', lemma: 'Kranke', itemKey: 'kranke|noun', entryIds: [11] },
      { text: 'Versicherung', lemma: 'Versicherung', itemKey: 'versicherung|noun', entryIds: [12] },
      { text: 'Karte', lemma: 'Karte', itemKey: 'karte|noun', entryIds: [13] },
    ],
  });
}

/** "fängt … an": a separated verb whose prefix points at it. */
function separatedLine(): Token[] {
  const expression = { start: 0, end: 9, text: 'Er fängt', lemma: 'x', entryIds: [1], gloss: 'x', itemKey: 'x|expr' };
  return [word('Er', 0), gap(' ', 2), word('fängt', 3, { lemma: 'anfangen', itemKey: 'anfangen|verb', expression }), gap(' ', 8), word('an', 9, { partOf: 2, itemKey: 'anfangen|verb' })];
}

// ------------------------------------------------------------------ pure rules

describe('which thing a card saves (MINE-12)', () => {
  it('saves the expression a word is part of, or the word alone', () => {
    const tokens = expressionLine();
    const expr = mineTarget(tokens, 6, false)!;
    expect(expr).toMatchObject({ kind: 'expression', headword: 'auf jeden Fall', itemKey: 'auf jeden fall|expr', entryIds: [900], gloss: 'definitely' });
    expect(expr.marks).toEqual([
      [8, 11],
      [12, 17],
      [18, 22],
    ]);
    const single = mineTarget(tokens, 6, true)!;
    expect(single).toMatchObject({ kind: 'word', headword: 'jeden', itemKey: 'jeden|x', marks: [[12, 17]] });
    expect(mineTarget(tokens, 0, false)!.kind).toBe('word');
  });

  it('keeps a separated verb as its verb', () => {
    const tokens = separatedLine();
    const fromPrefix = mineTarget(tokens, 4, false)!;
    expect(fromPrefix).toMatchObject({ kind: 'word', headword: 'anfangen', head: 2 });
    expect(fromPrefix.marks).toEqual([
      [3, 8],
      [9, 11],
    ]);
    expect(mineTarget(tokens, 2, false)!.kind).toBe('word');
  });

  it('underlines the spaces inside an expression only', () => {
    const tokens = expressionLine();
    expect(tokens.map((_, i) => insideExpression(tokens, i)).flatMap((inside, i) => (inside ? [i] : []))).toEqual([5, 7]);
  });
});

describe('compound parts (LANG-22)', () => {
  it('lines dictionary forms up with the letters, linking letters included', () => {
    expect(alignParts('Krankenversicherungskarte', compound().parts)!.map((p) => p.text)).toEqual(['Kranken', 'versicherungs', 'karte']);
    expect(alignParts('Haustür', [{ text: 'Haus', itemKey: 'a' }, { text: 'Tür', itemKey: 'b' }])!.map((p) => p.text)).toEqual(['Haus', 'tür']);
  });

  it('gives up rather than mislabel', () => {
    expect(alignParts('Haustür', [{ text: 'Maus', itemKey: 'a' }, { text: 'Tür', itemKey: 'b' }])).toBeUndefined();
    // Conjugation chains have no items of their own.
    expect(alignParts('食べさせられた', [{ text: '食べ', label: 'eat' }, { text: 'させ', label: 'causative' }])).toBeUndefined();
  });
});

describe('fading lines (KNOW-05)', () => {
  const tokens = [word('a', 0), word('b', 2), word('c', 4), word('d', 6), word('e', 8, { partOf: 0 })];
  it('counts the way comprehension does and fades past a quarter unknown', () => {
    const known = new Set(['a|x', 'b|x', 'c|x']);
    const count = countUnknown(tokens, (t) => (known.has(t.itemKey!) ? 'known' : 'new'), () => false);
    expect(count).toEqual({ unknown: 1, total: 4 });
    expect(fades(count)).toBe(false); // exactly 25 %
    expect(fades(countUnknown(tokens, (t) => (t.itemKey === 'a|x' ? 'known' : 'new'), () => false))).toBe(true);
  });
  it('leaves out ignored words and auto-ignored ones', () => {
    const count = countUnknown(tokens, (t) => (t.itemKey === 'a|x' ? 'known' : t.itemKey === 'b|x' ? 'ignored' : 'new'), (i) => i === 2);
    expect(count).toEqual({ unknown: 1, total: 2 });
  });
});

describe('readings (LANG-52)', () => {
  it('writes Chinese readings as pinyin or zhuyin, others as they are', () => {
    expect(readingText('zhōng guó', 'zh', 'zhuyin')).toBe('ㄓㄨㄥ ㄍㄨㄛˊ');
    expect(readingText('zhong1 guo2', 'zh-TW', 'pinyin')).toBe('zhōng guó');
    expect(readingText('たべる', 'ja', 'zhuyin')).toBe('たべる');
  });
});

describe('drag to re-split (LANG-50)', () => {
  it('becomes a drag only after a few pixels, and spans first to last character', () => {
    const g = new ResplitGesture();
    g.down(100, 10, [3, 4]);
    expect(g.move(100 + DRAG_START_PX - 2, 10, [3, 4])).toBe(false);
    expect(g.up()).toBeUndefined(); // a click, not a drag
    g.down(100, 10, [3, 4]);
    expect(g.move(130, 10, [5, 6])).toBe(true);
    expect(g.move(80, 10, [1, 2])).toBe(true); // back past the start
    expect(g.span).toEqual([1, 4]);
    expect(g.up()).toEqual([1, 4]);
    expect(g.dragging).toBe(false);
  });
  it('ignores a drag inside one character, or one that started off the text', () => {
    const g = new ResplitGesture();
    g.down(100, 10, [3, 4]);
    g.move(120, 10, [3, 4]);
    expect(g.up()).toBeUndefined();
    g.down(100, 10, undefined);
    expect(g.move(140, 10, [5, 6])).toBe(false);
  });
  it('is offered for languages written without spaces', () => {
    expect(canResplit('zh')).toBe(true);
    expect(canResplit('zh-Hant')).toBe(true);
    expect(canResplit('ja')).toBe(true);
    expect(canResplit('de')).toBe(false);
  });
  it('stores the learner’s words per language, newest last', async () => {
    const data = new Map<string, unknown>();
    const store: WordStore = { get: async (k) => (data.has(k) ? { [k]: data.get(k) } : {}), set: async (items) => void Object.entries(items).forEach(([k, v]) => data.set(k, v)) };
    await addUserWord('zh', '马马', store);
    await addUserWord('zh', '虎虎', store);
    expect(await addUserWord('zh', '马马', store)).toEqual(['虎虎', '马马']);
    expect(await loadUserWords('ja', store)).toEqual([]);
    expect(await removeUserWord('zh', '虎虎', store)).toEqual(['马马']);
    expect(data.get('userWords:zh')).toEqual(['马马']);
  });
});

describe('the meaning key (MINE-23)', () => {
  it('has a free default key of its own, shown in the cheat sheet', () => {
    expect(SHORTCUT_INFO.nextSense).toMatchObject({ key: 'N', group: 'Cards', scope: 'word' });
  });
});

// ------------------------------------------------------------------ the overlay

const sent: { type: string; [k: string]: unknown }[] = [];
const modules: { type: string; [k: string]: unknown }[] = [];
/** Tokens the stand-in analyser gives each line, by its text. */
const analysis = new Map<string, Token[]>();
const classes = new Map<string, (string | null)[]>();
const initialStates: Record<string, string> = {};
const entries = new Map<number, Entry>();

vi.mock('../lib/protocol.ts', () => ({
  send: vi.fn(async (request: { type: string; lines?: string[]; ids?: number[]; card?: { kind: string; headword: string; itemKey?: string } }) => {
    sent.push(request);
    if (request.type === 'analyze') return { lines: request.lines!.map((l) => analysis.get(l) ?? []), states: initialStates, classes: request.lines!.map((l) => classes.get(l) ?? []) };
    if (request.type === 'entries') return request.ids!.flatMap((id) => (entries.has(id) ? [entries.get(id)!] : []));
    if (request.type === 'mine') return { outcome: 'created', card: { id: 'c1', itemKey: request.card!.itemKey, scenes: [{}] }, undo: { cardId: 'c1', sceneId: 's1' } };
    if (request.type === 'event') return { state: 'lookedUp' };
    return null;
  }),
}));
vi.mock('../lib/modules/types.ts', () => ({
  callModule: vi.fn(async (message: { type: string; line?: string; start?: number; end?: number; keys?: string[] }) => {
    modules.push(message);
    if (message.type === 'ai:status') return { enabled: false };
    if (message.type === 'overlay:phrase') { const text = (message as unknown as { text: string }).text; return { token: word(text, 0, { lemma: text }), state: 'new' }; } // W70
    if (message.type === 'comfort:ear') return Object.fromEntries((message.keys ?? []).map((k) => [k, k === 'kalt|x' ? 0.4 : 0.9])); // W70 (SUB-09)
    if (message.type === 'overlay:states') return Object.fromEntries((message.keys ?? []).filter((k) => k in partStates).map((k) => [k, partStates[k]]));
    if (message.type === 'overlay:resplit') {
      const text = message.line!.slice(message.start, message.end);
      const tokens: Token[] = [];
      let at = 0;
      for (const piece of [message.line!.slice(0, message.start), text, message.line!.slice(message.end)]) {
        if (piece) tokens.push(word(piece, at, { itemKey: `${piece}|zh` }));
        at += piece.length;
      }
      return { word: text, tokens, classes: tokens.map(() => null), states: {} };
    }
    return null;
  }),
}));
const prepared: { startMs: number; endMs: number }[] = [];
vi.mock('../lib/capture.ts', () => ({
  LineCapture: class {
    lineShown() {}
    prepareLine(range: { startMs: number; endMs: number }) {
      prepared.push(range);
    }
    async captureLine() {
      return { frame: 'data:image/jpeg;base64,AAAA', frameSource: 'video', notes: [], audio: Promise.resolve({}) };
    }
    async saveAudio() {
      return undefined;
    }
    async markPoster() {
      return null;
    }
    dispose() {}
  },
}));
let partStates: Record<string, string> = {};

const press = (key: string, init: KeyboardEventInit = {}) => window.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, ...init }));

describe('the overlay draws and mines words', () => {
  let video: HTMLVideoElement;
  let mount: HTMLElement;
  let overlay: import('../lib/overlay.ts').SubtitleOverlay;
  let state: { time: number; paused: boolean };

  async function open(lang: string, cues: Cue[]): Promise<void> {
    const { SubtitleOverlay } = await import('../lib/overlay.ts');
    overlay = new SubtitleOverlay({ video, mount, lang, source: () => ({ site: 'web', id: 'v', title: 'Test', url: 'https://example.com/' }) });
    overlay.setCues(cues);
    await vi.waitFor(() => expect(sent.some((r) => r.type === 'analyze')).toBe(true));
    await new Promise((r) => setTimeout(r, 0));
    video.dispatchEvent(new Event('timeupdate'));
  }

  beforeEach(() => {
    sent.length = 0;
    modules.length = 0;
    prepared.length = 0;
    analysis.clear();
    classes.clear();
    entries.clear();
    partStates = {};
    for (const k of Object.keys(initialStates)) delete initialStates[k];
    state = { time: 1.5, paused: false };
    video = document.createElement('video');
    Object.defineProperties(video, {
      currentTime: { get: () => state.time, set: (v: number) => (state.time = v) },
      paused: { get: () => state.paused },
      duration: { get: () => 80 },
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
  });

  afterEach(() => {
    overlay?.destroy();
    document.body.replaceChildren();
  });

  const root = () => mount.querySelector('[data-mitaii="overlay"]')!.shadowRoot!;
  const line = () => root().querySelector<HTMLElement>('.line')!;
  const words = () => [...root().querySelectorAll<HTMLElement>('.line .word')];
  const wordEl = (text: string) => words().find((w) => w.textContent === text)!;
  const mined = () => sent.filter((r) => r.type === 'mine').map((r) => r.card as Record<string, unknown>);

  it('underlines expressions, and saves the expression or (Shift) the word alone', async () => {
    const text = 'Das ist auf jeden Fall gut';
    analysis.set(text, expressionLine());
    await open('de', [{ startMs: 1000, endMs: 3000, text }]);
    expect(words().filter((w) => w.classList.contains('expr')).map((w) => w.textContent)).toEqual(['auf', 'jeden', 'Fall']);
    expect(root().querySelectorAll('.gap.expr').length).toBe(2);

    wordEl('jeden').click();
    expect(root().querySelector('.popup')!.textContent).toContain('E save “auf jeden Fall”');
    expect(root().querySelector('.popup')!.textContent).toContain('Shift + E save the word alone');
    // The other words of the expression light up with it.
    expect(wordEl('auf').classList.contains('linked')).toBe(true);

    press('e');
    await vi.waitFor(() => expect(mined().length).toBe(1));
    expect(mined()[0]).toMatchObject({ kind: 'word', headword: 'auf jeden Fall', itemKey: 'auf jeden fall|expr', entryId: 900, gloss: 'definitely' });
    expect((mined()[0]!.scene as { marks: number[][] }).marks).toEqual([
      [8, 11],
      [12, 17],
      [18, 22],
    ]);
    expect(mined()[0]!.frame).toBe('data:image/jpeg;base64,AAAA');

    await new Promise((r) => setTimeout(r, 0));
    press('E', { shiftKey: true });
    await vi.waitFor(() => expect(mined().length).toBe(2));
    expect(mined()[1]).toMatchObject({ headword: 'jeden', itemKey: 'jeden|x', entryId: 13 });
    expect((mined()[1]!.scene as { marks: number[][] }).marks).toEqual([[12, 17]]);
  });

  // ---- W70 (UX-06, SUB-80)
  const finger = async (target: Element, ms: number): Promise<void> => {
    for (const type of ['pointerdown', 'pointerup']) {
      const event = new MouseEvent(type, { bubbles: true, cancelable: true, composed: true, clientX: 15, clientY: 10 });
      for (const [k, v] of Object.entries({ pointerType: 'touch', pointerId: 1, isPrimary: true })) Object.defineProperty(event, k, { value: v });
      target.dispatchEvent(event);
      if (type === 'pointerdown') await new Promise((r) => setTimeout(r, ms));
    }
    for (const type of ['mouseover', 'mousedown', 'mouseup', 'click']) target.dispatchEvent(new MouseEvent(type, { bubbles: true, composed: true }));
  };
  const popup = () => root().querySelector<HTMLElement>('.popup')!;
  // The tests after these use the mouse at once: a real one going down ends a finger's echo.
  afterEach(() => { window.dispatchEvent(Object.assign(new MouseEvent('pointerdown'), { pointerType: 'mouse' })); });

  it('a tap is a glance and a second one puts it away; a long press is the panel, with buttons for the keys', async () => {
    const text = 'Das ist auf jeden Fall gut';
    analysis.set(text, expressionLine());
    await open('de', [{ startMs: 1000, endMs: 3000, text }]);
    await finger(wordEl('gut'), 20);
    expect(popup().classList.contains('open')).toBe(true);
    expect(popup().classList.contains('pinned')).toBe(false);
    await finger(wordEl('gut'), 20);
    expect(popup().classList.contains('open')).toBe(false);
    await finger(wordEl('jeden'), 500);
    expect(popup().classList.contains('pinned')).toBe(true);
    expect(state.paused).toBe(true);
    const actions = [...popup().querySelectorAll<HTMLElement>('.panel-action')];
    expect(actions.map((b) => b.textContent)).toEqual(['Save “auf jeden Fall”', 'Known', 'Ignore', 'Close']);
    actions[3]!.click();
    expect(popup().classList.contains('open')).toBe(false);
    expect(state.paused).toBe(false); // looking had paused it, so putting it away goes on
  });

  it('after a long press, a tap on another word looks up everything up to it (SUB-80)', async () => {
    const text = 'Das ist auf jeden Fall gut';
    analysis.set(text, expressionLine());
    await open('de', [{ startMs: 1000, endMs: 3000, text }]);
    await finger(wordEl('auf'), 500);
    await finger(wordEl('Fall'), 20);
    await vi.waitFor(() => expect(popup().querySelector('.headword')?.textContent).toContain('auf jeden Fall'));
  });

  it('hides a line whose words are all known and caught by ear, and shows it on the key (SUB-09)', async () => {
    const lines = ['Das ist gut', 'Das ist warm', 'Das ist kalt', 'Das ist neu'];
    for (const l of lines) {
      const last = l.slice(8);
      analysis.set(l, [word('Das', 0), gap(' ', 3), word('ist', 4), gap(' ', 7), word(last, 8)]);
      if (last !== 'neu') for (const k of ['das|x', 'ist|x', `${last}|x`]) initialStates[k] = 'known';
    }
    const cues = lines.map((text, i) => ({ startMs: 1000 + i * 3000, endMs: 3500 + i * 3000, text }));
    const at = async (i: number) => { state.time = 1.5 + i * 3; video.dispatchEvent(new Event('timeupdate')); await new Promise((r) => setTimeout(r, 0)); };
    await open('de', cues);
    await at(1);
    expect(line().classList.contains('masked')).toBe(false); // off by default
    const tools = (overlay as unknown as { tools: { settings: Record<string, unknown> } }).tools;
    tools.settings = { ...tools.settings, hideKnown: true };
    await at(0); // the figures of this line and the next ones are asked for
    await at(1);
    expect(line().textContent).toContain('warm');
    expect(line().classList.contains('masked')).toBe(true);
    press('q');
    expect(line().classList.contains('masked')).toBe(false);
    await at(2);
    expect(line().classList.contains('masked')).toBe(false); // read well, not caught by ear
    await at(3);
    expect(line().classList.contains('masked')).toBe(false); // an unknown word
    await at(0);
    expect(line().classList.contains('masked')).toBe(true); // the key showed one line, not all of them
  });

  it('puts the word first, then its meaning here, and the rest behind "More", which is remembered (W70)', async () => {
    const text = 'Das ist auf jeden Fall gut';
    analysis.set(text, expressionLine());
    entries.set(24, { id: 24, headword: 'gut', pos: ['adj'], forms: [], freq: 120, senses: [{ glosses: ['good'], tags: [] }, { glosses: ['well'], tags: [] }] } as unknown as Entry);
    await open('de', [{ startMs: 1000, endMs: 3000, text }]);
    wordEl('gut').click();
    await vi.waitFor(() => expect(popup().querySelector('.panel-more-toggle')).not.toBeNull());
    const before = (a: string, b: string) => Boolean(popup().querySelector(a)!.compareDocumentPosition(popup().querySelector(b)!) & Node.DOCUMENT_POSITION_FOLLOWING);
    expect(before('.head', '.gloss')).toBe(true);
    expect(before('.gloss', '.panel-tools')).toBe(true);
    const more = () => popup().querySelector<HTMLElement>('.panel-more-toggle')!;
    expect(more().getAttribute('aria-expanded')).toBe('false');
    expect(popup().querySelector<HTMLElement>('.panel-more')!.hidden).toBe(true);
    expect(popup().querySelector('.panel-more .rank')).not.toBeNull();
    more().click();
    expect(more().getAttribute('aria-expanded')).toBe('true');
    expect(popup().querySelector<HTMLElement>('.panel-more')!.hidden).toBe(false);
    press('Escape');
    wordEl('gut').click();
    await vi.waitFor(() => expect(more().getAttribute('aria-expanded')).toBe('true'));
  });

  it('colours compound parts by their own state and marks a compound of known parts as likely understood', async () => {
    analysis.set('Krankenversicherungskarte', [compound()]);
    partStates = { 'kranke|noun': 'known', 'versicherung|noun': 'learning' };
    await open('de', [{ startMs: 1000, endMs: 3000, text: 'Krankenversicherungskarte' }]);
    await vi.waitFor(() => expect(root().querySelector('.cpart.learning')).not.toBeNull());
    const el = words()[0]!;
    expect(el.classList.contains('compound')).toBe(true);
    expect([...el.querySelectorAll('.cpart')].map((p) => `${p.textContent}:${p.className}`)).toEqual(['Kranken:cpart known', 'versicherungs:cpart learning', 'karte:cpart new']);
    expect(el.classList.contains('likely')).toBe(false);
    expect(modules.find((m) => m.type === 'overlay:states')!.keys).toEqual(['kranke|noun', 'versicherung|noun', 'karte|noun']);
  });

  it('reads a compound of known parts as likely understood', async () => {
    analysis.set('Krankenversicherungskarte', [compound()]);
    partStates = { 'kranke|noun': 'known', 'versicherung|noun': 'known', 'karte|noun': 'ignored' };
    await open('de', [{ startMs: 1000, endMs: 3000, text: 'Krankenversicherungskarte' }]);
    await vi.waitFor(() => expect(words()[0]!.classList.contains('likely')).toBe(true));
  });

  it('fades a line that is mostly unknown, and not one that is mostly known', async () => {
    const a = 'eins zwei drei vier';
    const b = 'fünf sechs sieben acht';
    analysis.set(a, [word('eins', 0), word('zwei', 5), word('drei', 10), word('vier', 15)]);
    analysis.set(b, [word('fünf', 0), word('sechs', 5), word('sieben', 11), word('acht', 18)]);
    Object.assign(initialStates, { 'eins|x': 'known', 'zwei|x': 'known', 'drei|x': 'known', 'fünf|x': 'known' });
    await open('de', [
      { startMs: 1000, endMs: 3000, text: a },
      { startMs: 4000, endMs: 6000, text: b },
    ]);
    expect(line().classList.contains('faded')).toBe(false);
    state.time = 4.5;
    video.dispatchEvent(new Event('timeupdate'));
    expect(line().classList.contains('faded')).toBe(true);
    // Still looked up on hover.
    expect(words().every((w) => w.classList.contains('word'))).toBe(true);
  });

  it('draws names, numbers and the like as plain text unless the learner marked them', async () => {
    const text = 'Kowalski hat 3 Katzen';
    analysis.set(text, [word('Kowalski', 0), word('hat', 9), word('3', 13), word('Katzen', 15)]);
    classes.set(text, ['name', null, 'number', null]);
    Object.assign(initialStates, { '3|x': 'known' });
    await open('de', [{ startMs: 1000, endMs: 3000, text }]);
    expect(wordEl('Kowalski').className).toBe('word auto');
    expect(wordEl('Katzen').className).toBe('word new');
    // Marked by the learner: its own state.
    expect(wordEl('3').className).toBe('word known');
  });

  it('shows zhuyin over unknown Chinese words when asked', async () => {
    analysis.set('中国', [word('中国', 0, { reading: 'zhōng guó' })]);
    await open('zh', [{ startMs: 1000, endMs: 3000, text: '中国' }]);
    overlay.setWatching({ ...(await import('../lib/watching.ts')).DEFAULT_WATCHING, mode: 'study' });
    video.dispatchEvent(new Event('timeupdate'));
    expect(root().querySelector('rt')?.textContent).toBe('zhōng guó');
    overlay.setWordSettings({ chineseReading: 'zhuyin' });
    video.dispatchEvent(new Event('timeupdate'));
    expect(root().querySelector('rt')?.textContent).toBe('ㄓㄨㄥ ㄍㄨㄛˊ');
  });

  it('cycles the card’s meaning with its key while the entry is open, and saves it', async () => {
    const text = 'Das ist gut';
    analysis.set(text, [word('Das', 0), gap(' ', 3), word('ist', 4), gap(' ', 7), word('gut', 8, { entryIds: [77], gloss: 'good' })]);
    entries.set(77, { id: 77, headword: 'gut', pos: ['adj'], keys: [], senses: [{ glosses: ['good'] }, { glosses: ['well'] }, { glosses: ['kind'] }] });
    await open('de', [{ startMs: 1000, endMs: 3000, text }]);
    // Only while the full entry is open.
    press(']');
    press('n');
    await new Promise((r) => setTimeout(r, 0));
    expect(root().querySelector('.message')!.textContent).not.toContain('Card meaning');
    press('Escape');
    wordEl('gut').click();
    expect(root().querySelector('.popup')!.textContent).toContain('N pick meaning');
    press('n');
    await vi.waitFor(() => expect(root().querySelector('.popup')!.textContent).toContain('N meaning 2 of 3'));
    expect(root().querySelector('.message')!.textContent).toContain('Card meaning 2 of 3: well');
    press('n');
    await vi.waitFor(() => expect(root().querySelector('.popup')!.textContent).toContain('N meaning 3 of 3'));
    press('e');
    await vi.waitFor(() => expect(mined().length).toBe(1));
    expect(mined()[0]).toMatchObject({ headword: 'gut', entryId: 77, sense: 2 });
    // Closing the entry forgets the choice.
    press('Escape');
    wordEl('gut').click();
    expect(root().querySelector('.popup')!.textContent).toContain('N pick meaning');
  });

  it('re-splits Chinese by dragging across characters, without pinning a word, and undoes it', async () => {
    const text = '他马马虎虎';
    analysis.set(text, [word('他', 0, { itemKey: '他|zh' }), word('马马虎虎', 1, { itemKey: '马马虎虎|zh' })]);
    await open('zh', [{ startMs: 1000, endMs: 3000, text }]);
    expect(line().classList.contains('resplittable')).toBe(true);
    const pointer = (type: string, target: Element, x: number) => target.dispatchEvent(new MouseEvent(type, { bubbles: true, cancelable: true, composed: true, button: 0, buttons: 1, clientX: x, clientY: 10 }));
    const [first, second] = words();
    pointer('pointerdown', first!, 10);
    pointer('pointermove', first!, 12); // under the threshold: still a click
    pointer('pointermove', second!, 40);
    expect(root().querySelector('.message')!.textContent).toBe('Let go to make “他马马虎虎” one word');
    expect(root().querySelectorAll('.resplit-sel').length).toBe(2);
    pointer('pointerup', second!, 40);
    second!.click();
    expect(root().querySelector('.popup.pinned')).toBeNull();
    await vi.waitFor(() => expect(modules.some((m) => m.type === 'overlay:resplit')).toBe(true));
    expect(modules.find((m) => m.type === 'overlay:resplit')).toMatchObject({ lang: 'zh', line: text, start: 0, end: 5 });
    await vi.waitFor(() => expect(words().map((w) => w.textContent)).toEqual(['他马马虎虎']));
    expect(root().querySelector('.toast')!.textContent).toContain('“他马马虎虎” is one word now');

    // Z takes it back: the line is analysed again with the analyser's own split.
    sent.length = 0;
    press('z');
    await vi.waitFor(() => expect(modules.some((m) => m.type === 'overlay:forgetWord' && m.word === '他马马虎虎')).toBe(true));
    await vi.waitFor(() => expect(words().map((w) => w.textContent)).toEqual(['他', '马马虎虎']));
    expect(sent.some((r) => r.type === 'analyze')).toBe(true);
  });

  it('a click without moving still pins the word in Chinese', async () => {
    analysis.set('他好', [word('他', 0), word('好', 1)]);
    await open('zh', [{ startMs: 1000, endMs: 3000, text: '他好' }]);
    const el = words()[1]!;
    el.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true, button: 0, clientX: 10, clientY: 10 }));
    el.dispatchEvent(new MouseEvent('pointerup', { bubbles: true, button: 0, clientX: 11, clientY: 10 }));
    el.click();
    expect(root().querySelector('.popup.pinned')).not.toBeNull();
    // A pointer that went down and came up elsewhere: moving over the line afterwards is a hover, not a drag.
    words()[0]!.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true, button: 0, buttons: 1, clientX: 10, clientY: 10 }));
    el.dispatchEvent(new MouseEvent('pointermove', { bubbles: true, buttons: 0, clientX: 60, clientY: 10 }));
    el.dispatchEvent(new MouseEvent('pointerup', { bubbles: true, button: 0, clientX: 60, clientY: 10 }));
    expect(modules.some((m) => m.type === 'overlay:resplit')).toBe(false);
  });

  it('prepares the line’s picture as it nears its end and on pause (MINE-02)', async () => {
    analysis.set('a b', [word('a', 0), word('b', 2)]);
    await open('de', [{ startMs: 1000, endMs: 3000, text: 'a b' }]);
    state.time = 2.5; // 75 % through
    await new Promise((r) => requestAnimationFrame(() => r(null)));
    await vi.waitFor(() => expect(prepared).toContainEqual({ startMs: 1000, endMs: 3000 }));
    prepared.length = 0;
    video.pause();
    expect(prepared).toEqual([{ startMs: 1000, endMs: 3000 }]);
  });

  it('saves a card well under the 100 ms budget on the page side, entries fetched ahead (MINE-02)', async () => {
    const lines: Cue[] = [];
    for (let i = 0; i < 40; i++) {
      const text = `Zeile ${i} mit Wort${i}`;
      analysis.set(text, [word('Zeile', 0), gap(' ', 5), word(String(i), 6), gap(' ', 6 + String(i).length), word('mit', 7 + String(i).length), word(`Wort${i}`, 11 + String(i).length, { entryIds: [1000 + i] })]);
      entries.set(1000 + i, { id: 1000 + i, headword: `Wort${i}`, pos: ['noun'], keys: [], senses: [{ glosses: ['a'] }, { glosses: ['b'] }] });
      lines.push({ startMs: 1000 + i * 4000, endMs: 3000 + i * 4000, text });
    }
    await open('de', lines);
    // The next three minutes of lines had their entries fetched when the first line showed.
    await vi.waitFor(() => expect(sent.some((r) => r.type === 'entries' && (r.ids as number[]).includes(1000 + 39))).toBe(true));
    const before = perf.summary().mine.count;
    for (let n = 0; n < 10; n++) {
      wordEl('Wort0').click();
      press('e');
      await vi.waitFor(() => expect(mined().length).toBe(n + 1));
      await new Promise((r) => setTimeout(r, 0));
      press('Escape');
    }
    const timing = perf.summary().mine;
    expect(timing.count - before).toBeGreaterThanOrEqual(10);
    console.info(`[MINE-02] key to saved card, page side with an instant background: median ${timing.median} ms, p95 ${timing.p95} ms, max ${timing.max} ms over ${timing.count} cards`);
    expect(timing.p95).toBeLessThan(100);
  });
});

// ------------------------------------------------------------------ the picture, prepared ahead

describe('the picture is chosen and encoded ahead (MINE-02, MINE-05)', () => {
  /** A fake video and frame source whose encoding costs `encodeMs`, like a 640 px JPEG on a slow machine. */
  function setup(encodeMs: number) {
    const v = { time: 0, paused: false };
    const video = { get currentTime() { return v.time / 1000; }, get paused() { return v.paused; } } as unknown as HTMLVideoElement;
    let encodes = 0;
    const source: FrameSource<{ atMs: number }> = {
      thumbnail: () => new Uint8Array(32 * 18).fill(100),
      snapshot: () => ({ atMs: v.time }),
      isBlack: () => false,
      encode: (s) => {
        encodes += 1;
        const until = performance.now() + encodeMs;
        while (performance.now() < until) {
          // the cost of toDataURL
        }
        return `frame@${s.atMs}`;
      },
    };
    const picker = new FramePicker(video, source);
    const play = (from: number, to: number) => {
      for (let t = from; t <= to; t += 40) {
        v.time = t;
        picker.tick(t);
      }
    };
    return { picker, play, v, encodes: () => encodes };
  }

  it('hands over the prepared mid-line frame without encoding at the key press', () => {
    const { picker, play, encodes } = setup(25);
    const range = { startMs: 10_000, endMs: 14_000 };
    picker.lineShown(range);
    play(9_900, 14_500);
    picker.prepare(range);
    expect(encodes()).toBe(1);
    const started = performance.now();
    const picked = picker.pick(range);
    const ms = performance.now() - started;
    expect(encodes()).toBe(1);
    expect(Math.abs(picked.atMs! - 12_000)).toBeLessThan(150);
    expect(ms).toBeLessThan(5);
    console.info(`[MINE-02] picture at the key press: ${ms.toFixed(2)} ms prepared, vs ${25} ms+ encoding unprepared`);
  });

  it('chooses again when the learner paused inside the line, where the frame showing counts', () => {
    const { picker, play, v, encodes } = setup(0);
    const range = { startMs: 10_000, endMs: 14_000 };
    picker.lineShown(range);
    play(9_900, 11_500);
    picker.prepare(range);
    expect(encodes()).toBe(1);
    v.paused = true;
    v.time = 12_100;
    expect(picker.pick(range).atMs).toBe(12_100);
    expect(encodes()).toBe(2);
    // Prepared while paused there: the same frame, without encoding again.
    picker.prepare(range);
    picker.pick(range);
    expect(encodes()).toBe(3);
  });

  it('falls back to the frame showing now when the line was never watched', () => {
    const { picker, v } = setup(0);
    v.time = 3_200;
    expect(picker.pick({ startMs: 3000, endMs: 4000 }).frame).toBe('frame@3200');
  });
});
