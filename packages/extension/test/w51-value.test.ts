/**
 * W51: the value score and suggestions after an episode (MINE-13, MINE-14), what the after-watching page
 * sends to make cards in one go (MINE-18), and the cards for every lookup (MINE-22).
 */
import type { Token } from '@mitaii/engine/view';
import { describe, expect, it } from 'vitest';
import { lookupItems } from '../lib/mining/auto.ts';
import { bulkItems, loadEpisodeView } from '../lib/mining/episode-view.ts';
import type { EpisodeRecord } from '../lib/mining/episode.ts';
import { commonOf, countWords, learnableOf, recursOf, suggestWords, valueScore, type WordFacts } from '../lib/mining/value.ts';

/** Tokens of a German line: every word an item `lemma|pos`. */
function line(text: string, extra: Record<string, Partial<Token>> = {}): Token[] {
  return [...text.matchAll(/[\p{L}\p{N}]+/gu)].map((m) => {
    const word = m[0];
    return { text: word, start: m.index!, end: m.index! + word.length, isWord: true, lemma: word.toLowerCase(), itemKey: `${word.toLowerCase()}|x`, entryIds: [word.length * 7], ...extra[word] };
  });
}

describe('the value score (MINE-14)', () => {
  it('weighs frequency: the most common words count fully, rare and unranked ones little', () => {
    expect(commonOf(1)).toBe(1);
    expect(commonOf(1000)).toBeCloseTo(0.55, 2);
    expect(commonOf(10_000)).toBeCloseTo(0.35, 2);
    expect(commonOf(undefined)).toBe(0.1);
    expect(commonOf(10_000_000)).toBe(0.1);
    expect(commonOf(100)).toBeGreaterThan(commonOf(1000));
  });

  it('weighs recurrence here, in the series and in what was watched before', () => {
    expect(recursOf(1, 0, 0)).toBeCloseTo(0.283, 3);
    expect(recursOf(5, 0, 0)).toBeGreaterThan(recursOf(2, 0, 0));
    expect(recursOf(1, 4, 0)).toBeGreaterThan(recursOf(1, 0, 0));
    expect(recursOf(1, 0, 1000)).toBe(recursOf(1, 0, 30));
    expect(recursOf(50, 50, 30)).toBeLessThanOrEqual(1);
  });

  it('weighs learnability: met before and looked up help, long words and hard scenes cost', () => {
    expect(learnableOf({ metBefore: false, lookedUp: false, long: false, hardScene: false })).toBe(0.7);
    expect(learnableOf({ metBefore: true, lookedUp: true, long: false, hardScene: false })).toBe(1);
    expect(learnableOf({ metBefore: false, lookedUp: false, long: true, hardScene: true })).toBeCloseTo(0.7 * 0.85 * 0.9, 2);
    expect(valueScore({ common: 1, recurs: 1, learnable: 1 })).toBe(100);
    expect(valueScore({ common: 0.5, recurs: 0.5, learnable: 0.8 })).toBe(20);
  });
});

describe('suggestions after an episode (MINE-13)', () => {
  const tokens = [
    line('Der Hund läuft schnell nach Hause'),
    line('Mein Hund ist müde'),
    line('Der Hund schläft jetzt'),
    line('Ein Ornithopter fliegt vorbei'),
    line('Anna sagt 42', { Anna: { pos: 'proper noun' } }),
    line('Kennst du den Hund und die Katze im Garten heute Abend noch nicht'),
  ];
  const states = { 'der|x': 'known', 'mein|x': 'known', 'ist|x': 'known', 'ein|x': 'known', 'du|x': 'known', 'katze|x': 'ignored' } as const;
  const facts: Record<string, WordFacts> = {
    'hund|x': { rank: 800 },
    'läuft|x': { rank: 1500 },
    'müde|x': { rank: 2500, hasCard: true },
    'ornithopter|x': {},
    'schläft|x': { rank: 3000, lookedUpBefore: true },
  };

  const suggestions = suggestWords({ lang: 'de', tokens, states, facts, seriesCounts: { 'hund|x': 3 }, lookups: [{ line: 3, key: 'fliegt|x' }], withMoment: new Set([1]) });
  const byKey = new Map(suggestions.map((s) => [s.key, s]));

  it('leaves out known and ignored words, words with a card, names and numbers', () => {
    for (const key of ['der|x', 'mein|x', 'katze|x', 'müde|x', 'anna|x', '42|x']) expect(byKey.has(key), key).toBe(false);
  });

  it('ranks a common recurring word first, with its counts and best scene', () => {
    const hund = suggestions[0]!;
    expect(hund.key).toBe('hund|x');
    expect(hund.count).toBe(4);
    expect(hund.seriesCount).toBe(3);
    expect(hund.lines).toEqual([0, 1, 2, 5]);
    // Line 1 keeps its picture and sound, and is short with known words around: the best scene.
    expect(hund.bestLine).toBe(1);
    expect(tokens[1]![hund.bestToken]!.text).toBe('Hund');
    expect(hund.score).toBe(valueScore(hund.parts));
  });

  it('calls rare one-off words fine to skip, after the rest, unless looked up', () => {
    expect(byKey.get('ornithopter|x')!.skip).toBe(true);
    expect(byKey.get('fliegt|x')!.skip).toBe(false);
    expect(byKey.get('fliegt|x')!.lookedUp).toBe(true);
    const firstSkip = suggestions.findIndex((s) => s.skip);
    expect(suggestions.slice(firstSkip).every((s) => s.skip)).toBe(true);
    expect(byKey.get('schläft|x')!.parts.learnable).toBeGreaterThan(byKey.get('läuft|x')!.parts.learnable);
  });

  it('counts words for the series', () => {
    expect(countWords([line('Hund Hund Katze'), undefined])).toEqual({ 'hund|x': 2, 'katze|x': 1 });
  });

  it('turns ticked words and lines into one batch: words at their best scene, then lines in order', () => {
    const items = bulkItems({ tokens, suggestions }, new Set(['hund|x', 'ornithopter|x']), new Set([4, 0]));
    expect(items).toEqual([
      { kind: 'word', line: 1, itemKey: 'hund|x', headword: 'hund', entryId: 28, marks: [[5, 9]] },
      { kind: 'word', line: 3, itemKey: 'ornithopter|x', headword: 'ornithopter', entryId: 77, marks: [[4, 15]] },
      { kind: 'sentence', line: 0 },
      { kind: 'sentence', line: 4 },
    ]);
  });
});

describe('the after-watching page’s data', () => {
  it('analyses the lines, adds ranks and facts and the series, and leaves names out', async () => {
    const episode: EpisodeRecord = {
      id: 'w1',
      lang: 'de',
      source: { site: 'youtube', id: 'v', title: 'Folge 2', url: 'https://example.test/v' },
      startedAt: 1,
      savedAt: 2,
      lines: [
        { text: 'Der Hund bellt', startMs: 0, endMs: 1000 },
        { text: 'Anna ruft den Hund', startMs: 1000, endMs: 2000 },
      ],
      lookups: [],
    };
    const asked: string[] = [];
    const view = await loadEpisodeView('w1', {
      analyze: async (_lang, lines) => ({
        lines: lines.map((l) => line(l)),
        // The engine classes Anna as a name.
        classes: lines.map((l) => line(l).map((t) => (t.text === 'Anna' ? 'name' : null))),
        states: { 'der|x': 'known', 'den|x': 'known' },
      }),
      entries: async (_lang, ids) => ids.map((id) => ({ id, freq: id === 28 ? 900 : undefined }) as never),
      call: async <T,>(message: { type: string }) => {
        asked.push(message.type);
        if (message.type === 'mining:episode') return { episode, moments: [1], autoMine: false } as T;
        if (message.type === 'mining:wordFacts') return { 'bellt|x': { watched: 3 } } as T;
        if (message.type === 'mining:seriesLines') return ['Der Hund schläft'] as T;
        throw new Error(message.type);
      },
    });
    expect(asked).toEqual(['mining:episode', 'mining:wordFacts', 'mining:seriesLines', 'library:planned']); // W73 (MINE-27)
    // Hund and ruft share the entry with a rank (id 28); bellt has none and comes once: fine to skip.
    expect(view!.suggestions.map((s) => [s.key, s.skip])).toEqual([
      ['hund|x', false],
      ['ruft|x', false],
      ['bellt|x', true],
    ]);
    // Watched before: bellt counts as met before.
    expect(view!.suggestions[2]!.parts.learnable).toBe(0.9);
    // Line 1 keeps its picture and sound: the best scene.
    expect(view!.suggestions[0]).toMatchObject({ rank: 900, count: 2, seriesCount: 1, bestLine: 1 });
    expect(view!.suggestions.some((s) => s.key === 'anna|x')).toBe(false);
  });

  it('says when the episode is no longer kept', async () => {
    expect(await loadEpisodeView('gone', { analyze: async () => ({ lines: [], states: {} }), entries: async () => [], call: async <T,>() => null as T })).toBeNull();
  });
});

describe('cards for every lookup (MINE-22)', () => {
  it('makes one card per looked-up word, the expression when it was the expression', () => {
    const l0 = line('Das ist auf jeden Fall gut');
    const expression = { start: 8, end: 22, text: 'auf jeden Fall', lemma: 'auf jeden Fall', itemKey: 'auf jeden fall|expr', entryIds: [5] };
    for (const t of l0) if (t.start >= 8 && t.end <= 22) t.expression = expression as never;
    const l1 = line('Fall gut');
    const items = lookupItems(
      {
        lines: [
          { text: 'Das ist auf jeden Fall gut', startMs: 0, endMs: 1 },
          { text: 'Fall gut', startMs: 1, endMs: 2 },
        ],
        lookups: [
          { line: 0, key: 'auf jeden fall|expr' },
          { line: 1, key: 'gut|x' },
          { line: 0, key: 'gut|x' },
          { line: 1, key: 'missing|x' },
        ],
      },
      (i) => [l0, l1][i],
    );
    expect(items).toEqual([
      { kind: 'word', line: 0, itemKey: 'auf jeden fall|expr', headword: 'auf jeden Fall', reading: undefined, pos: undefined, gloss: undefined, entryId: 5, marks: [[8, 11], [12, 17], [18, 22]] },
      { kind: 'word', line: 1, itemKey: 'gut|x', headword: 'gut', reading: undefined, pos: undefined, gloss: undefined, entryId: 21, marks: [[5, 8]] },
    ]);
  });
});
