// Run with: bun test scripts
import { describe, expect, it } from 'bun:test';
import { alike, cleanSentence, isUnkind, pickExamples, type Candidate } from './examples-pick.ts';

let n = 0;
/** A sentence of words written `word:rank`. */
const s = (spec: string, over: Partial<Candidate> = {}): Candidate => {
  let at = 0;
  const words = spec.split(' ').map((w) => {
    const [key, rank] = w.split(':') as [string, string];
    const start = at;
    at += key.length + 1;
    return { key, rank: Number(rank ?? 10), start, end: start + key.length };
  });
  return { id: String(++n), text: `${words.map((w) => w.key).join(' ')}.`, owner: 'a', words, native: true, audio: false, ...over };
};

describe('choosing example sentences', () => {
  it('takes the sentence whose other words are common, and marks the word', () => {
    const easy = s('das haus:400 ist groß:200 hier');
    const hard = s('das haus:400 enteignen:9000 sie nun');
    const got = pickExamples('de', [{ key: 'haus', rank: 400 }], [hard, easy], 1);
    expect(got.get('haus')).toEqual([{ id: easy.id, marks: [[4, 8]] }]);
  });
  it('prefers first-language authors, recordings and simplified Chinese', () => {
    const plain = s('a b c d e', { native: false });
    const native = s('a b c d f');
    const recorded = s('a b c d g', { audio: true });
    const first = (list: Candidate[], lang = 'de') => pickExamples(lang, [{ key: 'a', rank: 10 }], list, 1).get('a')![0]!.id;
    expect(first([plain, native])).toBe(native.id);
    expect(first([native, recorded])).toBe(recorded.id);
    const old = s('a b c d e f', { traditional: true });
    const simple = s('a b c d e f', { native: false });
    expect(first([old, simple], 'zh')).toBe(simple.id);
  });
  it('gives a second sentence that is not the first again, and uses none more than three times', () => {
    const one = s('das ist ein haus:300 heute');
    const same = s('das ist mein haus:300 heute');
    const other = s('wir kaufen:300 das haus:300 bald');
    expect(alike(one, same)).toBe(true);
    expect(pickExamples('de', [{ key: 'haus', rank: 300 }], [one, same, other], 2).get('haus')).toHaveLength(2);
    const shared = s('p q r s t');
    const got = pickExamples('de', ['p', 'q', 'r', 's', 't'].map((key) => ({ key, rank: 10 })), [shared], 2);
    expect(got.size).toBe(3);
  });
  it("leaves out stock names and unkind sentences, in German and in the English", () => {
    for (const text of ['Tom is here.', 'He killed the man.', "Mary's dog."]) expect(isUnkind('eng', text)).toBe(true);
    expect(isUnkind('deu', 'Er hat ihn getötet.')).toBe(false); // the English catches it
    expect(isUnkind('deu', 'Sie töten ihn.')).toBe(true);
    expect(isUnkind('rus', 'Тому нравится чай.')).toBe(true);
    expect(isUnkind('rus', 'Потом мы пошли домой.')).toBe(false);
    expect(isUnkind('jpn', 'トムは家にいる。')).toBe(true);
    expect(isUnkind('eng', 'The garden is beautiful.')).toBe(false);
  });
  it('tidies spaces', () => expect(cleanSentence(' Ça\u00a0va\u202f? ')).toBe('Ça va ?'));
});
