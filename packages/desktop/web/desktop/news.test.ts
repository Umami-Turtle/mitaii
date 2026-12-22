import { expect, it } from 'vitest';
import { newsFrom } from './news.ts';

it('is news when a file came and once after that, not when one went', async () => {
  let files: string[] = [];
  const news = newsFrom(async () => files);
  expect(await news()).toBe(false);
  files = ['a', 'b'];
  expect([await news(), await news(), await news()]).toEqual([true, true, false]);
  files = ['b'];
  expect(await news()).toBe(false);
  files = ['b', 'c'];
  expect(await news()).toBe(true);
});

it('counts what is there at the first look', async () => {
  expect(await newsFrom(async () => ['a'])()).toBe(true);
});
