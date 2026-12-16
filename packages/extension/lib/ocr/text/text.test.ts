import { describe, expect, it } from 'vitest';
import type { OcrLine } from '../types.ts';
import { cleanLines, looksEnglish, rows, splitLines } from './lines.ts';
import { cjkPunctuation, fixLookalikes, halfWidthAlnum, latinPunctuation, normaliseLine, removeStrays } from './normalise.ts';
import { familyOf, scriptOf } from './script.ts';
import { align, voteText } from './vote.ts';

const line = (text: string, x: number, y: number, width: number, height = 40, score = 0.95): OcrLine => ({ text, score, box: { x, y, width, height } });

describe('scripts', () => {
  it('tells scripts and families apart', () => {
    expect(['我', 'の', 'ー', 'a', 'ß', '3', '，', ' ', '한', 'Ж'].map(scriptOf)).toEqual(['han', 'kana', 'kana', 'latin', 'latin', 'digit', 'punct', 'space', 'hangul', 'other']);
    expect(['zh', 'zh-Hant', 'ja-JP', 'de', 'ko', 'ru'].map(familyOf)).toEqual(['zh', 'zh', 'ja', 'latin', 'ko', 'other']);
  });
});

describe('normaliseLine', () => {
  it('makes full-width letters and digits ordinary', () => {
    expect(halfWidthAlnum('ＯＫ，１２３　好')).toBe('OK，123 好');
  });

  it('puts Chinese punctuation in full width and drops spaces around it', () => {
    expect(normaliseLine('你好 , 我是小明.', 'zh')).toBe('你好，我是小明。');
    expect(normaliseLine('真的吗?太好了!', 'zh')).toBe('真的吗？太好了！');
    expect(normaliseLine('等一下...', 'zh')).toBe('等一下…');
    expect(normaliseLine('价格是3.5元', 'zh')).toBe('价格是3.5元');
    expect(normaliseLine('画展 博物馆 讲座', 'zh')).toBe('画展 博物馆 讲座');
  });

  it('uses the Japanese comma', () => {
    expect(normaliseLine('そうだね,行こう.', 'ja')).toBe('そうだね、行こう。');
  });

  it('puts German punctuation in ordinary width without a space before it', () => {
    expect(latinPunctuation('Hallo ， wie geht es dir ？')).toBe('Hallo, wie geht es dir?');
    expect(normaliseLine('Mhm , ich war sehr , sehr lange im Ferienlager .', 'de')).toBe('Mhm, ich war sehr, sehr lange im Ferienlager.');
    expect(normaliseLine('- Ja!  - Nein ...', 'de')).toBe('- Ja! - Nein...');
  });

  it('fixes lookalikes by the script around them', () => {
    expect(fixLookalikes('入ロ在这边', 'zh')).toBe('入口在这边');
    expect(fixLookalikes('一ー个人', 'zh')).toBe('一一个人');
    expect(fixLookalikes('コ一ヒ一を飲む', 'ja')).toBe('コーヒーを飲む');
    expect(fixLookalikes('力メラ', 'ja')).toBe('カメラ');
    expect(fixLookalikes('あの一、LINEとかで、', 'ja')).toBe('あのー、LINEとかで、');
    expect(fixLookalikes('もう一回、もう一つ', 'ja')).toBe('もう一回、もう一つ');
    expect(fixLookalikes('フアン、フオロー', 'ja')).toBe('ファン、フォロー');
    expect(fixLookalikes('ドア一つ', 'ja')).toBe('ドア一つ');
    expect(fixLookalikes('入ロ', 'ja')).toBe('入口');
    expect(fixLookalikes('ロボット二台', 'ja')).toBe('ロボット二台');
    expect(fixLookalikes('力が強い', 'ja')).toBe('力が強い');
    expect(fixLookalikes('Die groBe StraBe', 'de')).toBe('Die große Straße');
    expect(fixLookalikes('lch weiß, BMW', 'de')).toBe('Ich weiß, BMW');
  });

  it('drops strays: other scripts and lone strokes at the ends', () => {
    expect(removeStrays('| 我们走吧 l', 'zh')).toBe('我们走吧');
    expect(removeStrays('我们走吧한', 'zh')).toBe('我们走吧');
    expect(removeStrays('OK 好的', 'zh')).toBe('OK 好的');
    expect(removeStrays('Ich bin müde 一', 'de')).toBe('Ich bin müde');
    expect(removeStrays('| Ich bin da _', 'de')).toBe('Ich bin da');
    expect(removeStrays('- Komm!', 'de')).toBe('- Komm!');
    expect(removeStrays('。、|', 'zh')).toBe('');
    expect(normaliseLine('丨', 'zh')).toBe('');
    // A dash stuck to the start, letters of a print stuck after the end.
    expect(normaliseLine('-回来得比较早', 'zh')).toBe('回来得比较早');
    expect(normaliseLine('はい、そんなかんじです。LIF', 'ja')).toBe('はい、そんなかんじです。');
    expect(normaliseLine('これはOK', 'ja')).toBe('これはOK');
  });

  it('reads a wave dash at the end of a Chinese line, which the recogniser takes for a hyphen', () => {
    expect(normaliseLine('好没创意啊-', 'zh')).toBe('好没创意啊～');
    expect(normaliseLine('好没创意啊~', 'zh')).toBe('好没创意啊～');
  });

  it('keeps simplified and traditional as read', () => {
    expect(normaliseLine('這個計劃從一開始就有問題', 'zh')).toBe('這個計劃從一開始就有問題');
    expect(normaliseLine('这个计划从一开始就有问题', 'zh-Hant')).toBe('这个计划从一开始就有问题');
  });

  it('leaves full-width brackets after CJK and turns ( into （ before it', () => {
    expect(cjkPunctuation('他(笑)', 'zh')).toBe('他（笑）');
  });
});

describe('cleanLines', () => {
  it('joins the pieces of one row left to right, whatever their height order', () => {
    const read = [line('讲座', 600, 10, 80, 40), line('画展', 300, 12, 80, 40), line('博物馆', 420, 11, 120, 40)];
    expect(rows(read).map((r) => r.map((p) => p.text))).toEqual([['画展', '博物馆', '讲座']]);
    expect(cleanLines(read, 'zh').map((l) => l.text)).toEqual(['画展 博物馆 讲座']);
  });

  it('joins touching CJK pieces without a space', () => {
    expect(cleanLines([line('我们', 300, 10, 80), line('走吧', 382, 10, 80)], 'zh').map((l) => l.text)).toEqual(['我们走吧']);
  });

  it('keeps two-line subtitles top to bottom', () => {
    const read = [line('可是我们不能回去', 200, 80, 400), line('他们在等我们，', 220, 20, 360)];
    expect(cleanLines(read, 'zh').map((l) => l.text)).toEqual(['他们在等我们，', '可是我们不能回去']);
  });

  it('sets the English line of a bilingual subtitle aside', () => {
    const zh = splitLines([line('我们得赶在天黑之前离开这里', 200, 10, 500), line('We have to leave before dark', 260, 60, 380, 28)], 'zh');
    expect(zh.lines.map((l) => l.text)).toEqual(['我们得赶在天黑之前离开这里']);
    expect(zh.other.map((l) => l.text)).toEqual(['We have to leave before dark']);
    const ja = splitLines([line('ミスる？', 400, 10, 120), line('Misu-ru?', 400, 50, 120, 30), line('‘Misu-ru’?', 400, 85, 130, 30)], 'ja');
    expect(ja.lines.map((l) => l.text)).toEqual(['ミスる？']);
    expect(ja.other).toHaveLength(2);
    const de = splitLines([line('Mhm, ich war sehr, sehr lange im Ferienlager', 200, 10, 600), line('Mmm, I was in a holiday camp as a child or', 260, 55, 480, 28)], 'de');
    expect(de.lines.map((l) => l.text)).toEqual(['Mhm, ich war sehr, sehr lange im Ferienlager']);
    expect(de.other.map((l) => l.text)).toEqual(['Mmm, I was in a holiday camp as a child or']);
  });

  it('keeps an English learner’s English and German two-liners', () => {
    expect(cleanLines([line('Do you know what I mean?', 200, 10, 400), line('I think so.', 250, 55, 200)], 'en')).toHaveLength(2);
    expect(cleanLines([line('Ich weiß nicht, was du meinst.', 200, 10, 400), line('Das ist mir egal.', 250, 55, 300)], 'de')).toHaveLength(2);
  });

  it('sets a short logo at the side of the band aside', () => {
    const read = [line('五十多年还认得', 360, 40, 260), line('多数', 900, 20, 50, 60)];
    const out = splitLines(read, 'zh', { width: 960 });
    expect(out.lines.map((l) => l.text)).toEqual(['五十多年还认得']);
    expect(out.other.map((l) => l.text)).toEqual(['多数']);
    // Without the band's width nothing is taken for a logo.
    expect(cleanLines(read, 'zh').map((l) => l.text)).toEqual(['五十多年还认得 多数']);
  });

  it('sets a banner beside a centred line aside, and a lone logo, but not a lone centred word', () => {
    const banner = splitLines([line('上微博，参与#话题讨论', 60, 10, 420, 26), line('你们两位都是被他采访过的', 290, 60, 380)], 'zh', { width: 960 });
    expect(banner.lines.map((l) => l.text)).toEqual(['你们两位都是被他采访过的']);
    expect(banner.other).toHaveLength(1);
    // Measured on the owner's test video: a banner scrolling in, smaller, nearly centred.
    expect(cleanLines([line('君第一人称复数向世界提问#话题讨论', 211, 70, 272, 21), line('复', 859, 83, 37, 40), line('原来王家卫导演在拍摄筹备期间', 254, 125, 452, 37)], 'zh', { width: 960 }).map((l) => l.text)).toEqual(['原来王家卫导演在拍摄筹备期间']);
    expect(cleanLines([line('称', 880, 40, 30, 30)], 'zh', { width: 960 })).toEqual([]);
    expect(cleanLines([line('对', 465, 40, 30, 30)], 'zh', { width: 960 }).map((l) => l.text)).toEqual(['对']);
    // A long line alone, even off-centre, is kept (some styles are not centred).
    expect(cleanLines([line('我们明天一起去看电影吧', 60, 40, 380)], 'zh', { width: 960 })).toHaveLength(1);
  });

  it('sets a sign of four characters far off centre aside, and a shape read as a character', () => {
    expect(cleanLines([line('我会暖床', 447, 69, 117, 33), line('求包养', 469, 94, 85, 35)], 'zh', { width: 640 })).toEqual([]);
    expect(cleanLines([line('人', 208, 14, 308, 109, 0.87)], 'zh', { width: 640 })).toEqual([]);
    // The live reader's loose boxes from the text mask are not taken for shapes.
    expect(cleanLines([line('陈丹青老师', 357, 63, 248, 120, 1)], 'zh', { width: 960 }).map((l) => l.text)).toEqual(['陈丹青老师']);
    expect(cleanLines([line('2', 572, 1, 34, 16, 0.94), line('对', 378, 118, 141, 51, 1), line('e', 589, 185, 16, 13, 0.6)], 'zh', { width: 960 }).map((l) => l.text)).toEqual(['对']);
  });

  it('keeps the only line in the language even when its box is tall (a print behind it)', () => {
    const read = [line('はい、そんなかんじです。LIF', 297, 56, 505, 107, 0.88), line('Yeah, something like that.', 308, 163, 345, 37, 1)];
    expect(cleanLines(read, 'ja', { width: 960 }).map((l) => l.text)).toEqual(['はい、そんなかんじです。']);
  });

  it('keeps a Chinese line with wide gaps whole', () => {
    const read = [line('画展', 300, 12, 60), line('博物馆', 400, 11, 90), line('讲座', 530, 10, 60)];
    expect(cleanLines(read, 'zh', { width: 960 }).map((l) => l.text)).toEqual(['画展 博物馆 讲座']);
  });

  it('tells English from German by its small words', () => {
    expect(looksEnglish('Maybe from a chapter in your life.', 'de')).toBe(true);
    expect(looksEnglish('Vielleicht von einem Lebensabschnitt.', 'de')).toBe(false);
    expect(looksEnglish('Was ist das?', 'de')).toBe(false);
    expect(looksEnglish('Hallo', 'de')).toBe(false);
    // Short translation lines, with words both languages write.
    expect(looksEnglish('in your life?', 'de')).toBe(true);
    expect(looksEnglish('erm, in their lives.', 'de')).toBe(true);
    expect(looksEnglish('was definitely very tough.', 'de')).toBe(true);
    expect(looksEnglish('in ihrem Leben.', 'de')).toBe(false);
    expect(looksEnglish('weil du zu alt bist', 'de')).toBe(false);
  });

  it('sets a lone letter in the picture aside beside a line of text', () => {
    expect(cleanLines([line('R', 300, 0, 30), line('Weil ich glaube, das war der letzte Abschied,', 100, 60, 760)], 'de', { width: 960 }).map((l) => l.text)).toEqual(['Weil ich glaube, das war der letzte Abschied,']);
    expect(cleanLines([line('Ja.', 440, 60, 80)], 'de', { width: 960 }).map((l) => l.text)).toEqual(['Ja.']);
  });
});

describe('voteText', () => {
  it('aligns a reading to the pivot', () => {
    expect(align([...'abcd'], [...'abxcd'])).toEqual({ at: ['a', 'b', 'c', 'd'], inserted: ['', '', 'x', '', ''] });
    expect(align([...'abcd'], [...'acd'])).toEqual({ at: ['a', '', 'c', 'd'], inserted: ['', '', '', '', ''] });
  });

  it('corrects a character one frame misread', () => {
    const r = voteText([
      { text: '这个计划从一开始就有问题', score: 0.9 },
      { text: '这个计划从一开始就有间题', score: 0.95 },
      { text: '这个讨划从一开始就有问题', score: 0.92 },
    ]);
    expect(r.text).toBe('这个计划从一开始就有问题');
    expect(r.score).toBeCloseTo(0.923, 2);
  });

  it('drops an inserted stray and restores a dropped character by majority', () => {
    expect(voteText([{ text: 'Er wohnt in Köln.', score: 0.9 }, { text: 'Er wohnt in Köln.|', score: 0.9 }, { text: 'Er wohnt in Kln.', score: 0.9 }]).text).toBe('Er wohnt in Köln.');
  });

  it('keeps the more confident of two readings, and one reading as it is', () => {
    expect(voteText([{ text: '我们走吧', score: 0.7 }, { text: '我们走巴', score: 0.9 }]).text).toBe('我们走巴');
    expect(voteText([{ text: '好', score: 0.8 }]).text).toBe('好');
    expect(voteText([]).text).toBe('');
  });
});
