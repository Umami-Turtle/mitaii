import { describe, expect, it } from 'vitest';
import { contrast, count, drillItems, hardest, moraeOf, nextItem, pitchChoices, pitchShape, type DrillStats } from './tone-drill.ts';

const seeded = (seed: number) => () => ((seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648);

describe('the words of the tone and pitch drills', () => {
  it('cover every tone and every pair but 3–3, which is said 2–3', () => {
    expect([...new Set(drillItems('tone').map((i) => i.pattern))].sort()).toEqual(['1', '2', '3', '4']);
    const pairs = new Set(drillItems('pair').map((i) => i.pattern));
    expect(pairs.size).toBe(19);
    expect(pairs.has('33')).toBe(false);
  });
  it('are said by many people, each with an open licence', () => {
    const items = [...drillItems('tone'), ...drillItems('pair')];
    expect(new Set(items.map((i) => i.speaker)).size).toBeGreaterThanOrEqual(8);
    for (const i of [...items, ...drillItems('pitch')]) expect(i.license).toMatch(/^CC(0| BY(-SA)? 4\.0)$/);
  });
  it('point at the recording on Commons', () => {
    const [i] = drillItems('pair').filter((x) => x.word === '公司');
    expect(i!.url).toMatch(/^https:\/\/upload\.wikimedia\.org\/wikipedia\/commons\/[0-9a-f]\/[0-9a-f]{2}\/LL-Q9192_%28cmn%29-.+\.wav$/);
  });
  it('give Japanese words an accent their length allows', () => {
    for (const i of drillItems('pitch')) expect(pitchChoices(moraeOf(i.reading).length), i.word).toContain(i.pattern);
  });
});

describe('Japanese pitch', () => {
  it('counts morae, not letters', () => {
    expect(moraeOf('きょう')).toEqual(['きょ', 'う']);
    expect(moraeOf('がっこう')).toHaveLength(4);
  });
  it('draws each pattern', () => {
    expect(pitchShape('3:0')).toEqual([false, true, true]);
    expect(pitchShape('3:1')).toEqual([true, false, false]);
    expect(pitchShape('4:3')).toEqual([false, true, true, false]);
  });
});

describe('what comes next', () => {
  const items = drillItems('pair');
  it('asks for a pattern often missed more than for one always heard', () => {
    const stats: DrillStats = Object.fromEntries([...new Set(items.map((i) => i.pattern))].map((p) => [p, p === '23' ? [1, 9] : [10, 0]]));
    const random = seeded(7);
    const seen = Array.from({ length: 300 }, () => nextItem(items, stats, [], random)!.pattern);
    const share = seen.filter((p) => p === '23').length / seen.length;
    expect(share).toBeGreaterThan(0.12);
    expect(new Set(seen).size).toBeGreaterThan(12);
  });
  it('does not repeat the last words', () => {
    const recent = items.slice(0, 8).map((i) => i.word);
    const random = seeded(3);
    for (let n = 0; n < 100; n++) expect(recent).not.toContain(nextItem(items, {}, recent, random)!.word);
  });
  it('plays the pattern taken for it, by the same person when they said one', () => {
    const than = items.find((i) => i.pattern === '24')!;
    const other = contrast(items, '42', than)!;
    expect(other.pattern).toBe('42');
    if (items.some((i) => i.pattern === '42' && i.speaker === than.speaker)) expect(other.speaker).toBe(than.speaker);
  });
  it('names the hardest patterns, and lets old misses fade', () => {
    let stats: DrillStats = {};
    for (let i = 0; i < 4; i++) stats = count(count(stats, '23', false), '11', true);
    expect(hardest(stats)).toEqual(['23']);
    for (let i = 0; i < 40; i++) stats = count(stats, '23', true);
    expect(hardest(stats)).toEqual([]);
  });
});
