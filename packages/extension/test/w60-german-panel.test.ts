// @vitest-environment jsdom
/** W60: the word panel's German notes, the facts behind them, the sense key's twins, region tags, the value of cognates. */
import type { Entry, Token } from '@mitaii/engine/view';
import { describe, expect, it, vi } from 'vitest';

vi.mock('wxt/browser', () => ({ browser: { runtime: { sendMessage: async () => ({ ok: true, value: null }) }, storage: { local: { get: async () => ({}) }, onChanged: { addListener() {} } } } }));
const { factsOf } = await import('../lib/lang-details/german-facts.ts');
const { germanLines, quickGerman } = await import('../lib/lang-details/german.ts');
const { asTwin, twinKeys } = await import('../lib/lang-details/german-twins.ts');
const { splitUsage, usageLabel, USAGE_KINDS } = await import('../lib/dictionaries/usage-tags.ts');
const { learnableOf, suggestWords } = await import('../lib/mining/value.ts');
const { german: en } = await import('../lib/i18n/en/german.ts');
const { german: de } = await import('../lib/i18n/locales/de/german.ts');

const noun = (id: number, headword: string, gender: string, gloss: string, plural?: string): Entry => ({ id, headword, pos: ['noun'], senses: [{ glosses: [gloss] }], keys: [], info: { gender, ...(plural && { plural }) } });
const lake = noun(1, 'See', 'm', 'lake', 'Seen');
const sea = noun(2, 'See', 'f', 'sea', 'Seen');
const bank = noun(3, 'Bank', 'f', 'bank', 'Banken');
const bench = noun(4, 'Bank', 'f', 'bench', 'Bänke');
const word = (over: Partial<Token>): Token => ({ text: 'See', start: 0, end: 3, isWord: true, entryIds: [1, 2], itemKey: 'See|noun', ...over });
const lines = (token: Token, best: Entry, entries: Entry[], facts?: Parameters<typeof germanLines>[3], open = false, toggle = () => {}) => germanLines(token, best, entries, facts, open, toggle);

describe('KNOW-15 in the panel', () => {
  it('names the other word, and says so when the line does not tell', () => {
    expect(lines(word({ homograph: 'clear' }), lake, [lake, sea]).map((l) => l.textContent)).toEqual(['Written the same: die See (sea)']);
    expect(lines(word({ homograph: 'unsure' }), lake, [lake, sea]).map((l) => l.textContent)).toEqual(['This line does not show which word is meant. It could also be die See (sea)']);
    // The same article: the plural tells them apart.
    expect(lines(word({ homograph: 'clear' }), bank, [bank, bench])[0]!.textContent).toBe('Written the same: die Bank, die Bänke (bench)');
    expect(lines(word({}), lake, [lake, sea])).toEqual([]);
  });

  it('leaves out a word nobody uses any more, and the brackets of a meaning', () => {
    const gift = noun(6, 'Gift', 'n', 'poison');
    const old = { ...noun(7, 'Gift', 'f', 'gift'), senses: [{ glosses: ['gift'], tags: ['obsolete'] }] };
    expect(lines(word({ homograph: 'clear' }), gift, [gift, old])).toEqual([]);
    const money = noun(3, 'Bank', 'f', 'bank (financial institution)', 'Banken');
    const seat = noun(4, 'Bank', 'f', 'bench (which people sit on); pew', 'Bänke');
    expect(lines(word({ homograph: 'clear' }), money, [money, seat])[0]!.textContent).toBe('Written the same: die Bank, die Bänke (bench; pew)');
  });

  it('keeps the quick look to what changes the reading of the line', () => {
    expect(quickGerman(word({ homograph: 'clear' }), lake, [lake, sea])).toBeNull();
    expect(quickGerman(word({ homograph: 'unsure' }), lake, [lake, sea])?.textContent).toContain('die See');
    expect(quickGerman(word({ written: { kind: 'short', word: 'auf dem' } }), undefined, [])?.textContent).toBe('short for auf dem');
  });
});

describe('spellings, phrases, English relatives, confusable words', () => {
  it('says how the word is ordinarily written', () => {
    const line = lines(word({ written: { kind: 'old', word: 'dass' } }), lake, [])[0]!;
    expect(line.textContent).toBe('old spelling of dass');
    expect(line.querySelector('.de-word')?.getAttribute('lang')).toBe('de');
  });
  it('shows the phrase a noun and a verb make', () => {
    const partner = { token: 3, phrase: 'eine Entscheidung treffen', plain: 'entscheiden', gloss: 'to make a decision' };
    expect(lines(word({ partner }), lake, [])[0]!.textContent).toBe('phrase here eine Entscheidung treffen = to make a decision');
  });
  it('warns about a false friend, and unfolds the confusable words from one button', () => {
    const toggle = vi.fn();
    const facts = { together: ['Geld zahlen', 'bar zahlen'], cognate: 'pay', falseFriend: { english: 'gift', german: 'Geschenk' }, confused: [{ words: [{ key: 'zählen|verb', headword: 'zählen', gloss: 'to count' }], noteEn: 'zahlen: give money.', noteDe: 'zahlen: Geld geben.' }] };
    const closed = lines(word({}), lake, [], facts, false, toggle);
    expect(closed.map((l) => l.textContent)).toEqual(['Does not mean “gift”. That is Geschenk.', 'often with Geld zahlen · bar zahlen', 'Easily confused with zählen']);
    const button = closed[2]!.querySelector('button')!;
    expect(button.getAttribute('aria-expanded')).toBe('false');
    button.click();
    expect(toggle).toHaveBeenCalledOnce();
    const open = lines(word({}), lake, [], facts, true)[2]!;
    expect(open.querySelector('.de-sides')?.textContent).toBe('der Seelakezählento countzahlen: give money.');
  });
  it('reads the facts of a word from the pack file', () => {
    const file = { v: 1 as const, together: { 'Hunger|noun': [['Hunger haben', 90, 'v'], ['großer Hunger', 9, 'a']] as [string, number, string][] }, cognates: { 'Haus|noun': 'house' }, false_friends: { 'Gift|noun': ['gift', 'Geschenk'] as [string, string] }, confused: [[['zahlen|verb', 'zählen|verb'], 'en', 'de']] as [string[], string, string][] };
    expect(factsOf(file, 'Hunger|noun').together).toEqual(['Hunger haben', 'großer Hunger']);
    expect(factsOf(file, 'Haus|noun').cognate).toBe('house');
    expect(factsOf(file, 'Gift|noun').falseFriend).toEqual({ english: 'gift', german: 'Geschenk' });
    expect(factsOf(file, 'zählen|verb').groups).toHaveLength(1);
    expect(factsOf(undefined, 'Haus|noun')).toEqual({ together: [], confused: [], groups: [] });
  });
});

it('DICT-28: the panel marks the meaning the line uses, helper or verb of its own', async () => {
  const { activeSense } = await import('../lib/dictionaries/render.ts');
  const haben: Entry = { id: 9, headword: 'haben', pos: ['verb'], keys: [], senses: [{ glosses: ['forms the perfect aspect (have)'] }, { glosses: ['to have; to own (to possess, have ownership of; to possess a certain characteristic)'] }] };
  expect(activeSense(word({ gloss: 'to have; to own' }), haben)).toBe(1);
  expect(activeSense(word({ gloss: 'forms the perfect aspect (have)' }), haben)).toBe(0);
});

describe('the sense key on words written alike', () => {
  const load = async (id: number) => [lake, sea, noun(5, 'sehen', '', 'x')].find((e) => e.id === id);
  it('finds the twins and turns the word into the other one', async () => {
    const token = word({ homograph: 'unsure', gender: 'm', gloss: 'lake', entryIds: [1, 5, 2] });
    const keys = await twinKeys('de', token, 1, load, async (ids) => ids.map((id) => (id === 1 ? 'See|noun' : 'See|noun|f')));
    expect([...keys!]).toEqual([[1, 'See|noun'], [2, 'See|noun|f']]);
    expect({ ...token, ...asTwin(token, sea, 'See|noun|f') }).toMatchObject({ itemKey: 'See|noun|f', gender: 'f', gloss: 'sea', entryIds: [2, 1, 5], homograph: 'clear' });
  });
  it('leaves words alone that have no twin, and packs that give both one key', async () => {
    expect(await twinKeys('de', word({}), 1, load, async () => [])).toBeUndefined();
    expect(await twinKeys('de', word({ homograph: 'clear' }), 1, load, async (ids) => ids.map(() => 'See|noun'))).toBeUndefined();
  });
});

describe('LANG-14, LANG-39: region and register', () => {
  it('shows the labels of German entries as tags in both languages', () => {
    expect(splitUsage(['Southern-Germany', 'Austria', 'Upper-German', 'uncommon', 'transitive']).usage).toEqual(['rare', 'austria', 'southern']);
    expect(usageLabel('northern')).toBe('northern Germany');
    expect(new Set(USAGE_KINDS).size).toBe(USAGE_KINDS.length);
  });
  it('is translated in full', () => expect(Object.keys(de)).toEqual(Object.keys(en)));
});

it('KNOW-21: a clear cognate is easier to learn, so worth more', () => {
  const base = { metBefore: false, lookedUp: false, long: false, hardScene: false };
  expect(learnableOf({ ...base, cognate: true })).toBe(0.85);
  expect(learnableOf({ ...base, metBefore: true, lookedUp: true, cognate: true })).toBe(1);
  const token = (text: string): Token => ({ text, start: 0, end: text.length, isWord: true, itemKey: `${text}|noun`, lemma: text });
  const ranked = suggestWords({ lang: 'de', tokens: [[token('Gabel')], [token('Wasser')]], states: {}, facts: { 'Gabel|noun': { rank: 2000 }, 'Wasser|noun': { rank: 2000, cognate: true } } });
  expect(ranked.map((s) => s.headword)).toEqual(['Wasser', 'Gabel']);
});
