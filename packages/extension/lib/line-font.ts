/**
 * W70 (UX-13): which fonts the subtitle line uses, by the learner's choice and the line's language.
 *
 * Japanese, Chinese and Korean share characters drawn differently in each: a line in one of them always names
 * fonts made for it first (a list without them showed Chinese in Japanese shapes). A "textbook" style, the
 * shapes children learn to write, exists for these languages only.
 */
import { EASY_FAMILY } from './easy-font.ts';
import { FONTS, type LineStyle } from './watching.ts';

export type LineFont = LineStyle['font'];

type Styles = { sans: string; serif: string; textbook: string };

const CJK: Record<string, Styles> = {
  ja: {
    sans: "'Hiragino Sans', 'Yu Gothic UI', 'Yu Gothic', 'Noto Sans CJK JP', 'Noto Sans JP', 'Source Han Sans JP', Meiryo",
    serif: "'Hiragino Mincho ProN', 'Yu Mincho', 'Noto Serif CJK JP', 'Noto Serif JP', 'Source Han Serif JP', 'MS Mincho'",
    textbook: "'UD Digi Kyokasho NK-R', 'UD Digi Kyokasho N-R', 'UD Digi Kyokasho NP-R', 'YuKyokasho', 'Klee One', 'Klee', 'BIZ UDMincho'",
  },
  zh: {
    sans: "'PingFang SC', 'Microsoft YaHei UI', 'Microsoft YaHei', 'Noto Sans CJK SC', 'Noto Sans SC', 'Source Han Sans SC'",
    serif: "'Songti SC', 'Noto Serif CJK SC', 'Noto Serif SC', 'Source Han Serif SC', SimSun",
    textbook: "'Kaiti SC', KaiTi, STKaiti, 'LXGW WenKai', 'AR PL UKai CN', 'BiauKai'",
  },
  yue: {
    sans: "'PingFang HK', 'Microsoft JhengHei UI', 'Microsoft JhengHei', 'Noto Sans CJK HK', 'Noto Sans HK', 'Noto Sans CJK TC'",
    serif: "'Songti TC', 'Noto Serif CJK HK', 'Noto Serif HK', 'Noto Serif CJK TC', PMingLiU",
    textbook: "'Kaiti TC', DFKai-SB, 'BiauKai', 'LXGW WenKai TC', 'AR PL UKai HK'",
  },
  ko: {
    sans: "'Apple SD Gothic Neo', 'Malgun Gothic', 'Noto Sans CJK KR', 'Noto Sans KR', 'Source Han Sans KR'",
    serif: "'Nanum Myeongjo', AppleMyungjo, 'Noto Serif CJK KR', 'Noto Serif KR', Batang",
    textbook: "'Nanum Pen Script', 'Gowun Batang', Gungsuh, 'Noto Serif CJK KR'",
  },
};

const baseOf = (lang: string) => (/^zh-(hk|mo)/i.test(lang) ? 'yue' : lang.split('-')[0]!.toLowerCase());

/** The languages with fonts (and a textbook style) of their own. */
export const hasOwnFonts = (lang: string | undefined): boolean => Boolean(lang && baseOf(lang) in CJK);

/** The styles offered for a language; without one, those that mean something in every language. */
export function fontsFor(lang: string | undefined): LineFont[] {
  return hasOwnFonts(lang) ? ['system', 'serif', 'textbook', 'rounded', 'easyRead'] : ['system', 'serif', 'rounded', 'mono', 'easyRead'];
}

/** A font's name as typed by the learner, made safe to stand in a style; '' when nothing is left. */
export function cleanFontName(name: unknown): string {
  return typeof name === 'string' ? name.replace(/["'\\;{}<>()\n\r]/g, '').replace(/\s+/g, ' ').trim().slice(0, 80) : '';
}

/** The `font-family` of the line. */
export function fontStack(line: LineStyle, lang: string | undefined): string {
  const styles = lang ? CJK[baseOf(lang)] : undefined;
  const list = [
    cleanFontName(line.fontName) && `'${cleanFontName(line.fontName)}'`,
    line.font === 'easyRead' && `'OpenDyslexic', '${EASY_FAMILY}'`,
    styles && (line.font === 'textbook' ? `${styles.textbook}, ${styles.sans}` : line.font === 'serif' ? styles.serif : line.font === 'rounded' ? `'Hiragino Maru Gothic ProN', 'M PLUS Rounded 1c', 'Yuanti SC', ${styles.sans}` : styles.sans),
    FONTS[line.font],
  ];
  return list.filter(Boolean).join(', ');
}
