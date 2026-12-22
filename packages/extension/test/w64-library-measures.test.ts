/** W64: speech rate (LISTEN-07), words until ready (DISC-15), what is understood on re-watching (DISC-11), the level estimate (DISC-16). */
import { describe, expect, it } from 'vitest';
import type { KnowledgeRecord } from '@mitaii/engine/view';
import { labelAtPace, lineRate, MIN_LINES, paceOf, titleRate } from '../lib/library/pace.ts';
import { firstWatching, understoodSince, wordsToReady } from '../lib/library/nearness.ts';
import { estimateLevel } from '../lib/library/level.ts';
import { LEVELS, levelSeedRank } from '../lib/onboarding/levels.ts';

const DAY = 86_400_000;
const line = (text: string, ms: number, at = 0) => ({ text, startMs: at, endMs: at + ms });
type Rec = Pick<KnowledgeRecord, 'state' | 'change'>;
const recordsOf = (r: Record<string, Rec>) => (key: string) => r[key];

describe('speech rate', () => {
  it('counts words a minute, and characters where words are not written apart', () => {
    expect(lineRate(line('Ich habe heute leider keine Zeit.', 2000), 'de')).toBe(180);
    expect(lineRate(line('今日は時間がない。', 2000), 'ja')).toBe(240);
    expect(lineRate(line("C'est l'heure de partir", 2000), 'fr')).toBe(120);
  });
  it('leaves out sound notes, speaker names and lines too short to tell', () => {
    expect(lineRate(line('(Tür knallt) Ich habe keine Zeit.', 2000), 'de')).toBe(120);
    expect(lineRate(line('ANNA: Ich habe keine Zeit.', 2000), 'de')).toBe(120);
    expect(lineRate(line('Ja, genau.', 2000), 'de')).toBeUndefined();
    expect(lineRate(line('Ich habe heute keine Zeit.', 500), 'de')).toBeUndefined();
    expect(lineRate({ text: 'Ich habe heute keine Zeit.' }, 'de')).toBeUndefined();
  });
  it('takes the middle line of a title, and says nothing about a few lines', () => {
    const usual = Array.from({ length: MIN_LINES }, (_, i) => line('Ich habe heute leider keine Zeit.', 2000, i * 3000));
    expect(titleRate(usual, 'de')).toEqual({ perMinute: 180, unit: 'words' });
    expect(titleRate([...usual, line('Und dann ist er einfach so weggegangen.', 1000)], 'de')?.perMinute).toBe(180);
    expect(titleRate(usual.slice(1), 'de')).toBeUndefined();
  });
  it('calls a title fast only against enough of the learner’s own', () => {
    expect(paceOf(200, [150, 160, 170])).toBe('fast');
    expect(paceOf(120, [150, 160, 170])).toBe('slow');
    expect(paceOf(170, [150, 160, 170])).toBeUndefined();
    expect(paceOf(300, [150, 160])).toBeUndefined();
  });
  it('moves only a comfortable title, by one step', () => {
    expect(labelAtPace('comfortable', 'fast')).toBe('stretch');
    expect(labelAtPace('stretch', 'fast')).toBe('stretch');
    expect(labelAtPace('hard', 'slow')).toBe('hard');
    expect(labelAtPace('comfortable', undefined)).toBe('comfortable');
    expect(labelAtPace(undefined, 'fast')).toBeUndefined();
  });
});

describe('words until a title is ready', () => {
  const counts = new Map([['a', 80], ['b', 10], ['c', 5], ['d', 3], ['e', 2], ['Berlin', 50]]);
  it('counts the most frequent unknown words first, up to 95 %', () => {
    expect(wordsToReady(counts, new Set(['Berlin']), recordsOf({ a: { state: 'known' } }))).toBe(2);
    expect(wordsToReady(counts, new Set(['Berlin']), recordsOf({ a: { state: 'known' }, b: { state: 'known' }, c: { state: 'known' } }))).toBe(0);
  });
  it('says nothing about a few words', () => {
    expect(wordsToReady(new Map([['a', 5]]), new Set(), recordsOf({}))).toBeUndefined();
  });
});

describe('watching again', () => {
  const HOUR = 3600_000;
  it('is a second watching on another day, not the rest of the first', () => {
    expect(firstWatching([{ startedAt: 10 * DAY, watchedMs: HOUR }, { startedAt: DAY, watchedMs: HOUR }], HOUR)).toBe(DAY);
    expect(firstWatching([{ startedAt: 2 * DAY, watchedMs: HOUR / 2 }, { startedAt: DAY, watchedMs: HOUR / 2 }], HOUR)).toBeUndefined();
    expect(firstWatching([{ startedAt: DAY + HOUR, watchedMs: HOUR }, { startedAt: DAY, watchedMs: HOUR }], HOUR)).toBeUndefined();
    expect(firstWatching([{ startedAt: DAY, watchedMs: 3 * HOUR }], HOUR)).toBeUndefined();
  });
  const learned = (at: number): Rec => ({ state: 'known', change: { at, from: 'lookedUp', cause: 'mark' } as KnowledgeRecord['change'] });
  const units = Array.from({ length: 5 }, (_, at) => ({ at, text: `${at}` }));
  it('lists the lines that are all known now and were not then', () => {
    const index = { units, auto: ['Anna'], counts: { der: 3, hund: 2, schläft: 1, leider: 1, Anna: 1 }, places: { der: [0, 1, 2], hund: [0, 3], schläft: [1], leider: [2], Anna: [1] } };
    const records = recordsOf({ der: { state: 'known' }, hund: learned(5 * DAY), schläft: learned(DAY) });
    // 0: hund is new; 1: known already then; 2: leider is unknown still; 3: one word only.
    expect(understoodSince(index, records, 2 * DAY)).toEqual([0]);
  });
  it('claims no line past the last kept place of a word that is not known', () => {
    const index = { units, auto: [], counts: { doch: 90, hund: 2, der: 2 }, places: { doch: [0, 1], hund: [0, 3], der: [0, 3] } };
    expect(understoodSince(index, recordsOf({ hund: learned(5 * DAY), der: { state: 'known' } }), 2 * DAY)).toEqual([]);
  });
});

describe('the level estimate', () => {
  it('gives back the level chosen in the welcome steps', () => {
    for (const lang of ['de', 'ja', 'zh', 'ko'])
      for (const level of LEVELS[lang]!.levels) expect(estimateLevel(lang, levelSeedRank(level))?.level?.words, `${lang} ${level.name}`).toBe(LEVELS[lang]!.levels.findLast((l) => levelSeedRank(l) === levelSeedRank(level))!.words);
  });
  it('says what is missing to the next one, also below the first', () => {
    expect(estimateLevel('de', 100)).toEqual({ scale: 'cefr', known: 100, next: { name: 'A1', words: 650, missing: 420 } });
    expect(estimateLevel('de', 9000)?.next).toBeUndefined();
  });
  it('has nothing to say without levels or without words', () => {
    expect(estimateLevel('lo', 500)).toBeUndefined();
    expect(estimateLevel('de', 0)).toBeUndefined();
  });
});
