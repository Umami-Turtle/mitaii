// @vitest-environment jsdom
/**
 * The reader's tools, wave 10 (W52): bookmarks, highlights and notes kept with a text and the reading
 * time (READ-07); the whole-text analysis on a small book: words counted per chapter, the known share,
 * the words that come up most, and those worth learning before a chapter (READ-08, READ-09); reading
 * aloud: word timing estimated from the sound's length, and the sentence and word lit with a device
 * voice that says where it is and with mitaii's own voice that does not (READ-11).
 */
import 'fake-indexeddb/auto';
import type { KnowledgeState, Token } from '@mitaii/engine/view';
import { describe, expect, it, vi } from 'vitest';

vi.mock('wxt/browser', () => ({ browser: { storage: { local: { get: async () => ({}), set: async () => {} }, onChanged: { addListener() {}, removeListener() {} } }, runtime: { getURL: (p: string) => `chrome-extension://test${p}`, sendMessage: async () => ({ ok: true, value: null }) } } }));

const marks = await import('../lib/reader/marks.ts');
const { analyseText, difficultyOf, emptyAnalysis, estimate, recurringUnknown, usable, worthLearningBefore, chapterTexts } = await import('../lib/reader/analysis.ts');
const { ReadAloud, wordAtTime, wordTimes, charsPerSecond } = await import('../lib/reader/read-aloud.ts');
const { emptyReadingState } = await import('../lib/reader/types.ts');
type ReaderMark = import('../lib/reader/types.ts').ReaderMark;
type Sentence = import('../lib/reader/view.ts').Sentence;

const highlight = (over: Partial<ReaderMark> = {}): ReaderMark => ({ id: 'h1', kind: 'highlight', chapter: 0, block: 2, start: 4, end: 9, colour: 'yellow', text: 'Hunde', created: 1, ...over });

describe('bookmarks, highlights and notes (READ-07)', () => {
  it('keeps marks in reading order with the text’s state', () => {
    let state = emptyReadingState('doc');
    state = marks.addMark(state, highlight({ id: 'b', chapter: 1, block: 0 }));
    state = marks.addMark(state, { id: 'a', kind: 'bookmark', chapter: 0, block: 5, start: 0, end: 0, text: 'Hier', created: 2 });
    state = marks.addMark(state, highlight({ id: 'c' }));
    expect(marks.marksOf(state).map((m) => m.id)).toEqual(['c', 'a', 'b']);
    expect(marks.bookmarkAt(state, 0, 5)?.id).toBe('a');
    expect(marks.bookmarkAt(state, 0, 4)).toBeUndefined();
  });

  it('gives the same words a new colour instead of a second highlight, keeping the note', () => {
    let state = marks.addMark(emptyReadingState('doc'), highlight({ note: 'Plural!' }));
    state = marks.addMark(state, highlight({ id: 'h2', colour: 'pink', created: 5 }));
    expect(state.marks).toHaveLength(1);
    expect(state.marks![0]).toMatchObject({ id: 'h1', colour: 'pink', note: 'Plural!' });
  });

  it('changes colour and note, removes an emptied note, and removes marks', () => {
    let state = marks.addMark(emptyReadingState('doc'), highlight());
    state = marks.updateMark(state, 'h1', { colour: 'green', note: 'wichtig' }, 10);
    expect(state.marks![0]).toMatchObject({ colour: 'green', note: 'wichtig', updated: 10 });
    state = marks.updateMark(state, 'h1', { note: '   ' }, 11);
    expect(state.marks![0]!.note).toBeUndefined();
    state = marks.updateMark(state, 'h1', { note: 'x'.repeat(5000) }, 12);
    expect(state.marks![0]!.note).toHaveLength(marks.MAX_NOTE);
    expect(marks.removeMark(state, 'h1').marks).toEqual([]);
  });

  it('keeps highlights over several paragraphs and refuses broken ones', () => {
    expect(marks.normalizeMark(highlight({ block: 2, start: 30, endBlock: 4, end: 3 }))).toMatchObject({ block: 2, endBlock: 4, end: 3 });
    expect(marks.normalizeMark(highlight({ start: 9, end: 4 }))).toBeUndefined();
    expect(marks.normalizeMark({ id: 'x', kind: 'note' })).toBeUndefined();
    expect(marks.normalizeMark(highlight({ colour: 'purple' as never }))?.colour).toBeUndefined();
  });

  it('shortens long quotes to one line', () => {
    expect(marks.quote('  Ein\n  Satz  ')).toBe('Ein Satz');
    expect([...marks.quote('あ'.repeat(300))]).toHaveLength(140);
  });

  it('counts reading time only while the page is used or read aloud, never more than a tick', () => {
    expect(marks.readingTimeToAdd(15_000, 3_000, true)).toBe(15_000);
    expect(marks.readingTimeToAdd(15_000, 3 * 60_000, true)).toBe(0);
    expect(marks.readingTimeToAdd(15_000, 3 * 60_000, true, true)).toBe(15_000);
    expect(marks.readingTimeToAdd(15_000, 1_000, false)).toBe(0);
    expect(marks.readingTimeToAdd(60 * 60_000, 1_000, true)).toBe(marks.IDLE_MS);
    const a = marks.addReadingTime({ ...emptyReadingState('a'), readChars: 100, readWords: 20 }, 60_000);
    const b = marks.addReadingTime({ ...emptyReadingState('b'), readChars: 50 }, 30_000);
    expect(marks.readingTotals([a, b])).toEqual({ ms: 90_000, chars: 150, words: 20 });
  });
});

// A small book: three chapters; words keyed by their lower-case text; "Anna" is a name.
const book = [
  '<h1>Eins</h1><p>Der Hund sieht den Ball. Der Hund läuft.</p><p>Anna ruft den Hund.</p>',
  '<p>Der Ball ist rot. Der Hund bellt laut, laut, laut.</p>',
  '<p>Die Katze schläft. Der Hund schläft. Die Katze träumt.</p>',
];
const tok = (text: string, start: number, over: Partial<Token> = {}): Token => ({ text, start, end: start + text.length, isWord: /\p{L}/u.test(text), ...over });
async function fakeAnalyze(_lang: string, lines: string[]) {
  const tokens = lines.map((line) => [...line.matchAll(/\p{L}+|[^\p{L}]+/gu)].map((m) => (/\p{L}/u.test(m[0]) ? tok(m[0], m.index!, { itemKey: m[0].toLowerCase(), lemma: m[0].toLowerCase(), entryIds: [1], gloss: `gloss ${m[0]}`, pos: m[0] === 'Anna' ? 'propn' : 'noun' }) : tok(m[0], m.index!))));
  return { lines: tokens, classes: tokens.map((line) => line.map((t) => (t.text === 'Anna' ? 'name' : null))) };
}

describe('the whole text (READ-08, READ-09)', () => {
  const chars = book.map((html) => chapterTexts(html).join('').length);
  async function analysed() {
    const saved: number[] = [];
    const progress: number[] = [];
    const result = await analyseText(emptyAnalysis('doc', 'de', 3), chars, {
      chapter: async (i) => book[i],
      analyze: fakeAnalyze,
      save: async (a) => void saved.push(a.chapters.filter(Boolean).length),
      onProgress: (_, share) => progress.push(share),
      pause: async () => {},
    });
    return { result, saved, progress };
  }

  it('counts every word per chapter, saving after each chapter', async () => {
    const { result, saved, progress } = await analysed();
    expect(result.done).toBe(true);
    expect(saved).toEqual([1, 2, 3]);
    expect(progress.at(-1)).toBe(1);
    expect(result.chapters[0]!.counts).toMatchObject({ hund: 3, der: 2, ball: 1, anna: 1, eins: 1 });
    expect(result.chapters[1]!.counts).toMatchObject({ laut: 3, hund: 1 });
    expect(result.words.hund!.example).toMatchObject({ chapter: 0, block: 1, sentence: 'Der Hund sieht den Ball.' });
    expect(result.words.anna!.auto).toBe(true);
    expect(usable(result, 'de', 3)).toBe(true);
    expect(usable(result, 'ja', 3)).toBe(false);
  });

  it('works out the share known, leaving names out unless marked', async () => {
    const { result } = await analysed();
    const known: Record<string, KnowledgeState> = { der: 'known', hund: 'known', die: 'known', den: 'known' };
    const e = estimate(result, (k) => known[k]);
    // 32 words in all (running), Anna left out: 31 counted; der 5 + hund 5 + die 2 + den 2 = 14 known.
    expect(e.running).toBe(32);
    expect(e.total).toBe(31);
    expect(e.known).toBe(14);
    expect(e.ratio).toBeCloseTo(14 / 31);
    expect(difficultyOf(e.ratio)).toBe('hard');
    expect(difficultyOf(0.99)).toBe('easy');
    expect(difficultyOf(0.96)).toBe('comfortable');
    expect(difficultyOf(0.92)).toBe('stretch');
    const chapter3 = estimate(result, (k) => known[k], [2]);
    expect(chapter3.known / chapter3.total).toBeCloseTo(4 / 9);
  });

  it('lists the new words that come up most, and those worth learning before a chapter', async () => {
    const { result } = await analysed();
    const known: Record<string, KnowledgeState> = { der: 'known', die: 'known' };
    const recurring = recurringUnknown(result, (k) => known[k]);
    expect(recurring.slice(0, 3).map((w) => [w.key, w.count])).toEqual([
      ['hund', 5],
      ['laut', 3],
      ['ball', 2],
    ]);
    expect(recurring.map((w) => w.key)).not.toContain('anna');
    const before3 = worthLearningBefore(result, 2, (k) => known[k]);
    // Hund comes once here but five times in the book; Katze and schläft twice here.
    expect(before3.map((w) => w.key)).toEqual(['hund', 'katze', 'schläft']);
    // Known words are not worth learning.
    expect(worthLearningBefore(result, 2, (k) => ({ ...known, katze: 'known' as const })[k]).map((w) => w.key)).not.toContain('katze');
  });

  it('stops when asked and goes on from the chapter it stopped at', async () => {
    let saved = 0;
    const deps = { chapter: async (i: number) => book[i], analyze: fakeAnalyze, save: async () => void saved++, pause: async () => {} };
    // Stopped once the first chapter is saved (the page closed then).
    const partial = await analyseText(emptyAnalysis('doc', 'de', 3), chars, { ...deps, stopped: () => saved >= 1 });
    expect(partial.done).toBe(false);
    expect(partial.chapters.filter(Boolean)).toHaveLength(1);
    const whole = await analyseText(partial, chars, deps);
    expect(whole.done).toBe(true);
  });

  it('lets the page’s own words go first: waits until it is ready before each request', async () => {
    const order: string[] = [];
    let gate = 0;
    const deps = {
      chapter: async (i: number) => book[i],
      analyze: async (lang: string, lines: string[]) => (order.push(`analyze ${gate}`), fakeAnalyze(lang, lines)),
      save: async () => {},
      pause: async () => {},
      ready: async () => void order.push(`ready ${++gate}`),
    };
    await analyseText(emptyAnalysis('doc', 'de', 3), chars, deps);
    expect(order.length).toBeGreaterThan(2);
    // Every request comes right after its own wait.
    order.forEach((step, i) => expect(step).toBe(i % 2 ? `analyze ${(i + 1) / 2}` : `ready ${i / 2 + 1}`));
  });
});

describe('reading aloud (READ-11)', () => {
  it('spreads a sentence’s sound over its words by their letters, with pauses after punctuation', () => {
    const text = 'Der Hund, der Ball.';
    const words: [number, number][] = [
      [0, 3],
      [4, 8],
      [10, 13],
      [14, 18],
    ];
    const times = wordTimes(text, words, 1000);
    expect(times).toHaveLength(4);
    expect(times[0]!.start).toBeCloseTo(40);
    expect(times.at(-1)!.end).toBeLessThan(1000 * 0.92 + 1);
    // "Hund" is longer than "Der"; a comma pause after it.
    expect(times[1]!.end - times[1]!.start).toBeGreaterThan(times[0]!.end - times[0]!.start);
    expect(times[2]!.start - times[1]!.end).toBeGreaterThan(0);
    expect(wordAtTime(times, 0)).toBeUndefined();
    expect(wordAtTime(times, times[2]!.start + 1)).toEqual([10, 13]);
    expect(charsPerSecond('de')).toBeGreaterThan(charsPerSecond('ja'));
  });

  const sentences: Sentence[] = [
    { block: 0, start: 0, end: 18, text: 'Der Hund sieht dich.' },
    { block: 0, start: 19, end: 31, text: 'Er läuft weg.' },
  ];
  function text() {
    const lit: ({ block: number; start: number; end: number; word?: [number, number] } | null)[] = [];
    return {
      lit,
      sentenceAt: () => sentences[0],
      sentenceNext: (s: Pick<Sentence, 'start'>, d: 1 | -1) => sentences[sentences.findIndex((x) => x.start === s.start) + d],
      wordsIn: async (s: Pick<Sentence, 'start' | 'end'>) => [...sentences.find((x) => x.start === s.start)!.text.matchAll(/\p{L}+/gu)].map((m): [number, number] => [s.start + m.index!, s.start + m.index! + m[0].length]),
      setSpeech: (s: (typeof lit)[number]) => void lit.push(s),
    };
  }

  it('lights the words a device voice says it is at, then reads the next sentence', async () => {
    const spoken: { text: string; rate: number; onboundary?: (e: { name: string; charIndex: number; charLength: number }) => void; onend?: () => void }[] = [];
    vi.stubGlobal(
      'SpeechSynthesisUtterance',
      class {
        voice: unknown;
        lang = '';
        rate = 1;
        constructor(public text: string) {
          spoken.push(this as never);
        }
      },
    );
    const t = text();
    const statuses: string[] = [];
    const reader = new ReadAloud('de', t, { onStatus: (s, v) => statuses.push(`${s}:${v?.name ?? ''}`), onError: () => {}, onEnd: () => statuses.push('end') }, {
      voices: async () => [{ name: 'Anna', lang: 'de-DE', default: true, localService: true, voiceURI: 'anna' } as SpeechSynthesisVoice],
      settings: async () => ({ preferBuiltIn: false }),
      synth: () => ({ speak() {}, cancel() {} }) as unknown as SpeechSynthesis,
      audio: () => undefined,
      frame: () => 0,
      cancelFrame: () => {},
    });
    reader.setSpeed(1.2);
    await reader.start({ block: 0, offset: 0 });
    expect(spoken[0]).toMatchObject({ text: 'Der Hund sieht dich.', rate: 1.2 });
    expect(statuses).toContain('playing:Anna');
    spoken[0]!.onboundary!({ name: 'word', charIndex: 4, charLength: 4 });
    expect(t.lit.at(-1)).toEqual({ block: 0, start: 0, end: 18, word: [4, 8] });
    spoken[0]!.onend!();
    await new Promise((r) => setTimeout(r, 10));
    expect(spoken[1]!.text).toBe('Er läuft weg.');
    spoken[1]!.onend!();
    await new Promise((r) => setTimeout(r, 10));
    expect(statuses.at(-1)).toBe('end');
    expect(t.lit.at(-1)).toBeNull();
    vi.unstubAllGlobals();
  });

  it('estimates the word with mitaii’s own voice, pauses where it was and goes on', async () => {
    const t = text();
    const ctx = { currentTime: 0, destination: {}, sources: [] as { onended: (() => void) | null; started: number[]; stop(): void }[] };
    const audio = {
      get currentTime() {
        return ctx.currentTime;
      },
      destination: ctx.destination,
      createBuffer: (_c: number, length: number, rate: number) => ({ duration: length / rate, copyToChannel() {} }),
      createBufferSource: () => {
        const source = { buffer: null, onended: null as (() => void) | null, started: [] as number[], connect() {}, start(_when: number, offset: number) { source.started.push(offset); }, stop() {} };
        ctx.sources.push(source);
        return source;
      },
    } as unknown as AudioContext;
    let tick: (() => void) | undefined;
    const voices: string[] = [];
    // 2 seconds of sound at 1000 samples a second.
    const samples = btoa(String.fromCharCode(...new Uint8Array(new Int16Array(2000).buffer)));
    const reader = new ReadAloud('de', t, { onStatus: (s, v) => voices.push(`${s}:${v?.name ?? ''}:${v?.estimated ?? ''}`), onError: () => {}, onEnd: () => {} }, {
      voices: async () => [],
      settings: async () => ({ preferBuiltIn: false }),
      synth: () => undefined,
      audio: () => audio,
      builtIn: async (_lang, text) => ({ audio: samples, sampleRate: 1000, voice: 'Thorsten', ms: 5, text }) as never,
      frame: (cb) => ((tick = cb), 1),
      cancelFrame: () => {},
    });
    await reader.start({ block: 0, offset: 0 });
    expect(voices).toContain('playing:Thorsten:true');
    ctx.currentTime = 0.9;
    tick!();
    const word = t.lit.at(-1)?.word;
    expect(word).toBeDefined();
    expect(word![0]).toBeGreaterThan(0);
    reader.pause();
    expect(reader.status).toBe('paused');
    reader.resume();
    expect(ctx.sources.at(-1)!.started[0]).toBeCloseTo(0.9);
    ctx.sources.at(-1)!.onended!();
    await new Promise((r) => setTimeout(r, 10));
    expect(t.lit.at(-1)).toMatchObject({ start: 19, end: 31 });
    reader.stop();
    expect(reader.status).toBe('idle');
  });
});
