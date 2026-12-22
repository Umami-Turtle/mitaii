import { expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { FILE, problems } from './site-profiles.ts';

const text = readFileSync(FILE, 'utf8');
const change = (edit: (file: any) => void) => {
  const file = JSON.parse(text);
  edit(file);
  return JSON.stringify(file);
};

test('the file in the repository can be published', () => {
  expect(problems(text)).toEqual([]);
});

test('says what stands in the way', () => {
  expect(problems('{')).toHaveLength(1);
  expect(problems(change((f) => (f.sites[0].captoins = ['.x'])))[0]).toContain('misspelt');
  expect(problems(change((f) => (f.sites[0].captions = ['.x{}'])))[0]).toContain('sites[0].captions[0]');
  expect(problems(text, text)[0]).toContain('nothing changed');
  expect(problems(change((f) => f.players.pop()), text)[0]).toContain('not above');
  expect(problems(change((f) => (f.players.pop(), f.version++)), text)).toEqual([]);
});
