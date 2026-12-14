import { describe, expect, it } from 'vitest';
import { BAND_LIMITS, entryFrequency, frequencyBand, ordinalRank } from './frequency.ts';

describe('frequency bands', () => {
  it('maps ranks to bands at the limits', () => {
    expect(frequencyBand(1)).toBe('very-common');
    expect(frequencyBand(BAND_LIMITS['very-common'])).toBe('very-common');
    expect(frequencyBand(BAND_LIMITS['very-common'] + 1)).toBe('common');
    expect(frequencyBand(BAND_LIMITS.common)).toBe('common');
    expect(frequencyBand(BAND_LIMITS.common + 1)).toBe('rare');
    expect(frequencyBand(600_000)).toBe('rare');
  });

  it('has no band without a usable rank', () => {
    for (const rank of [undefined, null, 0, -3, Number.NaN, Number.POSITIVE_INFINITY]) expect(frequencyBand(rank)).toBeUndefined();
  });

  it('describes an entry for the popup and the full panel', () => {
    expect(entryFrequency({ freq: 412 })).toEqual({ band: 'very-common', label: 'Very common', rank: 412, detail: 'Very common: the 412th most frequent word' });
    expect(entryFrequency({ freq: 1 })?.detail).toBe('Very common: the most frequent word');
    expect(entryFrequency({ freq: 25_001 })?.detail).toBe('Rare: the 25,001st most frequent word');
    expect(entryFrequency({})).toBeUndefined();
  });

  it('writes English ordinals', () => {
    expect([1, 2, 3, 4, 11, 12, 13, 21, 22, 23, 101, 111].map(ordinalRank)).toEqual(['1st', '2nd', '3rd', '4th', '11th', '12th', '13th', '21st', '22nd', '23rd', '101st', '111th']);
  });
});
