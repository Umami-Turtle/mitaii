import { describe, expect, it } from 'vitest';
import { companionOrigins } from '../lib/sites.ts';

describe('companion hosts', () => {
  it("asks for Netflix's image host with Netflix, and nothing extra for other sites", () => {
    expect(companionOrigins('www.netflix.com')).toEqual(['https://*.nflxso.net/*']);
    expect(companionOrigins('netflix.com')).toEqual(['https://*.nflxso.net/*']);
    expect(companionOrigins('notnetflix.com')).toEqual([]);
    expect(companionOrigins('www.youtube.com')).toEqual([]);
  });
});
