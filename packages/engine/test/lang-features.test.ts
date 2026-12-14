/** Language features on top of plain analysis: tiers, phrases, lookups at the cursor, re-splitting, zhuyin. */
import { beforeAll, describe, expect, it } from 'vitest';
import * as wasm from '../pkg/mitaii_wasm.js';
import { languageInfo, likelyUnderstandable, pinyinMarks, pinyinTones, pinyinToZhuyin, type KnowledgeState, type Language, type Token } from '../src/index';
import { hasPack, openLanguage, startEngine } from './helpers';

beforeAll(startEngine);

const word = (tokens: Token[], text: string) => tokens.find((t) => t.text === text)!;

describe('languageInfo', () => {
  it('reports tiers from the engine', () => {
    expect(languageInfo('de', true)).toMatchObject({ tier: 'full', analyzer: 'de', spaced: true, hasCompounds: true });
    expect(languageInfo('ja', true)).toMatchObject({ tier: 'full', tokenizer: 'lindera-ipadic', readingKind: 'kana', hasReadings: true });
    expect(languageInfo('ja', true, false)).toMatchObject({ tier: 'good', analyzer: 'generic', needsTokenizerFiles: true });
    expect(languageInfo('zh-TW', true)).toMatchObject({ tier: 'full', readingKind: 'pinyin' });
    expect(languageInfo('fr', true)).toMatchObject({ tier: 'good', tokenizer: 'unicode-words' });
    expect(languageInfo('th', false)).toMatchObject({ tier: 'basic', tokenizer: 'dictionary-match', spaced: false, hasExpressions: false });
  });
});

describe('likelyUnderstandable', () => {
  const parts = { parts: [{ text: 'Haus', itemKey: 'Haus|noun' }, { text: 'Tür', itemKey: 'Tür|noun' }] };
  const all: (KnowledgeState | undefined)[] = ['new', 'seen', 'lookedUp', 'learning', 'known', 'ignored', undefined];

  it('needs every part known or ignored, and one known', () => {
    expect(likelyUnderstandable(parts, () => 'known')).toBe(true);
    expect(likelyUnderstandable(parts, (k) => (k === 'Haus|noun' ? 'known' : 'ignored'))).toBe(true);
    expect(likelyUnderstandable(parts, () => 'ignored')).toBe(false);
    expect(likelyUnderstandable(parts, (k) => (k === 'Haus|noun' ? 'known' : undefined))).toBe(false);
    expect(likelyUnderstandable({ parts: [{ text: 'た', label: 'past' }] }, () => 'known')).toBe(false);
    expect(likelyUnderstandable({}, () => 'known')).toBe(false);
  });

  it('agrees with the engine on every pair of states', () => {
    for (const a of all)
      for (const b of all) {
        const ours = likelyUnderstandable(parts, (k) => (k === 'Haus|noun' ? a : b));
        expect(ours, `${a} ${b}`).toBe(wasm.likelyUnderstandable(JSON.stringify([a ?? null, b ?? null])));
      }
  });
});

describe('zhuyin', () => {
  it('converts numbered and marked pinyin', () => {
    expect(pinyinToZhuyin('zhong1 guo2')).toBe('ㄓㄨㄥ ㄍㄨㄛˊ');
    expect(pinyinToZhuyin('zhōng guó')).toBe('ㄓㄨㄥ ㄍㄨㄛˊ');
    expect(pinyinToZhuyin('xie4 xie5 ni3')).toBe('ㄒㄧㄝˋ ˙ㄒㄧㄝ ㄋㄧˇ');
    expect(pinyinToZhuyin('ju2 lu:4 zhi1 r5 A1 xx5')).toBe('ㄐㄩˊ ㄌㄩˋ ㄓ ㄦ ㄚ xx5');
    expect(pinyinTones('shàng bān de5 Q')).toEqual([4, 1, 5, 0]);
  });

  it.skipIf(!hasPack('zh'))('agrees with the engine on every reading in the Chinese dictionary, numbered and marked', async () => {
    const zh = await openLanguage('zh', false);
    const readings = new Set<string>();
    for (let from = 0; from <= zh.manifest.entryCount + 1; from += 5000) {
      for (const e of zh.entries(Array.from({ length: 5000 }, (_, i) => from + i))) if (e.reading) readings.add(e.reading);
    }
    zh.free();
    expect(readings.size).toBeGreaterThan(50_000);
    let different = 0;
    for (const r of readings) {
      for (const form of [r, pinyinMarks(r)]) {
        const [ours, theirs] = [pinyinToZhuyin(form), wasm.pinyinToZhuyin(form)];
        if ((ours !== theirs || pinyinTones(form).join() !== [...wasm.pinyinTones(form)].join()) && different++ < 5) expect(ours, form).toBe(theirs);
      }
    }
    expect(different).toBe(0);
  }, 60_000);
});

describe.skipIf(!hasPack('de'))('German', () => {
  let de: Language;
  beforeAll(async () => {
    de = await openLanguage('de');
  });

  it('describes itself', () => {
    expect(de.info()).toMatchObject({ lang: 'de', tier: 'full', analyzer: 'de' });
  });

  it('marks phrases on their words', () => {
    const [tokens] = de.analyze(['Auf jeden Fall bleibe ich hier.']);
    const auf = word(tokens!, 'Auf');
    expect(auf.expression).toMatchObject({ start: 0, end: 14, text: 'Auf jeden Fall', lemma: 'auf jeden Fall', itemKey: 'auf jeden Fall|phrase' });
    expect(word(tokens!, 'Fall').expression).toEqual(auf.expression);
    expect(word(tokens!, 'bleibe').expression).toBeUndefined();
  });

  it('gives each compound part its own item', () => {
    const [tokens] = de.analyze(['Die Krankenversicherungskarte liegt da.']);
    const parts = word(tokens!, 'Krankenversicherungskarte').parts!;
    expect(parts.map((p) => p.itemKey)).toEqual(['Krankenversicherung|noun', 'Karte|noun']);
    expect(parts.every((p) => p.entryIds!.length > 0)).toBe(true);
  });

  it('looks up at the cursor, inside compounds too', () => {
    const line = 'Die Krankenversicherungskarte liegt da.';
    expect(de.lookupAt(line, line.indexOf('versicherung'))).toMatchObject({ text: 'versicherung', lemma: 'Versicherung' });
    const liegt = de.lookupAt(line, line.indexOf('liegt') + 2)!;
    expect([liegt.start, liegt.end, liegt.entries[0]!.headword]).toEqual([30, 35, 'liegen']);
    expect(de.lookupAt(line, 3)).toBeUndefined(); // a space
    expect(de.lookupAt(line, 999)).toBeUndefined();
  });

  it('keeps the learner’s words together', () => {
    const line = 'Wir sehen uns zu Hause.';
    expect(de.resplit(line, 14, 22).map((t) => t.text)).toEqual(['Wir', ' ', 'sehen', ' ', 'uns', ' ', 'zu Hause', '.']);
    de.setUserWords(['zu Hause']);
    expect(word(de.analyze([line])[0]!, 'zu Hause').isWord).toBe(true);
    de.setUserWords([]);
    expect(de.analyze([line])[0]!.some((t) => t.text === 'zu Hause')).toBe(false);
  });
});

describe.skipIf(!hasPack('ja'))('Japanese', () => {
  it('deinflects at the cursor and finds set phrases', async () => {
    const ja = await openLanguage('ja');
    const line = '野菜を無理やり食べさせられた。';
    expect(ja.lookupAt(line, line.indexOf('食'))).toMatchObject({
      text: '食べさせられた',
      lemma: '食べる',
      reasons: ['causative', 'passive / potential', 'past'],
    });
    const [tokens] = ja.analyze(['よろしくお願いします。']);
    expect(tokens![0]!.expression).toMatchObject({ lemma: 'よろしくお願いします', reading: 'よろしくおねがいします', start: 0, end: 10 });
    ja.free();
  });
});

describe.skipIf(!hasPack('zh'))('Chinese', () => {
  it('re-splits by the learner and looks up the longest word at the cursor', async () => {
    const zh = await openLanguage('zh');
    const [tokens] = zh.analyze(['不好意思，我来晚了。']);
    expect(word(tokens!, '不好').expression).toMatchObject({ lemma: '不好意思', reading: 'bù hǎo yì si' });
    const joined = zh.resplit('不好意思，我来晚了。', 0, 4);
    expect(joined[0]).toMatchObject({ text: '不好意思', isWord: true, itemKey: '不好意思' });
    zh.setUserWords(['马马']);
    expect(zh.analyze(['马马虎虎'])[0]!.map((t) => t.text)).toEqual(['马马', '虎虎']);
    zh.setUserWords([]);
    expect(zh.lookupAt('他在北京大学学习中文。', 2)).toMatchObject({ text: '北京大学', start: 2, end: 6 });
    zh.free();
  });
});
