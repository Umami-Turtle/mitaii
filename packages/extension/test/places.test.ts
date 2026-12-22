import { describe, expect, it } from 'vitest';
import { counted, FRONT, ordered, PLACES, scoreOf, type PlaceId, type Usage } from '../lib/places.ts';

const DAY = 86_400_000;
const NOW = Date.UTC(2026, 11, 21);
const none: Usage = { counts: {}, order: [] };
const open = (usage: Usage, id: PlaceId, times: number, at = NOW) => {
  for (let i = 0; i < times; i++) usage = counted(usage, id, at);
  return usage;
};
const start = PLACES.map((p) => p.id);

describe('the pages in the popup, by use', () => {
  it('starts in the order made for a new learner, and one opening changes nothing', () => {
    expect(ordered(none, NOW)).toEqual(start);
    expect(ordered(open(none, 'manga', 1), NOW)).toEqual(start);
  });

  it('puts a page used often in the place of the front one used least, and moves nothing else', () => {
    const usage = open(open(open(none, 'dictionary', 5), 'video', 2), 'manga', 3);
    expect(ordered(usage, NOW).slice(0, FRONT)).toEqual(['dictionary', 'manga', 'video']);
  });

  it('keeps the order while two pages are used about as much', () => {
    let usage: Usage = { ...open(open(open(none, 'dictionary', 9), 'reader', 9), 'video', 5), order: start };
    usage = open(usage, 'progress', 6);
    expect(ordered(usage, NOW)).toEqual(start);
    expect(ordered(open(usage, 'progress', 2), NOW).slice(0, FRONT)).toEqual(['dictionary', 'reader', 'progress']);
  });

  it('forgets old habits: a count halves every two weeks', () => {
    const usage = open(none, 'reader', 8, NOW - 28 * DAY);
    expect(scoreOf(usage, 'reader', NOW)).toBeCloseTo(2);
    const later = open(open(open(usage, 'manga', 4), 'dictionary', 4), 'video', 4);
    expect(ordered(later, NOW).slice(0, FRONT)).toEqual(['dictionary', 'manga', 'video']);
  });

  it('always lists every page once, whatever was stored', () => {
    const odd = { counts: {}, order: ['progress', 'progress', 'gone'] as PlaceId[] };
    expect([...ordered(odd, NOW)].sort()).toEqual([...start].sort());
  });
});
