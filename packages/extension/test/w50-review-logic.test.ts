/**
 * W50: the pure parts of the wave-10 review work: typed answers (SRS-18) in German, Japanese and
 * Chinese, the kind of question by maturity (SRS-05, 06, 07), scene rotation (SRS-08), retirement
 * suggestions (SRS-22), grammar patterns (SRS-27), the scene opener (READ-22) and the re-fit rule
 * (SRS-02).
 */
import type { CardMemory, KnowledgeRecord, Token } from '@mitaii/engine';
import { describe, expect, it } from 'vitest';
import { cardStage, MATURE_DAYS, type Card, type ReviewLogEntry, type Scene } from '../lib/cards.ts';
import { histories } from '../lib/review/fit.ts';
import { chooseQuestion, DEFAULT_KIND_OPTIONS, LISTEN_DAYS, rotation, sceneAt, type KindOptions } from '../lib/review/kinds.ts';
import { sceneOpener } from '../lib/review/opener.ts';
import { wantsRefit, type LanguageParameters } from '../lib/review/parameters.ts';
import { findPattern, patternCardId, patternFrom } from '../lib/review/patterns.ts';
import { RETIRE_DAYS, retired, retireSuggestions, unretired } from '../lib/review/retire.ts';
import { compareTyped, readPinyin, romajiToKana } from '../lib/review/typed.ts';
import { spanOf } from '../entrypoints/review/PatternDialog.tsx';

const DAY = 86_400_000;
const NOW = Date.UTC(2026, 11, 20, 12);

function mem(stability: number, reps: number, lastReview = NOW - DAY): CardMemory {
  return { stability, difficulty: 5, stabilityFast: stability, lastReview, due: lastReview + stability * DAY, reps, lapses: 0 };
}

function scene(id: string, over: Partial<Scene> & { site?: string } = {}): Scene {
  const { site = 'youtube', ...rest } = over;
  return {
    id,
    sentence: 'Ich rufe dich an.',
    marks: [[4, 8]],
    translation: 'I will call you.',
    source: { site: site as Scene['source']['site'], id: `${site}-${id}`, title: id, url: `https://example.com/${id}`, startMs: 10_000, endMs: 12_000 },
    hasFrame: false,
    at: 1,
    ...rest,
  };
}

function card(over: Partial<Card> = {}): Card {
  return { id: 'w1', lang: 'de', kind: 'word', itemKey: 'anrufen|verb', headword: 'anrufen', gloss: 'to call', scenes: [scene('a', { hasAudio: true })], created: 1, status: 'review', due: NOW, ...over };
}

// ------------------------------------------------------------------ typed answers (SRS-18)

describe('typed answers', () => {
  it('German: forgiving about case, umlauts written out and the article, strict about other letters', () => {
    const want = { lang: 'de', headword: 'Mädchen', article: 'das' };
    expect(compareTyped('Mädchen', want)).toMatchObject({ verdict: 'right', rating: 'good' });
    expect(compareTyped('das Mädchen', want)).toMatchObject({ verdict: 'right' });
    expect(compareTyped('maedchen', want)).toMatchObject({ verdict: 'right' });
    expect(compareTyped('mädchen', want)).toMatchObject({ verdict: 'right', note: 'case' });
    expect(compareTyped('Mädchn', want)).toMatchObject({ verdict: 'close', rating: 'hard', note: 'spelling' });
    expect(compareTyped('Junge', want)).toMatchObject({ verdict: 'wrong', rating: 'again' });
    expect(compareTyped('  ', want)).toMatchObject({ verdict: 'wrong', expected: 'Mädchen' });
    expect(compareTyped('Straße', { lang: 'de', headword: 'Strasse' }).verdict).toBe('right');
  });

  it('shows what is missing and what is extra', () => {
    const { diff } = compareTyped('Mädchn', { lang: 'de', headword: 'Mädchen' });
    expect(diff.filter((p) => p.op !== 'same')).toEqual([{ text: 'e', op: 'missing' }]);
    const extra = compareTyped('anruffen', { lang: 'de', headword: 'anrufen' }).diff;
    expect(extra.filter((p) => p.op === 'extra').map((p) => p.text).join('')).toBe('f');
  });

  it('Japanese: the word, its kana in either script, or romaji', () => {
    const want = { lang: 'ja', headword: '食べる', reading: 'たべる' };
    expect(compareTyped('食べる', want).verdict).toBe('right');
    expect(compareTyped('たべる', want).verdict).toBe('right');
    expect(compareTyped('タベル', want).verdict).toBe('right');
    expect(compareTyped('taberu', want).verdict).toBe('right');
    expect(compareTyped('TABERU', want).verdict).toBe('right');
    expect(compareTyped('tabero', want)).toMatchObject({ verdict: 'close', note: 'spelling' });
    expect(compareTyped('nomu', want).verdict).toBe('wrong');
    // Asking for the reading only: the kanji are not the answer.
    expect(compareTyped('食べる', { ...want, readingOnly: true }).verdict).not.toBe('right');
    expect(compareTyped('taberu', { ...want, readingOnly: true }).verdict).toBe('right');
  });

  it('Japanese romaji: doubled consonants, n before vowels, long vowels', () => {
    expect(romajiToKana('kitte')).toBe('きって');
    expect(romajiToKana('matcha')).toBe('まっちゃ');
    expect(romajiToKana("kon'ya")).toBe('こんや');
    expect(romajiToKana('konnichiha')).toBe('こんにちは');
    expect(romajiToKana('shinbun')).toBe('しんぶん');
    expect(romajiToKana('gakkou')).toBe('がっこう');
    expect(compareTyped('gakkō', { lang: 'ja', headword: '学校', reading: 'がっこう' }).verdict).toBe('right');
    expect(compareTyped('toukyou', { lang: 'ja', headword: '東京', reading: 'とうきょう' }).verdict).toBe('right');
  });

  it('Chinese: characters, or pinyin with tone marks, tone numbers or no tones', () => {
    const want = { lang: 'zh', headword: '你好', reading: 'nǐ hǎo' };
    expect(compareTyped('你好', want).verdict).toBe('right');
    expect(compareTyped('nǐhǎo', want).verdict).toBe('right');
    expect(compareTyped('ni3 hao3', want).verdict).toBe('right');
    expect(compareTyped('nihao', want).verdict).toBe('right');
    expect(compareTyped('ni2hao3', want)).toMatchObject({ verdict: 'close', rating: 'hard', note: 'tones' });
    expect(compareTyped('nihai', want)).toMatchObject({ verdict: 'close', note: 'spelling' });
    expect(compareTyped('xièxie', want).verdict).toBe('wrong');
    expect(compareTyped('lü4', { lang: 'zh', headword: '绿', reading: 'lǜ' }).verdict).toBe('right');
    expect(compareTyped('lv4', { lang: 'zh', headword: '绿', reading: 'lǜ' }).verdict).toBe('right');
  });

  it('reads pinyin in both spellings the same way', () => {
    expect(readPinyin('zhōngwén')).toEqual(readPinyin('zhong1wen2'));
    expect(readPinyin('zhongwen')).toMatchObject({ toned: false });
  });
});

// ------------------------------------------------------------------ kinds and rotation (SRS-05 to 08)

describe('the kind of question', () => {
  const all: KindOptions = { listening: true, audioCloze: true, production: true, typed: false };
  const kinds = (c: Card, options: KindOptions = all, reps = 12) => new Set(Array.from({ length: reps }, (_, r) => chooseQuestion({ ...c, memory: { ...c.memory!, reps: r } }, options).kind));

  it('asks a new card the usual way', () => {
    expect(chooseQuestion(card({ status: 'new' }), all).kind).toBe('recognize');
  });

  it('adds listening once the card is stable, and the gap by ear and production once it is mature', () => {
    // The usual question changes with maturity too (recognize, recall, produce: cardStage).
    expect(kinds(card({ memory: mem(LISTEN_DAYS - 1, 4) }))).toEqual(new Set(['recall']));
    expect(kinds(card({ memory: mem(LISTEN_DAYS, 4) }))).toEqual(new Set(['recall', 'listen']));
    expect(kinds(card({ memory: mem(MATURE_DAYS, 4) }))).toEqual(new Set(['produce', 'listen', 'audioCloze', 'production']));
  });

  it('keeps each kind off when its setting is off', () => {
    const c = card({ memory: mem(MATURE_DAYS * 3, 4) });
    expect(kinds(c, { ...all, listening: false, audioCloze: false })).toEqual(new Set(['produce', 'production']));
    expect(kinds(c, DEFAULT_KIND_OPTIONS)).toEqual(new Set(['produce', 'listen', 'audioCloze']));
  });

  it('asks by ear only with sound: a recording, or a downloaded voice for books and manga', () => {
    const silent = card({ memory: mem(60, 4), scenes: [scene('a', { hasAudio: false })] });
    expect(kinds(silent)).toEqual(new Set(['produce', 'production']));
    const book = card({ memory: mem(60, 4), scenes: [scene('b', { site: 'reader' })] });
    expect(kinds(book)).toEqual(new Set(['produce', 'production']));
    expect(kinds(book, { ...all, voice: true })).toEqual(new Set(['produce', 'listen', 'audioCloze', 'production']));
    const listen = Array.from({ length: 8 }, (_, r) => chooseQuestion({ ...book, memory: mem(60, r) }, { ...all, voice: true })).find((q) => q.kind === 'listen')!;
    expect(listen.voiced).toBe(true);
    // A video scene without a recording is never read by the voice.
    expect(kinds(silent, { ...all, voice: true })).toEqual(new Set(['produce', 'production']));
  });

  it('types only word cards, and only questions whose answer is the word', () => {
    const typed = { ...all, typed: true };
    const young = card({ memory: mem(2, 0) });
    expect(cardStage(young)).toBe('recognize');
    expect(chooseQuestion(young, typed)).toMatchObject({ kind: 'recognize', typed: false });
    expect(chooseQuestion(card({ memory: mem(60, 0) }), typed)).toMatchObject({ kind: 'produce', typed: true });
    expect(chooseQuestion(card({ memory: mem(60, 1) }), typed)).toMatchObject({ kind: 'listen', typed: true });
    expect(chooseQuestion(card({ memory: mem(60, 0) }), all).typed).toBe(false);
    expect(chooseQuestion(card({ kind: 'sentence', memory: mem(60, 1) }), typed).typed).toBe(false);
  });

  it('a pattern card is always asked as a pattern', () => {
    expect(kinds(card({ kind: 'pattern', memory: mem(90, 4) }))).toEqual(new Set(['pattern']));
  });

  it('shows a leech its chosen scene', () => {
    const c = card({ memory: mem(60, 3), scenes: [scene('a', { hasAudio: true }), scene('b', { hasAudio: true })], pinnedScene: 'b' });
    expect(chooseQuestion(c, all).scene.id).toBe('b');
  });
});

describe('rotating scenes (SRS-08)', () => {
  const scenes = [scene('v1', { at: 1 }), scene('v2', { at: 2 }), scene('b1', { at: 3, site: 'reader' }), scene('m1', { at: 4, site: 'manga' }), scene('v3', { at: 5 })];

  it('takes the sources in turn, oldest first in each', () => {
    expect(rotation(scenes).map((s) => s.id)).toEqual(['v1', 'b1', 'm1', 'v2', 'v3']);
    expect(Array.from({ length: 6 }, (_, r) => sceneAt(scenes, r)!.id)).toEqual(['v1', 'b1', 'm1', 'v2', 'v3', 'v1']);
  });

  it('each kind of question moves through its own scenes', () => {
    const c = card({ scenes: scenes.map((s) => ({ ...s, hasAudio: s.source.site === 'youtube' })) });
    const shown = Array.from({ length: 6 }, (_, r) => chooseQuestion({ ...c, memory: mem(LISTEN_DAYS, r) }, DEFAULT_KIND_OPTIONS));
    expect(shown.map((q) => q.kind)).toEqual(['recall', 'listen', 'recall', 'listen', 'recall', 'listen']);
    expect(shown.filter((q) => q.kind === 'recall').map((q) => q.scene.id)).toEqual(['v1', 'b1', 'm1']);
    expect(shown.filter((q) => q.kind === 'listen').map((q) => q.scene.id)).toEqual(['v1', 'v2', 'v3']);
  });
});

// ------------------------------------------------------------------ retirement (SRS-22)

describe('retirement suggestions', () => {
  const record = (over: Partial<KnowledgeRecord> = {}) => ({ lang: 'de', key: 'anrufen|verb', state: 'learning', lastSeen: NOW - DAY, streak: 20, streakSessions: 5, ...over }) as unknown as KnowledgeRecord;
  const old = card({ memory: mem(RETIRE_DAYS + 10, 9, NOW - 30 * DAY) });

  it('suggests very mature cards met often in the wild since their last review', () => {
    expect(retireSuggestions([old], new Map([['anrufen|verb', record()]]), NOW)).toMatchObject([{ id: 'w1', exposures: 20, sessions: 5 }]);
  });

  it('leaves out young cards, rare meetings, meetings before the review, and ignored or retired cards', () => {
    const rec = (over: Partial<KnowledgeRecord>) => new Map([['anrufen|verb', record(over)]]);
    expect(retireSuggestions([card({ memory: mem(RETIRE_DAYS - 1, 9) })], rec({}), NOW)).toEqual([]);
    expect(retireSuggestions([old], rec({ streak: 3 }), NOW)).toEqual([]);
    expect(retireSuggestions([old], rec({ streakSessions: 1 }), NOW)).toEqual([]);
    expect(retireSuggestions([old], rec({ lastSeen: NOW - 40 * DAY }), NOW)).toEqual([]);
    expect(retireSuggestions([{ ...old, retireIgnored: NOW - 10 * DAY }], rec({}), NOW)).toEqual([]);
    expect(retireSuggestions([{ ...old, retireIgnored: NOW - 100 * DAY }], rec({}), NOW)).toHaveLength(1);
    expect(retireSuggestions([retired(old, NOW)], rec({}), NOW)).toEqual([]);
    expect(retireSuggestions([old], new Map(), NOW)).toEqual([]);
  });

  it('retiring keeps the history, and the card can be brought back', () => {
    const gone = retired(old, NOW);
    expect(gone).toMatchObject({ status: 'suspended', retired: NOW, memory: old.memory });
    const back = unretired(gone, NOW + DAY);
    expect(back.status).toBe('review');
    expect(back.retired).toBeUndefined();
    expect(back.memory).toEqual(old.memory);
    expect(back.retireIgnored).toBe(NOW + DAY);
    expect(back.due).toBeLessThanOrEqual(NOW + DAY);
  });
});

// ------------------------------------------------------------------ grammar patterns (SRS-27)

/** Tokens as the engine gives them (shapes recorded from the real engine with the packs). */
function tokens(line: string, words: { t: string; l?: string; p?: [string, string | null, string | null][] }[]): Token[] {
  const out: Token[] = [];
  let at = 0;
  for (const w of words) {
    const start = line.indexOf(w.t, at);
    if (start > at) out.push({ text: line.slice(at, start), start: at, end: start, isWord: false });
    out.push({ text: w.t, start, end: start + w.t.length, isWord: true, lemma: w.l, ...(w.p && { parts: w.p.map(([text, lemma, label]) => ({ text, ...(lemma && { lemma }), ...(label && { label }) })) }) });
    at = start + w.t.length;
  }
  if (at < line.length) out.push({ text: line.slice(at), start: at, end: line.length, isWord: false });
  return out;
}

describe('grammar patterns', () => {
  const tabete = '食べてしまった。';
  const tabeteTokens = tokens(tabete, [
    { t: '食べて', l: '食べる', p: [['食べ', '食べる', null], ['て', null, 'te-form']] },
    { t: 'しまった', l: 'しまう', p: [['しまっ', 'しまう', null], ['た', null, 'past']] },
  ]);

  it('Japanese: ～てしまう by its pieces, without the ending after it', () => {
    const pattern = patternFrom(tabeteTokens, tabete, 2, 7)!;
    expect(pattern).toEqual({ text: 'てしまった', units: ['#te-form', 'しまう'] });
    const wasure = '忘れてしまう';
    const later = tokens(wasure, [{ t: '忘れて', l: '忘れる', p: [['忘れ', '忘れる', null], ['て', null, 'te-form']] }, { t: 'しまう', l: 'しまう' }]);
    expect(findPattern(pattern, later)).toEqual([[2, 6]]);
    const furu = '雨が降っているかもしれない';
    const other = tokens(furu, [{ t: '雨', l: '雨' }, { t: 'が', l: 'が' }, { t: '降って', l: '降る', p: [['降っ', '降る', null], ['て', null, 'te-form']] }, { t: 'いる', l: 'いる' }, { t: 'かも', l: 'かも' }, { t: 'しれない', l: 'しれる', p: [['しれ', 'しれる', null], ['ない', null, 'negative']] }]);
    expect(findPattern(pattern, other)).toBeUndefined();
  });

  it('German: "es gibt" by lemma, found in "Es gab nichts", not in "Er hat es aufgegeben"', () => {
    const gibt = 'Es gibt keine Milch.';
    const pattern = patternFrom(tokens(gibt, [{ t: 'Es', l: 'es' }, { t: 'gibt', l: 'geben' }, { t: 'keine', l: 'kein' }, { t: 'Milch', l: 'Milch' }]), gibt, 0, 7)!;
    expect(pattern.units).toEqual(['es', 'geben']);
    const gab = 'Es gab nichts.';
    expect(findPattern(pattern, tokens(gab, [{ t: 'Es', l: 'es' }, { t: 'gab', l: 'geben' }, { t: 'nichts', l: 'nichts' }]))).toEqual([[0, 2], [3, 6]]);
    const hat = 'Er hat es aufgegeben.';
    expect(findPattern(pattern, tokens(hat, [{ t: 'Er', l: 'Er' }, { t: 'hat', l: 'haben' }, { t: 'es', l: 'es' }, { t: 'aufgegeben', l: 'aufgegeben' }]))).toBeUndefined();
    expect(patternCardId('de', pattern)).toBe('p:de:es geben');
  });

  it('Chinese: 把 with the verb a few words later', () => {
    const ba = '我把书放在桌子上。';
    const baTokens = tokens(ba, [{ t: '我', l: '我' }, { t: '把', l: '把' }, { t: '书', l: '书' }, { t: '放', l: '放' }, { t: '在', l: '在' }, { t: '桌子', l: '桌子' }, { t: '上', l: '上' }]);
    const pattern = patternFrom(baTokens, ba, 1, 2)!;
    expect(pattern.units).toEqual(['把']);
    expect(findPattern(pattern, baTokens)).toEqual([[1, 2]]);
    // The engine reads 他把门关了 with 把门 as one word, so the pattern is not found there (a known limit).
    const door = '他把门关了。';
    expect(findPattern(pattern, tokens(door, [{ t: '他', l: '他' }, { t: '把门', l: '把门' }, { t: '关', l: '关' }, { t: '了', l: '了' }]))).toBeUndefined();
  });

  it('needs at least one word in the span', () => {
    expect(patternFrom(tabeteTokens, tabete, 7, 8)).toBeUndefined();
  });

  it('finds the span the learner selected in the line', () => {
    expect(spanOf('es gibt, es gibt', 'es gibt', 9)).toEqual([9, 16]);
    expect(spanOf('es gibt, es gibt', 'es gibt')).toEqual([0, 7]);
    expect(spanOf('es gibt', 'nichts')).toBeUndefined();
    expect(spanOf('es gibt', '  ')).toBeUndefined();
  });
});

// ------------------------------------------------------------------ the scene opener (READ-22)

describe('opening a scene where it came from', () => {
  const getURL = (path: string) => `chrome-extension://this-install${path}`;
  const open = (site: string, url: string, over: Partial<Scene['source']> = {}) => sceneOpener({ source: { ...scene('x').source, site: site as Scene['source']['site'], url, ...over } }, getURL);

  it('a book opens at its paragraph, on this install', () => {
    expect(open('reader', 'moz-extension://another-install/reader.html?doc=d1&ch=2&b=14')).toEqual({ url: 'chrome-extension://this-install/reader.html?doc=d1&ch=2&b=14', kind: 'book' });
  });

  it('a manga volume opens at its page', () => {
    expect(open('manga', 'chrome-extension://old/manga.html?vol=v7&page=23')).toEqual({ url: 'chrome-extension://this-install/manga.html?vol=v7&page=23', kind: 'manga' });
  });

  it('a video opens a moment before the line', () => {
    expect(open('youtube', 'https://www.youtube.com/watch?v=abc')).toEqual({ url: 'https://www.youtube.com/watch?v=abc&t=9s', kind: 'video' });
    expect(open('netflix', 'https://www.netflix.com/watch/81?trackId=1')).toMatchObject({ url: 'https://www.netflix.com/watch/81?t=9', kind: 'video' });
  });

  it('other sites open through the moment page (W53), and a card without an address has nothing to open', () => {
    expect(open('web', 'https://example.org/clip')).toMatchObject({ url: expect.stringContaining('chrome-extension://this-install/'), kind: 'video' });
    expect(open('anki', '')).toBeUndefined();
  });
});

// ------------------------------------------------------------------ the monthly re-fit (SRS-02)

describe('re-fitting the memory curve', () => {
  const entry = (over: Partial<LanguageParameters> = {}): LanguageParameters => ({ active: true, parameters: [1, 2], at: NOW - 40 * DAY, reviews: 500, cards: 80, ...over });

  it('fits once there are enough reviews, then again after a month', () => {
    expect(wantsRefit(undefined, 399, NOW)).toBe(false);
    expect(wantsRefit(undefined, 400, NOW)).toBe(true);
    expect(wantsRefit(entry({ at: NOW - 10 * DAY }), 900, NOW)).toBe(false);
    expect(wantsRefit(entry(), 900, NOW)).toBe(true);
  });

  it('a fit that found nothing better also waits a month', () => {
    expect(wantsRefit(entry({ checked: NOW - 5 * DAY }), 900, NOW)).toBe(false);
    expect(wantsRefit(entry({ checked: NOW - 31 * DAY }), 900, NOW)).toBe(true);
  });

  it('not after the learner went back to the standard curve', () => {
    expect(wantsRefit(entry({ declined: true, active: false }), 900, NOW)).toBe(false);
  });
});

describe('the optimiser input from the review log', () => {
  const entry = (cardId: string, at: number, rating: 'again' | 'good', first: boolean) => ({ cardId, at, rating, before: { memory: first ? undefined : mem(1, 1) } }) as unknown as ReviewLogEntry;

  it('one history per card from its first answer; cards whose first answer is missing are left out', () => {
    const log = [entry('a', 3, 'good', false), entry('a', 1, 'again', true), entry('a', 2, 'good', false), entry('b', 5, 'good', false), entry('c', 4, 'good', true)];
    const found = histories(log);
    expect(found.histories).toEqual([{ reviews: [{ at: 1, rating: 'again' }, { at: 2, rating: 'good' }, { at: 3, rating: 'good' }] }, { reviews: [{ at: 4, rating: 'good' }] }]);
    // The optimiser learns from answers after a card's first one.
    expect(found.reviews).toBe(2);
  });
});
