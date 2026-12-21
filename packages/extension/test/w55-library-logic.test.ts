/**
 * W55, the pure parts: difficulty labels (DISC-02), the time log (DISC-13) and goals (DISC-14), series
 * word lists and shares over time (DISC-05, DISC-10), the corpus index and its search (DISC-08, DICT-08,
 * DICT-11), and dictation answers (LISTEN-03).
 */
import { describe, expect, it, vi } from 'vitest';
import type { KnowledgeRecord, Token } from '@mitaii/engine/view';
import type { Goal } from '../lib/library/goals.ts';

vi.mock('wxt/browser', () => ({ browser: {} }));

const { labelOf, labelFor, wordsToNextBand, COMFORTABLE_AT, STRETCH_AT } = await import('../lib/library/difficulty.ts');
const { addTime, cleanTimeLog, cleanEntry, emptyTimeLog, minutesByDay, totalsOver, listeningMinutes, MAX_REPORT_MS } = await import('../lib/library/timelog.ts');
const { cleanGoal, minutesProgress, finishProgress, cardsProgress, weekDays } = await import('../lib/library/goals.ts');
const { coverageOf, coverageOver, unknownWords, stateAt } = await import('../lib/library/words.ts');
const { buildIndex, searchIndexes, wordCount, ownExamples, seriesSources, mergeCounts, patternOf, fold, textFingerprint, bookUnit, unitPlace } = await import('../lib/library/corpus.ts');
const { compareDictation, compareGap, gapWord } = await import('../lib/library/dictation.ts');
const { dayOf } = await import('../lib/knowledge/history.ts');

const DAY = 86_400_000;
const MIN = 60_000;

describe('difficulty labels (DISC-02)', () => {
  it('uses the 98 % and 90 % coverage marks, as the popup and the reader do', () => {
    expect(COMFORTABLE_AT).toBe(0.98);
    expect(STRETCH_AT).toBe(0.9);
    expect(labelOf(0.99)).toBe('comfortable');
    expect(labelOf(0.98)).toBe('comfortable');
    expect(labelOf(0.97)).toBe('stretch');
    expect(labelOf(0.9)).toBe('stretch');
    expect(labelOf(0.89)).toBe('hard');
  });

  it('says nothing about too little text, and how far the next band is', () => {
    expect(labelFor({ total: 10, known: 10 })).toBeUndefined();
    expect(labelFor({ total: 200, known: 176 })).toBe('hard');
    expect(wordsToNextBand({ total: 200, known: 176 })).toEqual({ label: 'stretch', words: 4 });
    expect(wordsToNextBand({ total: 200, known: 192 })).toEqual({ label: 'comfortable', words: 4 });
    expect(wordsToNextBand({ total: 200, known: 199 })).toBeUndefined();
  });
});

describe('the time log (DISC-13)', () => {
  const at = new Date(2026, 11, 14, 10).getTime(); // a Monday
  it('adds reading and manga time per day and source, at most five minutes a report', () => {
    const log = emptyTimeLog();
    addTime(log, 'read', 'de', 2 * MIN, at, 'reader:a');
    addTime(log, 'read', 'de', 60 * MIN, at, 'reader:a');
    addTime(log, 'manga', 'ja', 3 * MIN, at + DAY, 'manga:v');
    addTime(log, 'watch', 'de', 3 * MIN, at); // watching is the history's, not the log's
    expect(log.days.de![dayOf(at)]).toEqual({ read: 2 * MIN + MAX_REPORT_MS });
    expect(log.sources).toEqual({ 'reader:a': 2 * MIN + MAX_REPORT_MS, 'manga:v': 3 * MIN });
    expect(log.days.ja![dayOf(at + DAY)]).toEqual({ manga: 3 * MIN });
  });

  it('joins watching, reading, manga and manual entries by day', () => {
    const log = emptyTimeLog();
    addTime(log, 'read', 'de', 4 * MIN, at);
    log.manual.push(cleanEntry({ lang: 'de', day: dayOf(at), minutes: 30, kind: 'listen', note: 'Podcast' })!);
    log.manual.push(cleanEntry({ lang: 'ja', day: dayOf(at), minutes: 20, kind: 'class' })!);
    const watch = { de: { [dayOf(at)]: 10 * MIN, [dayOf(at - DAY)]: 5 * MIN } };
    const de = minutesByDay(log, watch, 'de');
    expect(de.get(dayOf(at))).toEqual({ watch: 10, read: 4, listen: 30 });
    expect(minutesByDay(log, watch).get(dayOf(at))).toEqual({ watch: 10, read: 4, listen: 30, class: 20 });
    expect(totalsOver(de, [dayOf(at), dayOf(at - DAY)]).minutes).toBe(49);
    expect(listeningMinutes(de)).toBe(45);
  });

  it('checks what is stored and sent', () => {
    expect(cleanEntry({ lang: 'de', day: '2026-12-01', minutes: 0 })).toBeUndefined();
    expect(cleanEntry({ lang: 'de', day: 'yesterday', minutes: 5 })).toBeUndefined();
    expect(cleanEntry({ lang: 'de', day: '2026-12-01', minutes: 5000, kind: 'nonsense' })).toMatchObject({ minutes: 1440, kind: 'other' });
    const log = cleanTimeLog({ days: { de: { '2026-12-01': { read: 5, bogus: 3 }, nope: { read: 1 } } }, sources: { x: -1, y: 4 }, manual: [{ lang: 'de' }] });
    expect(log).toEqual({ days: { de: { '2026-12-01': { read: 5 } } }, sources: { y: 4 }, manual: [] });
  });
});

describe('goals, weekly and forgiving (DISC-14)', () => {
  const monday = new Date(2026, 11, 14, 9).getTime();
  const thursday = monday + 3 * DAY;

  it('a minutes-a-day goal counts the week, so a missed day can be made up', () => {
    const goal = cleanGoal({ kind: 'minutes', lang: 'de', perDay: 10, created: monday - 21 * DAY }) as Extract<Goal, { kind: 'minutes' }>;
    expect(goal).toMatchObject({ kind: 'minutes', perDay: 10 });
    const byDay = new Map([
      [dayOf(monday), { watch: 40 }],
      [dayOf(monday + DAY), { read: 0 }],
      [dayOf(monday + 2 * DAY), { listen: 35 }],
      // last week: 70 minutes on one day meets 7 × 10.
      [dayOf(monday - 3 * DAY), { watch: 70 }],
    ]);
    const p = minutesProgress(goal, byDay, thursday);
    expect(p.weekTarget).toBe(70);
    expect(p.week).toMatchObject({ minutes: 75, met: true, daysWithTime: 2 });
    expect(p.days).toHaveLength(7);
    expect(p.days.filter((d) => d.future)).toHaveLength(3);
    expect(p.past).toHaveLength(3);
    expect(p.past.at(-1)).toMatchObject({ minutes: 70, met: true });
    expect(p.metWeeks).toBe(1);
  });

  it('a book by a date: pages a day to get there, and a passed date is no failure', () => {
    const goal = cleanGoal({ kind: 'finish', lang: 'de', source: 'reader:a', title: 'Momo', by: dayOf(monday + 9 * DAY) }) as Extract<Goal, { kind: 'finish' }>;
    const p = finishProgress(goal, 0.4, 200, monday);
    expect(p).toMatchObject({ daysLeft: 9, pagesLeft: 120, perDay: 12, finished: false, passed: false });
    expect(finishProgress(goal, 0.4, 200, monday + 12 * DAY)).toMatchObject({ passed: true, perDay: 0 });
    expect(finishProgress(goal, 1, 200, monday + 12 * DAY)).toMatchObject({ finished: true, passed: false });
    expect(cleanGoal({ kind: 'finish', lang: 'de', source: 'x', by: 'soon' })).toBeUndefined();
  });

  it('cards a week counts new cards by week', () => {
    const goal = cleanGoal({ kind: 'cards', lang: 'de', perWeek: 3, created: monday - 7 * DAY }) as Extract<Goal, { kind: 'cards' }>;
    const p = cardsProgress(goal, [monday + 1, monday + DAY, monday - 2 * DAY, monday - 3 * DAY, monday - 4 * DAY], thursday);
    expect(p.week).toBe(2);
    expect(p.past).toEqual([expect.objectContaining({ cards: 3, met: true })]);
    expect(p.metWeeks).toBe(1);
    expect(weekDays(thursday)[0]).toBe(dayOf(monday));
  });
});

describe('series words and shares (DISC-05, DISC-10, DISC-02)', () => {
  const rec = (state: KnowledgeRecord['state'], change?: KnowledgeRecord['change']) => ({ state, change });
  const counts = new Map([
    ['der', 50],
    ['hund', 10],
    ['katze', 6],
    ['maus', 3],
    ['anna', 5],
    ['äh', 4],
    ['lernen', 2],
  ]);
  const auto = new Set(['anna']);
  const records: Record<string, ReturnType<typeof rec>> = {
    der: rec('known'),
    hund: rec('seen'),
    katze: rec('known', { cause: 'mark', at: 1000, from: 'new' }),
    äh: rec('ignored'),
    lernen: rec('learning'),
  };
  const recordOf = (k: string) => records[k] as never;

  it('leaves out ignored words and names, and counts only known words as known', () => {
    expect(coverageOf(counts, auto, recordOf)).toEqual({ total: 71, known: 56 });
  });

  it('ranks the unknown words by how much of the unknown text they make up', () => {
    const list = unknownWords(counts, auto, recordOf);
    expect(list.unknown).toBe(15);
    expect(list.distinct).toBe(3);
    // "lernen" has a card: not offered again, but it is still unknown text.
    expect(list.words.map((w) => w.key)).toEqual(['hund', 'maus']);
    expect(list.words[0]!.share).toBeCloseTo(10 / 15);
    expect(list.covered).toBeCloseTo(13 / 15);
  });

  it('works out the share as it was at the end of past weeks', () => {
    expect(stateAt(records.katze as never, 500)).toBe('new');
    expect(stateAt(records.katze as never, 2000)).toBe('known');
    const [before, after] = coverageOver(counts, auto, recordOf, [500, 2000]);
    expect(before).toEqual({ total: 71, known: 50 });
    expect(after).toEqual({ total: 71, known: 56 });
  });
});

const tok = (text: string, start: number, key?: string, extra: Partial<Token> = {}): Token => ({ text, start, end: start + text.length, isWord: Boolean(key), itemKey: key, lemma: key, ...extra }) as Token;
/** A toy analyser: words split at spaces, the key the lower-cased word; "Anna" a name. */
async function analyze(_lang: string, lines: string[]) {
  const tokens = lines.map((line) => [...line.matchAll(/\p{L}+/gu)].map((m) => tok(m[0], m.index!, m[0].toLowerCase())));
  return { tokens, classes: tokens.map((line) => line.map((t) => (t.text === 'Anna' ? 'name' : null))) };
}

describe('the corpus index and its search (DISC-08, DICT-08, DICT-11)', () => {
  const meta = (id: string, series: string, at: number, kind: 'episode' | 'subtitles' | 'book' = 'episode', episode?: number) => ({ id, kind, lang: 'de', title: id, series, seriesTitle: series.toUpperCase(), at, fingerprint: 'x', ...(episode != null && { episode }) });
  it('counts words, keeps their places, and leaves names out', async () => {
    const index = await buildIndex({ ...meta('ep:1', 'dark', 1), units: [{ at: 0, text: 'Anna geht nach Hause' }, { at: 1, text: 'Der Hund geht' }, { at: 2, text: '' }] }, analyze);
    expect(index.counts).toEqual({ anna: 1, geht: 2, nach: 1, hause: 1, der: 1, hund: 1 });
    expect(index.places.geht).toEqual([0, 1]);
    expect(index.auto).toEqual(['anna']);
    expect(index.tokens).toBe(7);
    expect(textFingerprint('de', ['a', 'b'])).not.toBe(textFingerprint('de', ['a', 'c']));
  });

  it('finds a word in every form it was analysed as, text and patterns', async () => {
    const a = await buildIndex({ ...meta('ep:1', 'dark', 2), units: [{ at: 0, text: 'Der Hund geht.' }, { at: 1, text: 'Die Katze schläft' }] }, analyze);
    const b = await buildIndex({ ...meta('reader:b', 'reader:b', 1, 'book'), units: [{ at: bookUnit(2, 5), text: 'Ein Hund bellt' }] }, analyze);
    expect(searchIndexes([a, b], { keys: ['hund'] }).hits).toEqual([{ source: 'ep:1', unit: 0 }, { source: 'reader:b', unit: 0 }]);
    expect(searchIndexes([a, b], { text: 'SCHLAFT' }).hits).toEqual([{ source: 'ep:1', unit: 1 }]);
    expect(searchIndexes([a, b], { text: 'h*nd' }).total).toBe(2);
    expect(patternOf('k?tze')!.test('katze')).toBe(true);
    expect(fold('Schläft')).toBe('schlaft');
    expect(unitPlace('book', b.units[0]!.at)).toEqual({ chapter: 2, block: 5 });
  });

  it('counts a word in the library and its series, and picks the learner’s own examples', async () => {
    const e1 = await buildIndex({ ...meta('ep:1', 'dark', 1, 'episode', 1), units: [{ at: 0, text: 'Der Hund' }, { at: 1, text: 'Hund Hund' }] }, analyze);
    const e2 = await buildIndex({ ...meta('ep:2', 'dark', 3, 'episode', 2), units: [{ at: 0, text: 'Ein Hund' }] }, analyze);
    const s2 = await buildIndex({ ...meta('sub:2', 'dark', 4, 'subtitles', 2), units: [{ at: 0, text: 'Ein Hund' }] }, analyze);
    const other = await buildIndex({ ...meta('ep:9', 'other', 5), units: [{ at: 0, text: 'Mein Hund' }] }, analyze);
    expect(wordCount([e1, e2, other], 'hund', 'dark')).toEqual({ total: 5, sources: 3, series: { id: 'dark', title: 'DARK', count: 4 } });
    const ex = ownExamples([e1, e2, other], 'hund', { series: 'dark', except: { source: 'ep:2', text: 'Ein Hund' } });
    expect(ex).toEqual([{ source: 'ep:1', unit: 0 }, { source: 'ep:9', unit: 0 }]);
    // An episode watched wins over the subtitle file kept for it.
    expect(seriesSources([e1, e2, s2, other], 'dark').map((i) => i.id)).toEqual(['ep:1', 'ep:2']);
    expect(mergeCounts([e1, e2]).counts.get('hund')).toBe(4);
  });
});

describe('dictation (LISTEN-03)', () => {
  const line = 'Ich gehe heute nach Hause.';
  const tokens = [tok('Ich', 0, 'ich'), tok('gehe', 4, 'gehen'), tok('heute', 9, 'heute'), tok('nach', 15, 'nach'), tok('Hause', 20, 'haus')];

  it('forgives case, punctuation and a slip, and names the words missed', () => {
    const right = compareDictation('ich gehe heute nach hause', line, 'de', tokens);
    expect(right.verdict).toBe('right');
    expect(right.score).toBe(1);
    const slip = compareDictation('Ich gee heute Hause', line, 'de', tokens);
    expect(slip.words.map((w) => w.verdict)).toEqual(['right', 'close', 'right', 'missed', 'right']);
    expect(slip.words.filter((w) => w.verdict === 'missed').map((w) => w.key)).toEqual(['nach']);
    expect(slip.verdict).toBe('close');
    expect(compareDictation('', line, 'de', tokens).verdict).toBe('wrong');
    expect(compareDictation('ich gehe heute morgen nach hause', line, 'de', tokens).extra).toEqual(['morgen']);
  });

  it('takes Japanese in kana or kanji, and Chinese in characters or pinyin', () => {
    const ja = '明日行きます';
    const jt = [tok('明日', 0, '明日', { reading: 'アシタ' }), tok('行き', 2, '行く', { reading: 'イキ' }), tok('ます', 4, 'ます', { reading: 'マス' })];
    expect(compareDictation('明日行きます', ja, 'ja', jt).verdict).toBe('right');
    expect(compareDictation('あしたいきます', ja, 'ja', jt).verdict).toBe('right');
    expect(compareDictation('ashita ikimasu', ja, 'ja', jt).verdict).toBe('right');
    expect(compareDictation('明日ます', ja, 'ja', jt).words.map((w) => w.verdict)).toEqual(['right', 'missed', 'right']);
    const zh = '我们走吧';
    const zt = [tok('我们', 0, '我们', { reading: 'wo3 men5' }), tok('走', 2, '走', { reading: 'zou3' }), tok('吧', 3, '吧', { reading: 'ba5' })];
    expect(compareDictation('我们走吧', zh, 'zh', zt).verdict).toBe('right');
    expect(compareDictation('women zou ba', zh, 'zh', zt).verdict).toBe('right');
  });

  it('fills a gap with the least known word', () => {
    expect(compareGap('Hause', { text: 'Hause', lemma: 'Haus' }, 'de')).toBe('right');
    expect(compareGap('haus', { text: 'Hause', lemma: 'Haus' }, 'de')).toBe('right');
    expect(compareGap('Hase', { text: 'Hause' }, 'de')).toBe('close');
    const states: Record<string, string> = { ich: 'known', gehen: 'known', heute: 'learning', nach: 'known', haus: 'seen' };
    expect(gapWord(line, tokens, (k) => states[k])).toBe(4);
  });
});
