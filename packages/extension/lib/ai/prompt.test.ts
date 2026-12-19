import { describe, expect, it } from 'vitest';
import { BadAnswer, buildPrompt, CONTEXT_LINES, parseJson, readExplanation, readGloss, readSenses, visibleLines } from './prompt.ts';
import type { AiLine, SenseTarget } from './types.ts';

const track: AiLine[] = Array.from({ length: 12 }, (_, i) => ({ index: i, text: `Zeile ${i} ${i > 6 ? 'SPOILER' : 'ok'}` }));
const bank: SenseTarget['words'][number] = {
  token: 2,
  text: 'Bank',
  lemma: 'Bank',
  candidates: [
    { entryId: 10, sense: 0, gloss: 'bench' },
    { entryId: 11, sense: 0, gloss: 'bank (financial institution)', pos: ['noun'] },
  ],
};

describe('spoiler rule (AI-03)', () => {
  it('keeps only lines up to the last one asked about, plus a few before', () => {
    const shuffled = [...track].reverse();
    const visible = visibleLines(shuffled, 5, 6);
    expect(visible.map((l) => l.index)).toEqual([1, 2, 3, 4, 5, 6]);
    expect(visible.length).toBe(CONTEXT_LINES + 2);
  });

  it('never puts a later line into a senses prompt, even when given the whole track', () => {
    const prompt = buildPrompt({ kind: 'senses', lang: 'de', learnerLang: 'en', glossLang: 'en', lines: track, targets: [{ line: 5, words: [bank] }, { line: 6, words: [] }] });
    const all = prompt.system + prompt.user;
    expect(all).not.toContain('SPOILER');
    expect(all).toContain('Zeile 6');
    expect(all).toContain('Zeile 5');
    expect(all).not.toContain('Zeile 0 ');
    expect(prompt.user).toContain('choice=1 [noun]: bank (financial institution)');
  });

  it('never puts a later line into an explanation prompt', () => {
    const prompt = buildPrompt({ kind: 'explain', lang: 'de', learnerLang: 'fr', lines: track, line: 6 });
    expect(prompt.user).not.toContain('SPOILER');
    expect(prompt.user).toContain('Line to explain:\n"Zeile 6 ok"');
    expect(prompt.system).toContain('Write in French');
  });

  it('puts the words the learner picked first when asked about a phrase (W44, SUB-17)', () => {
    const prompt = buildPrompt({ kind: 'explain', lang: 'de', learnerLang: 'en', lines: track, line: 6, phrase: 'Zeile 6' });
    expect(prompt.system).toContain('first note about exactly those words');
    expect(prompt.user).toContain('Words picked:\n"Zeile 6"');
    expect(buildPrompt({ kind: 'explain', lang: 'de', learnerLang: 'en', lines: track, line: 6 }).user).not.toContain('Words picked');
  });

  it('refuses to explain a line it was not given', () => {
    expect(() => buildPrompt({ kind: 'explain', lang: 'de', learnerLang: 'en', lines: track.slice(0, 3), line: 6 })).toThrow();
  });

  it('a gloss translation carries no subtitle text at all', () => {
    const prompt = buildPrompt({ kind: 'gloss', lang: 'ja', learnerLang: 'de', glossLang: 'en', headword: '銀行', gloss: 'bank' });
    expect(prompt.user).toBe('Word: "銀行"\nGloss: "bank"');
    expect(prompt.system).toContain('from English into German');
  });
});

describe('answers are checked, never trusted', () => {
  const targets: SenseTarget[] = [{ line: 5, words: [bank, { ...bank, token: 4 }] }];

  it('keeps valid picks and drops anything not asked about or out of range', () => {
    const picks = readSenses(
      {
        lines: [
          {
            line: 5,
            words: [
              { token: 2, choice: 1, gloss: '  bank  ' },
              { token: 2, choice: 0, gloss: 'duplicate' },
              { token: 4, choice: 7, gloss: 'out of range' },
              { token: 9, choice: 0, gloss: 'not asked' },
              { token: '4', choice: 0, gloss: 'wrong type' },
            ],
          },
          { line: 8, words: [{ token: 2, choice: 0, gloss: 'other line' }] },
          'junk',
        ],
      },
      targets,
    );
    expect(picks).toEqual([{ line: 5, token: 2, choice: 1, gloss: 'bank' }]);
  });

  it('rejects an answer of the wrong shape', () => {
    expect(() => readSenses({ words: [] }, targets)).toThrow(BadAnswer);
    expect(() => readSenses(null, targets)).toThrow(BadAnswer);
    expect(() => readExplanation({ notes: [] })).toThrow(BadAnswer);
    expect(() => readGloss({ gloss: '  ' })).toThrow(BadAnswer);
  });

  it('parses JSON, with or without a code fence, and refuses free text', () => {
    expect(parseJson('```json\n{"gloss":"x"}\n```')).toEqual({ gloss: 'x' });
    expect(parseJson(' {"a":1} ')).toEqual({ a: 1 });
    expect(() => parseJson('Sure! The answer is bank.')).toThrow(BadAnswer);
    expect(parseJson('Here it is: {"gloss":"x"} Hope that helps.')).toEqual({ gloss: 'x' });
  });

  it('keeps only well-formed notes', () => {
    expect(readExplanation({ meaning: 'He goes to the bank.', notes: [{ phrase: 'zur', note: 'zu + der' }, { phrase: 1 }, { phrase: 'x', note: ' ' }] })).toEqual({
      meaning: 'He goes to the bank.',
      notes: [{ phrase: 'zur', note: 'zu + der' }],
    });
  });
});
