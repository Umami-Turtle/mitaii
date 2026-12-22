/**
 * W54, knowing words (wave 11), on an in-memory IndexedDB with the real engine:
 * - KNOW-26: a generated history compacted in the database rebuilds to exactly the same records;
 * - KNOW-08: a lookup gives the line's plain words an inference, listed and taken back;
 * - KNOW-19, KNOW-27, LISTEN-02: listening evidence apart from reading, words missed by ear, title scores;
 * - KNOW-20: a word's known relatives;
 * - SRS-15, SRS-16, SRS-17: due words, the got-it answer in the wild, the exposure nudge;
 * - the marks on words (KNOW-16 bracket, SRS-15 dot) and the panel's sentence.
 */
import 'fake-indexeddb/auto';
import { readFile } from 'node:fs/promises';
import { IDBFactory } from 'fake-indexeddb';
import { initEngine, type KnowledgeEvent, type KnowledgeRecord, type Token } from '@mitaii/engine';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Card, MineRequest, ReviewLogEntry } from '../lib/cards.ts';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';

const wasm = readFile(new URL('../../engine/pkg/mitaii_wasm_bg.wasm', import.meta.url));
const storage = new Map<string, unknown>();
let analysed: Token[][] = [];
vi.mock('wxt/browser', () => ({
  browser: {
    storage: {
      local: {
        get: async (keys: string | string[]) => Object.fromEntries((Array.isArray(keys) ? keys : [keys]).filter((k) => storage.has(k)).map((k) => [k, storage.get(k)])),
        set: async (items: Record<string, unknown>) => {
          for (const [k, v] of Object.entries(items)) storage.set(k, structuredClone(v));
        },
      },
    },
  },
}));
vi.mock('../lib/languages.ts', () => ({
  engineReady: async () => initEngine(await wasm),
  entriesById: async () => [],
  analyzeLines: async () => analysed,
}));

const { closeMain, done, knowledgeFor, main, recordEvents } = await import('../lib/db.ts');
const { rebuildKnowledge } = await import('../lib/knowledge-rebuild.ts');
const { compactLog, compactIfDue, lastCompaction, COMPACTION_KEY } = await import('../lib/knowledge/compact.ts');
const { inferFromLookup, recentInferences, withdrawInferences } = await import('../lib/knowledge/inference.ts');
const { askedByEar, channelsOf, missedWords, recordEarReview, recordHeard, titleScoresOf } = await import('../lib/knowledge/listening.ts');
const { familyHint } = await import('../lib/knowledge/family.ts');
const { dueKeysIn, nudgeForExposure, nudgeOf, wildAnswer } = await import('../lib/knowledge/due.ts');
const { cleanKnowingSettings, KNOWING_SETTINGS_KEY } = await import('../lib/knowledge/settings.ts');
const { expressionKeys, gapMarks, wordMarks } = await import('../lib/knowledge/marks.ts');
const { channelsText, knowingBlock } = await import('../lib/knowledge/panel.ts');
const reviews = await import('../lib/reviews.ts');
const { getCard, updateCard } = await import('../lib/cards-db.ts');

const SEC = 1000;
const MIN = 60 * SEC;
const HOUR = 60 * MIN;
const DAY = 24 * HOUR;
const T0 = Date.UTC(2026, 5, 1, 9);

beforeAll(async () => initEngine(await wasm));
beforeEach(() => {
  globalThis.indexedDB = new IDBFactory();
  storage.clear();
  analysed = [];
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(T0);
});
afterEach(() => {
  vi.useRealTimers();
  closeMain();
});

async function allRecords(): Promise<KnowledgeRecord[]> {
  const db = await main();
  const tx = db.transaction('knowledge');
  const req = tx.objectStore('knowledge').getAll();
  await done(tx);
  return req.result as KnowledgeRecord[];
}

async function logRows(): Promise<(KnowledgeEvent & { lang: string; key: string })[]> {
  const db = await main();
  const tx = db.transaction('events');
  const req = tx.objectStore('events').getAll();
  await done(tx);
  return req.result as (KnowledgeEvent & { lang: string; key: string })[];
}

async function wipeRecords(): Promise<void> {
  const db = await main();
  const tx = db.transaction('knowledge', 'readwrite');
  tx.objectStore('knowledge').clear();
  await done(tx);
}

/** A small deterministic generator. */
function rng(seed: number) {
  let s = seed >>> 0;
  return () => {
    s ^= s << 13;
    s >>>= 0;
    s ^= s >>> 17;
    s ^= s << 5;
    s >>>= 0;
    return s / 0x1_0000_0000;
  };
}

describe('KNOW-26: compacting the event log', () => {
  it('folds old exposures and a rebuild gives every record back exactly', async () => {
    const random = rng(7);
    const word = () => `w${Math.floor(Math.pow(300, random()))}`;
    // The 30 commonest words were taken as known by the vocabulary check.
    await recordEvents('de', Array.from({ length: 30 }, (_, i) => `w${i}`), { type: 'assumeKnown', at: T0 - DAY });
    for (let episode = 0; episode < 16; episode++) {
      const start = T0 + episode * 2 * DAY;
      for (let line = 0; line < 40; line++) {
        const at = start + line * 4 * SEC;
        const keys = Array.from({ length: 5 }, word);
        await recordEvents('de', keys, { type: 'exposure', at });
        if (random() < 0.05) await recordEvents('de', keys, { type: 'heard', at: at + 100 });
        if (random() < 0.06) {
          await recordEvents('de', [keys[0]!], { type: 'lookup', at: at + 900 });
          if (random() < 0.3) await recordEvents('de', [keys[0]!], { type: 'undo', at: at + 1500, of: at + 900 });
        }
        if (random() < 0.02) await recordEvents('de', keys, { type: 'listenMiss', at: at + 2000 });
        if (random() < 0.02) await recordEvents('de', [keys[1]!], { type: 'mark', at: at + 2500, state: 'known' });
      }
    }
    const before = await allRecords();
    expect((await rebuildKnowledge({ dryRun: true })).changed).toBe(0);
    const others = (list: { type: string }[]) => list.filter((r) => r.type !== 'exposure' && r.type !== 'exposures').length;
    const logBefore = await logRows();
    const rowsBefore = logBefore.length;
    const othersBefore = others(logBefore);

    vi.setSystemTime(T0 + 120 * DAY);
    const result = await compactLog();
    expect(result.eventsBefore).toBe(rowsBefore);
    const rows = await logRows();
    expect(rows.length).toBe(result.eventsAfter);
    expect(result.folded).toBeGreaterThan(rowsBefore / 3);
    expect(rows.some((r) => r.type === 'exposures')).toBe(true);
    expect(result.bytesAfter).toBeLessThan(result.bytesBefore);
    // Nothing but exposures went: every other event is still there, once.
    expect(others(rows)).toBe(othersBefore);

    // The live records are untouched and a rebuild from the compacted log gives the same ones.
    expect((await rebuildKnowledge({ dryRun: true })).changed).toBe(0);
    await wipeRecords();
    await rebuildKnowledge();
    const rebuilt = new Map((await allRecords()).map((r) => [r.key, r]));
    expect(rebuilt.size).toBe(before.length);
    for (const r of before) expect(rebuilt.get(r.key), r.key).toEqual(r);

    // Again: nothing more to fold. Later events record on top as before.
    expect((await compactLog()).folded).toBe(0);
    const [after] = await recordEvents('de', ['w5'], { type: 'lookup', at: T0 + 121 * DAY });
    await wipeRecords();
    await rebuildKnowledge();
    expect((await knowledgeFor('de', ['w5'])).get('w5')).toEqual(after);
  }, 60_000);

  it('keeps recent exposures, runs on its schedule and remembers the result', async () => {
    for (let i = 0; i < 6; i++) await recordEvents('de', ['Kino|noun'], { type: 'exposure', at: T0 + i * MIN });
    // Within the last month: nothing is folded.
    expect((await compactLog({ now: T0 + DAY })).folded).toBe(0);
    vi.setSystemTime(T0 + 40 * DAY);
    const first = await compactIfDue();
    // The first exposure made it "seen" and stays; the other five fold into one summary.
    expect(first?.folded).toBe(5);
    expect(first?.summaries).toBe(1);
    expect((await lastCompaction())?.at).toBe(T0 + 40 * DAY);
    expect(storage.has(COMPACTION_KEY)).toBe(true);
    // Not again within the week.
    expect(await compactIfDue(T0 + 42 * DAY)).toBeUndefined();
  });
});

describe('KNOW-08: sentence inference', () => {
  it('gives the plain words of the line a little evidence, lists it and takes it back', async () => {
    await recordEvents('de', ['ich|pron', 'ins|prep'], { type: 'assumeKnown', at: T0 - DAY });
    await recordEvents('de', ['gehe|verb'], { type: 'mark', at: T0 - DAY, state: 'known' });
    await recordEvents('de', ['heute|adv'], { type: 'exposure', at: T0 - DAY });
    const line = ['ich|pron', 'gehe|verb', 'heute|adv', 'ins|prep', 'Kino|noun', 'neu|adj'];
    const before = await knowledgeFor('de', line);

    const inference = await inferFromLookup('de', 'Kino|noun', line, T0);
    // Only the words taken as known, not confirmed ones, not seen or new ones, not the word looked up.
    expect(inference?.words.map((w) => w.key).sort()).toEqual(['ich|pron', 'ins|prep']);
    const after = await knowledgeFor('de', line);
    for (const key of ['ich|pron', 'ins|prep']) {
      expect(after.get(key)!.pKnown!).toBeGreaterThan(before.get(key)!.pKnown!);
      expect(after.get(key)!.state).toBe('known');
    }
    expect(after.get('neu|adj')).toBeUndefined();
    expect((await recentInferences('de'))[0]?.lookedUp).toBe('Kino|noun');
    // At most once a day per word.
    expect(await inferFromLookup('de', 'heute|adv', line, T0 + HOUR)).toBeNull();

    // Taken back: the estimates are as before.
    expect(await withdrawInferences(inference!.id)).toBe(2);
    const back = await knowledgeFor('de', line);
    expect(back.get('ich|pron')!.pKnown).toBe(before.get('ich|pron')!.pKnown);
    expect(back.get('ich|pron')!.inferred ?? 0).toBe(0);
    expect((await recentInferences())[0]?.withdrawn).toBe(true);
    // ...also after a rebuild.
    await wipeRecords();
    await rebuildKnowledge();
    expect((await knowledgeFor('de', ['ich|pron'])).get('ich|pron')!.pKnown).toBe(before.get('ich|pron')!.pKnown);

    // Turned off: nothing.
    storage.set(KNOWING_SETTINGS_KEY, { sentenceInference: false });
    expect(await inferFromLookup('de', 'Kino|noun', line, T0 + 3 * DAY)).toBeNull();
  });
});

describe('KNOW-19, KNOW-27, LISTEN-02: knowing by ear', () => {
  it('counts listening apart from reading and lists the words missed by ear', async () => {
    await recordEvents('de', ['Eichhörnchen|noun', 'ich|pron'], { type: 'mark', at: T0, state: 'known' });
    const read = (await knowledgeFor('de', ['ich|pron'])).get('ich|pron')!;
    expect(await recordHeard('de', ['ich|pron', 'ich|pron'], T0 + MIN)).toBe(1);
    await recordEvents('de', ['Eichhörnchen|noun'], { type: 'listenMiss', at: T0 + 2 * MIN });
    await recordEvents('de', ['Eichhörnchen|noun'], { type: 'listenMiss', at: T0 + 3 * MIN });
    await recordEarReview({ lang: 'de', itemKey: 'Eichhörnchen|noun' } as Card, false, T0 + 4 * MIN);

    const ich = await channelsOf('de', 'ich|pron');
    expect(ich?.heard).toBe(1);
    expect((await knowledgeFor('de', ['ich|pron'])).get('ich|pron')!.pKnown).toBe(read.pKnown);
    const squirrel = await channelsOf('de', 'Eichhörnchen|noun');
    expect(squirrel?.readingLevel).toBe('well');
    expect(squirrel?.earLevel).toBe('notYet');
    expect(channelsText(squirrel)).toBe('You read it well; by ear, not yet.');
    expect(await channelsOf('de', 'nie|adv')).toBeNull();

    const missed = await missedWords('de');
    expect(missed.map((m) => m.key)).toEqual(['Eichhörnchen|noun']);
    expect(missed[0]!.earFails).toBe(1);

    const tok = (text: string, start: number, itemKey?: string): Token => ({ text, start, end: start + text.length, isWord: Boolean(itemKey), itemKey, entryIds: itemKey ? [1] : undefined }) as Token;
    analysed = [[tok('ich', 0, 'ich|pron'), tok(' ', 3), tok('Eichhörnchen', 4, 'Eichhörnchen|noun'), tok(' ', 16), tok('nie', 17, 'nie|adv')]];
    const scores = await titleScoresOf('de', ['ich Eichhörnchen nie']);
    expect(scores.reading.known).toBe(2);
    expect(scores.reading.total).toBe(3);
    expect(scores.ear.ratio).toBeLessThan(scores.reading.ratio);
  });

  it('tells a question asked by ear from one read', () => {
    const scene = { id: 's', at: T0, sentence: 'Ich sitze auf der Bank.', marks: [[18, 22]], hasAudio: true, source: { site: 'youtube', id: 'v', title: 't', url: 'u', startMs: 0, endMs: 1 } };
    const card = { id: 'c', lang: 'de', kind: 'word', itemKey: 'Bank|noun', headword: 'Bank', scenes: [scene], status: 'review', due: T0, created: T0, memory: { stability: 40, difficulty: 5, stabilityFast: 40, lastReview: T0 - 40 * DAY, due: T0, reps: 1, lapses: 0 } } as unknown as Card;
    const options = { listening: true, audioCloze: false, production: false, typed: false, voice: false };
    expect(askedByEar(card, options)).toBe(true);
    expect(askedByEar({ ...card, memory: { ...card.memory!, reps: 2 } }, options)).toBe(false);
    expect(askedByEar(card, { ...options, listening: false })).toBe(false);
  });
});

it('KNOW-19: reading aloud reports each sentence read to its end (the reader counts its words as heard)', async () => {
  const { ReadAloud } = await import('../lib/reader/read-aloud.ts');
  const sentences = [
    { block: 0, start: 0, end: 18, text: 'Der Hund sieht dich.' },
    { block: 0, start: 19, end: 31, text: 'Er läuft weg.' },
  ];
  const spoken: { onend?: () => void }[] = [];
  vi.stubGlobal('window', globalThis); // this file runs in node; reading aloud times words with window.setTimeout
  vi.stubGlobal('SpeechSynthesisUtterance', class {
    voice: unknown;
    lang = '';
    rate = 1;
    constructor(public text: string) {
      spoken.push(this as never);
    }
  });
  const done: number[] = [];
  const reader = new ReadAloud('de', {
    sentenceAt: () => sentences[0],
    sentenceNext: (s, d) => sentences[sentences.findIndex((x) => x.start === s.start) + d],
    wordsIn: async () => [],
    setSpeech: () => {},
  }, { onStatus: () => {}, onError: () => {}, onEnd: () => done.push(-1), onSpoken: (s) => done.push(s.start) }, {
    voices: async () => [{ name: 'Anna', lang: 'de-DE', default: true, localService: true, voiceURI: 'anna' } as SpeechSynthesisVoice],
    settings: async () => ({ preferBuiltIn: false }) as never,
    synth: () => ({ speak() {}, cancel() {} }) as unknown as SpeechSynthesis,
    audio: () => undefined,
    frame: () => 0,
    cancelFrame: () => {},
  });
  await reader.start({ block: 0, offset: 0 });
  spoken[0]!.onend!();
  await new Promise((r) => setTimeout(r, 10));
  reader.stop(); // stopped mid-sentence: the second one is not counted
  spoken[1]?.onend?.();
  expect(done).toEqual([0]);
  vi.unstubAllGlobals();
});

describe('KNOW-20: word families', () => {
  it('names the known relatives of a word, lifting its estimate but never to known', async () => {
    await recordEvents('de', ['entscheiden|verb'], { type: 'mark', at: T0, state: 'known' });
    await recordEvents('de', ['Entscheidung|noun'], { type: 'exposure', at: T0 });
    const hint = await familyHint('de', 'Entscheidung|noun');
    expect(hint.known.map((r) => r.lemma)).toEqual(['entscheiden']);
    expect(hint.estimate).toBeGreaterThan(hint.own);
    expect(hint.estimate).toBeLessThanOrEqual(0.6);
    // Compound parts come from the token.
    await recordEvents('de', ['Haus|noun'], { type: 'mark', at: T0, state: 'known' });
    const compound = await familyHint('de', 'Haustür|noun', [{ key: 'Haus|noun', lemma: 'Haus' }, { key: 'Tür|noun', lemma: 'Tür' }]);
    expect(compound.known.map((r) => [r.lemma, r.link])).toEqual([['Haus', 'part']]);
    // The panel says so for a word not known itself, with the word marked as German (a document of its own here).
    const jsdom = 'jsdom'; // untyped here: only its document is used
    const { JSDOM } = (await import(jsdom)) as { JSDOM: new (html: string) => { window: Window } };
    globalThis.document = new JSDOM('').window.document;
    const block = knowingBlock({ channels: null, family: hint }, 'seen', 'de');
    expect(block?.textContent).toBe('You know entscheiden.');
    expect(block?.querySelector('span[lang="de"]')?.textContent).toBe('entscheiden');
    expect(knowingBlock({ channels: null, family: hint }, 'known', 'de')).toBeNull();
  });
});

const request: MineRequest = {
  lang: 'de',
  kind: 'word',
  itemKey: 'Bank|noun',
  headword: 'Bank',
  gloss: 'bench',
  scene: { sentence: 'Ich sitze auf der Bank.', marks: [[18, 22]], source: { site: 'youtube', id: 'v', title: 'A video', url: 'https://www.youtube.com/watch?v=v', startMs: 1000, endMs: 3000 } },
} as MineRequest;

async function reviewLog(): Promise<(ReviewLogEntry & { source?: string })[]> {
  const db = await main();
  const tx = db.transaction('reviews');
  const req = tx.objectStore('reviews').getAll();
  await done(tx);
  return req.result as (ReviewLogEntry & { source?: string })[];
}

describe('SRS-15, SRS-16, SRS-17: due words in the wild', () => {
  it('marks a word whose card is due, and the got-it key passes it with a note in its history', async () => {
    const mined = await reviews.mine(request);
    await reviews.answer(mined.card.id, 'good');
    expect(await dueKeysIn('de', ['Bank|noun', 'Kino|noun'])).toEqual([]);
    const due = (await getCard(mined.card.id))!.due;
    vi.setSystemTime(due + MIN);
    expect(await dueKeysIn('de', ['Bank|noun', 'Kino|noun'])).toEqual(['Bank|noun']);
    // Off by default.
    expect(await wildAnswer('de', 'Bank|noun', true)).toBeNull();
    storage.set(KNOWING_SETTINGS_KEY, { wildReview: true });
    const answered = await wildAnswer('de', 'Bank|noun', true);
    expect(answered?.rating).toBe('good');
    const log = await reviewLog();
    expect(log.at(-1)?.source).toBe('wild');
    expect(log.at(-1)?.rating).toBe('good');
    expect(await dueKeysIn('de', ['Bank|noun'])).toEqual([]);
    // The dots can be turned off.
    storage.set(KNOWING_SETTINGS_KEY, { dueDots: false });
    expect(await dueKeysIn('de', ['Bank|noun'])).toEqual([]);
  });

  it('a lookup of a due word fails its card', async () => {
    const mined = await reviews.mine(request);
    await reviews.answer(mined.card.id, 'good');
    vi.setSystemTime((await getCard(mined.card.id))!.due + MIN);
    storage.set(KNOWING_SETTINGS_KEY, { wildReview: true });
    expect((await wildAnswer('de', 'Bank|noun', false))?.rating).toBe('again');
    expect((await reviewLog()).at(-1)).toMatchObject({ rating: 'again', source: 'wild' });
  });

  it('nudges a review a little later, once a day and within a cap, never for new cards', async () => {
    const card = { status: 'review', due: T0 + 10 * DAY, memory: { lastReview: T0, due: T0 + 10 * DAY } } as unknown as Card;
    const first = nudgeOf(card, T0 + DAY, 1)!;
    expect(first.due - card.due).toBe(Math.round(10 * DAY * 0.05));
    expect(nudgeOf({ ...card, due: first.due, nudged: first.nudged }, T0 + DAY + HOUR, 1)).toBeUndefined();
    // Over several days, never more than a fifth of the interval in all.
    let c: Card & { nudged?: import('../lib/knowledge/due.ts').Nudged } = card;
    for (let day = 1; day < 20; day++) {
      const n = nudgeOf(c, T0 + day * HOUR, day);
      if (n) c = { ...c, due: n.due, nudged: n.nudged };
    }
    expect(c.due - card.due).toBeLessThanOrEqual(2 * DAY + 1);
    expect(nudgeOf({ ...card, status: 'new' } as Card, T0 + DAY, 1)).toBeUndefined();
    expect(nudgeOf({ ...card, due: T0 + 10 * MIN, memory: { lastReview: T0, due: T0 + 10 * MIN } } as unknown as Card, T0 + MIN, 1)).toBeUndefined();
    expect(nudgeOf(card, T0 + 11 * DAY, 1)).toBeUndefined();

    // Through the database: off by default (the review setting), on when chosen.
    const mined = await reviews.mine(request);
    await reviews.answer(mined.card.id, 'easy');
    const was = (await getCard(mined.card.id))!.due;
    expect(await nudgeForExposure('de', ['Bank|noun'])).toBe(0);
    storage.set('reviewSettings', { exposureNudge: true });
    vi.setSystemTime(T0 + HOUR);
    const moved = await nudgeForExposure('de', ['Bank|noun']);
    const now = (await getCard(mined.card.id))!.due;
    if (was - T0 >= DAY) {
      expect(moved).toBe(1);
      expect(now).toBeGreaterThan(was);
      expect(await nudgeForExposure('de', ['Bank|noun'])).toBe(0);
    } else expect(now).toBe(was);
  });
});

describe('marks on words and settings', () => {
  const expression = { text: 'auf jeden Fall', start: 0, end: 14, lemma: 'auf jeden Fall', itemKey: 'auf jeden Fall|phrase', entryIds: [1] };
  const line = [
    { text: 'auf', start: 0, end: 3, isWord: true, itemKey: 'auf|prep', expression },
    { text: ' ', start: 3, end: 4, isWord: false },
    { text: 'jeden', start: 4, end: 9, isWord: true, itemKey: 'jeder|det', expression },
    { text: ' ', start: 9, end: 10, isWord: false },
    { text: 'Fall', start: 10, end: 14, isWord: true, itemKey: 'Fall|noun', expression },
    { text: ' ', start: 14, end: 15, isWord: false },
    { text: 'Kino', start: 15, end: 19, isWord: true, itemKey: 'Kino|noun' },
  ] as unknown as Token[];

  it('brackets an expression in its own state and dots due words', () => {
    const states = new Map([['auf jeden Fall|phrase', 'lookedUp' as const]]);
    const get = (k: string) => states.get(k);
    expect(wordMarks(line, 0, get)).toEqual(['expr-lookedUp', 'expr-start']);
    expect(wordMarks(line, 2, get)).toEqual(['expr-lookedUp']);
    expect(wordMarks(line, 4, get)).toEqual(['expr-lookedUp', 'expr-end']);
    expect(gapMarks(line, 1, get)).toEqual(['expr-lookedUp']);
    expect(wordMarks(line, 6, get, new Set(['Kino|noun']))).toEqual(['due']);
    expect(wordMarks(line, 0, () => undefined)).toContain('expr-new');
    expect(expressionKeys(line)).toEqual(['auf jeden Fall|phrase']);
  });

  it('reads settings with their defaults', () => {
    expect(cleanKnowingSettings(undefined)).toEqual({ sentenceInference: true, dueDots: true, wildReview: false, grammarLens: false });
    expect(cleanKnowingSettings({ wildReview: true, dueDots: 'x' })).toEqual({ sentenceInference: true, dueDots: true, wildReview: true, grammarLens: false });
  });

  it('marks the learned-language words of a guess in Settings with their language', async () => {
    const { guessText } = await import('../entrypoints/options/sections/Knowing.tsx');
    const { formatList } = await import('../lib/i18n/format.ts');
    const { t } = await import('../lib/i18n/index.ts');
    const words = ['ich', 'haben'];
    const text = t('knowingPages.settings.guess', { count: 2, word: '\u0001', words: formatList(words.map((_, i) => `\u0002${i}\u0002`)) });
    const html = renderToStaticMarkup(createElement('p', null, ...guessText(text, 'leider', words, 'de')));
    expect(html).toBe('<p>You looked up “<span lang="de">leider</span>”: 2 words counted as understood: <span lang="de">ich</span> and <span lang="de">haben</span>.</p>');
  });
});

describe('KNOW-15: splitting an item the dictionary treats as two words', () => {
  it('moves the history without losing any of it: the card to its entry, the rest to the main item', async () => {
    const { splitItem } = await import('../lib/knowledge/senses.ts');
    await recordEvents('de', ['Bank|noun'], { type: 'exposure', at: T0 - DAY });
    await recordEvents('de', ['Bank|noun'], { type: 'lookup', at: T0 - DAY + MIN });
    const mined = await reviews.mine(request);
    // The card was made from the dictionary's second entry (the stand-in dictionary has none to look up).
    await updateCard(mined.card.id, (c) => ({ ...c, entryId: 2 }));
    const eventsBefore = (await logRows()).filter((r) => r.key === 'Bank|noun').length;
    const result = await splitItem('de', 'Bank|noun', [
      { key: 'Bank|noun|1', entryIds: [1] },
      { key: 'Bank|noun|2', entryIds: [2] },
    ]);
    expect(result.events).toBe(eventsBefore);
    const rows = await logRows();
    expect(rows.filter((r) => r.key === 'Bank|noun')).toEqual([]);
    expect(rows.filter((r) => r.key === 'Bank|noun|1').map((r) => r.type)).toEqual(['exposure', 'lookup']);
    expect(rows.filter((r) => r.key === 'Bank|noun|2').map((r) => r.type)).toEqual(['card']);
    expect((await getCard(mined.card.id))?.itemKey).toBe('Bank|noun|2');
    const records = await knowledgeFor('de', ['Bank|noun', 'Bank|noun|1', 'Bank|noun|2']);
    expect(records.has('Bank|noun')).toBe(false);
    expect(records.get('Bank|noun|1')?.state).toBe('lookedUp');
    expect(records.get('Bank|noun|2')?.state).toBe('learning');
    // A rebuild agrees.
    expect((await rebuildKnowledge({ dryRun: true })).changed).toBe(0);
  });
});
