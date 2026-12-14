import { describe, expect, it } from 'vitest';
import { byRisk, cardId, dayStart, hasScene, markedRuns, returnsThisSession, type Card } from '../lib/cards.ts';
// The interval texts moved to the interface-language formatting (UX-01); English is the default.
import { formatInterval, formatUntil } from '../lib/i18n/format.ts';

const scene = (sentence: string) => ({ id: 's', sentence, marks: [] as [number, number][], source: { site: 'youtube' as const, id: 'v', title: 't', url: 'u', startMs: 0, endMs: 1 }, hasFrame: false, at: 0 });
const card = (sentences: string[]): Card => ({ id: 'w:de:x', lang: 'de', kind: 'word', headword: 'x', scenes: sentences.map(scene), created: 0, status: 'new', due: 0 });

describe('card identity', () => {
  it('gives a word one card however it is mined', () => {
    const a = cardId({ lang: 'de', kind: 'word', itemKey: 'anrufen|verb', headword: 'anrufen' });
    expect(a).toBe(cardId({ lang: 'de', kind: 'word', itemKey: 'anrufen|verb', headword: 'rufe an' }));
    expect(a).not.toBe(cardId({ lang: 'ja', kind: 'word', itemKey: 'anrufen|verb', headword: 'anrufen' }));
  });

  it('keys a sentence card by its text, ignoring spacing', () => {
    const a = cardId({ lang: 'de', kind: 'sentence', headword: 'Ich rufe  dich an.' });
    expect(a).toBe(cardId({ lang: 'de', kind: 'sentence', headword: ' Ich rufe dich an. ' }));
    expect(a).not.toBe(cardId({ lang: 'de', kind: 'sentence', headword: 'Ich rufe dich nicht an.' }));
  });

  it('recognises a sentence the card already has', () => {
    expect(hasScene(card(['Ich rufe dich an.']), 'Ich rufe\ndich  an. ')).toBe(true);
    expect(hasScene(card(['Ich rufe dich an.']), 'Ich rufe dich nicht an.')).toBe(false);
  });
});

describe('markedRuns', () => {
  it('marks a separated verb and its prefix', () => {
    const runs = markedRuns('Ich rufe dich an.', [[14, 16], [4, 8]]);
    expect(runs).toEqual([
      { text: 'Ich ', marked: false },
      { text: 'rufe', marked: true },
      { text: ' dich ', marked: false },
      { text: 'an', marked: true },
      { text: '.', marked: false },
    ]);
  });

  it('returns the whole sentence when nothing is marked, and drops impossible ranges', () => {
    expect(markedRuns('Hallo', [])).toEqual([{ text: 'Hallo', marked: false }]);
    expect(markedRuns('Hallo', [[3, 99]])).toEqual([{ text: 'Hallo', marked: false }]);
  });
});

describe('intervals', () => {
  it('reads naturally at every scale', () => {
    expect(formatInterval(60_000 / 86_400_000)).toBe('1 min');
    expect(formatInterval(10 / 1440)).toBe('10 min');
    expect(formatInterval(0.6)).toBe('14 h');
    expect(formatInterval(4.78)).toBe('4.8 d');
    expect(formatInterval(21)).toBe('21 d');
    expect(formatInterval(53.9)).toBe('1.8 mo');
    expect(formatInterval(400)).toBe('1.1 y');
  });

  it('says when the next review is', () => {
    expect(formatUntil(1000, 2000)).toBe('now');
    expect(formatUntil(3 * 3_600_000, 0)).toBe('in 3 h');
  });
});

describe('sessions', () => {
  it('starts the review day at 4 am', () => {
    const at = (h: number, m = 0) => new Date(2026, 11, 12, h, m).getTime();
    expect(dayStart(at(3, 59))).toBe(new Date(2026, 11, 11, 4).getTime());
    expect(dayStart(at(4))).toBe(at(4));
    expect(dayStart(at(23, 30))).toBe(at(4));
  });

  it('shows the cards closest to being forgotten first', () => {
    const cards = [{ id: 'a', retrievability: 0.9, due: 1 }, { id: 'b', retrievability: 0.6, due: 3 }, { id: 'c', retrievability: 0.6, due: 2 }];
    expect(cards.sort(byRisk).map((c) => c.id)).toEqual(['c', 'b', 'a']);
  });

  it('brings a missed card back in the same session but not tomorrow\'s', () => {
    expect(returnsThisSession(60_000, 0)).toBe(true);
    expect(returnsThisSession(86_400_000, 0)).toBe(false);
  });
});
