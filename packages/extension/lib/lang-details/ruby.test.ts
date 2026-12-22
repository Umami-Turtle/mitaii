import { describe, expect, it } from 'vitest';
import { cueLine, hintsOf, readingHints } from './ruby.ts';

describe('readings a subtitle file gives', () => {
  const ruby = [
    { base: '漢字', reading: 'かんじ' },
    { base: '読', reading: 'よ' },
  ];

  it('finds the characters again in the line, in order', () => {
    expect(readingHints({ text: '漢字を読む', ruby })).toEqual([
      { start: 0, end: 2, reading: 'かんじ' },
      { start: 3, end: 4, reading: 'よ' },
    ]);
    // the same characters twice: each reading goes to the next place
    const twice = [{ base: '生', reading: 'なま' }, { base: '生', reading: 'い' }];
    expect(readingHints({ text: '生で生きる', ruby: twice }).map((h) => h.start)).toEqual([0, 2]);
  });

  it('leaves out what a cleaned-up or split line no longer has', () => {
    expect(readingHints({ text: '読む', ruby })).toEqual([{ start: 0, end: 1, reading: 'よ' }]);
  });

  it('asks for nothing when no line has readings', () => {
    expect(hintsOf([{ text: 'abc' }])).toEqual({});
    expect(hintsOf([{ text: 'abc' }, { text: '漢字を読む', ruby }]).readings).toHaveLength(2);
  });
});

describe('lines the browser parsed', () => {
  it('keeps the reading beside the line, not in it', () => {
    expect(cueLine('<ruby>漢字<rp>(</rp><rt>かんじ</rt><rp>)</rp></ruby>を<RUBY>読<RT>よ</RT></RUBY>む')).toEqual({ text: '漢字を読む', ruby: [{ base: '漢字', reading: 'かんじ' }, { base: '読', reading: 'よ' }] });
    expect(cueLine('<i><ruby>東<rt>とう</rt>京<rt>きょう</rt></ruby>へ</i>')).toEqual({ text: '東京へ', ruby: [{ base: '東', reading: 'とう' }, { base: '京', reading: 'きょう' }] });
    expect(cueLine('美咲（みさき）さん &amp; 東京都知事田中(たなか)')).toEqual({ text: '美咲さん & 東京都知事田中', ruby: [{ base: '美咲', reading: 'みさき' }, { base: '田中', reading: 'たなか' }] });
  });

  it('leaves everything else as it was', () => {
    for (const other of ['（ため息）はあ', '先生（男）', '扉（ガチャッ）', 'はい（はい）', '（みさき）ねえ', 'Sure (yes)', '漢字(かんじ']) expect(cueLine(other)).toEqual({ text: other });
    expect(cueLine(' <v Anna>Guten <b>Tag</b></v>\nHallo ')).toEqual({ text: 'Guten Tag\nHallo' });
  });
});
