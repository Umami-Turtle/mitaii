/**
 * One line of text as the recogniser read it, made consistent for the language (W40):
 *
 * - full-width letters and digits become ordinary ones, runs of spaces one space;
 * - characters of a script the language does not use are dropped (a Hangul or Cyrillic glyph in a
 *   Chinese line is a misread of the background), and so is a lone stroke at either end of the line
 *   (`|`, `丨`, a Latin `l` next to Chinese text: the edge of a box or a lamp post);
 * - lookalikes take the script around them: Chinese never uses katakana, so `ロ` `カ` `エ` `ー` in a
 *   Chinese line are `口` `力` `工` `一`; in Japanese a `一` after katakana (or after hiragana at
 *   a pause: あのー、) is the long-vowel mark `ー`, a `力` before katakana is `カ`, and `フア` is
 *   `ファ`; in German `B` inside a lowercase word is `ß`;
 * - punctuation in the language's own width: `，。！？：；（）` after Chinese or Japanese text
 *   (`、` for a Japanese comma), `, . ! ? : ; ( )` in Latin-script languages, with no space before it.
 *
 * Simplified and traditional Chinese are left as read: a video in traditional characters stays so.
 */
import { familyOf, isCjk, lettersOf, scriptOf, type Family, type Script } from './script.ts';

const FULL_ALNUM = /[０-９Ａ-Ｚａ-ｚ]/gu;

/** Full-width letters and digits (Ａ１) to the ordinary ones, the ideographic space to a space. */
export function halfWidthAlnum(text: string): string {
  return text.replace(FULL_ALNUM, (c) => String.fromCharCode(c.charCodeAt(0) - 0xfee0)).replace(/　/gu, ' ');
}

/** Katakana that look like a Chinese character, both ways. */
const KATA_TO_HAN: Record<string, string> = { ロ: '口', カ: '力', エ: '工', ニ: '二', タ: '夕', ト: '卜', ハ: '八', ー: '一' };
const HAN_TO_KATA: Record<string, string> = { 口: 'ロ', 力: 'カ', 工: 'エ', 二: 'ニ', 夕: 'タ', 卜: 'ト', 八: 'ハ', 一: 'ー' };

const isKatakana = (ch: string | undefined): boolean => ch !== undefined && /[\p{Script=Katakana}ー]/u.test(ch);
const isHiragana = (ch: string | undefined): boolean => ch !== undefined && /\p{Script=Hiragana}/u.test(ch);
const isHan = (ch: string | undefined): boolean => ch !== undefined && /\p{Script=Han}/u.test(ch);

/** Lookalike characters given the script around them. */
export function fixLookalikes(text: string, lang: string): string {
  const family = familyOf(lang);
  const chars = [...text];
  if (family === 'zh') {
    return chars.map((c) => KATA_TO_HAN[c] ?? c).join('');
  }
  if (family === 'ja') {
    const out = [...chars];
    for (let i = 0; i < chars.length; i++) {
      const c = chars[i]!;
      const prev = chars[i - 1];
      const next = chars[i + 1];
      const kanaSide = isKatakana(prev) || isKatakana(next);
      const hanSide = isHan(prev) || isHan(next);
      const hiraSide = isHiragana(prev) || isHiragana(next);
      // A long-vowel mark may be followed by hiragana (コーヒーを), but 一つ is "one".
      // After hiragana only before punctuation, a space or the line's end (あのー、 えー！).
      const ends = next === undefined || /[\s\p{P}\p{S}]/u.test(next);
      const longVowel = c === '一' && next !== 'つ' && !isHan(next) && (isKatakana(prev) || (isHiragana(prev) && ends));
      if (longVowel || (HAN_TO_KATA[c] && kanaSide && !hanSide && !hiraSide)) out[i] = HAN_TO_KATA[c]!;
      // `ー` is only ever a long vowel after kana; between Chinese characters it is `一`.
      else if (KATA_TO_HAN[c] && hanSide && !isKatakana(prev) && !isKatakana(next)) out[i] = KATA_TO_HAN[c]!;
    }
    // フ and ヴ take a small vowel in loanwords (ファン, フォロー, ヴァイオリン): フア is a misread size.
    return out.join('').replace(/([フヴ])([アイエオ])/gu, (_, k: string, v: string) => k + String.fromCharCode(v.charCodeAt(0) - 1));
  }
  if (lang.toLowerCase().startsWith('de')) {
    // ß read as B inside a lowercase word (groBe → große); `lch` at a word's start is `Ich`.
    return text.replace(/(?<=\p{Ll})B(?=\p{Ll}|$|[\s\p{P}])/gu, 'ß').replace(/(?<![\p{L}])lch(?![\p{L}])/gu, 'Ich');
  }
  return text;
}

/** Strokes the recogniser reads out of box edges, poles and logos when they stand alone at a line's end. */
const EDGE_JUNK = /^[|丨¦_~^`'"·•\\/]$/u;
const CJK_EDGE_JUNK = /^[|丨¦lIi1!_\\/~^`'"·•]$/u;

/** Drops characters of scripts the language does not use, and lone strokes at either end. */
export function removeStrays(text: string, lang: string): string {
  const family = familyOf(lang);
  const allowed = new Set<Script>([...lettersOf(family), 'digit', 'punct', 'space']);
  let s = [...text].filter((c) => allowed.has(scriptOf(c))).join('');
  const tokens = s.split(' ').filter(Boolean);
  const cjk = isCjk(family);
  const hasOwn = (t: string) => [...t].some((c) => (cjk ? scriptOf(c) === 'han' || scriptOf(c) === 'kana' : scriptOf(c) === 'latin'));
  const junk = (t: string) => (cjk ? CJK_EDGE_JUNK.test(t) : EDGE_JUNK.test(t));
  while (tokens.length > 1 && junk(tokens[0]!) && tokens.slice(1).some(hasOwn)) tokens.shift();
  while (tokens.length > 1 && junk(tokens[tokens.length - 1]!) && tokens.slice(0, -1).some(hasOwn)) tokens.pop();
  if (tokens.length === 1 && junk(tokens[0]!)) return '';
  s = tokens.join(' ');
  if (cjk) {
    // A dash stuck to the start of a Chinese or Japanese line is an edge of the box, and letters
    // stuck to the end after 。！？ are a print in the picture behind it (…です。LIF).
    s = s.replace(/^[-_~]+(?=[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}])/u, '');
    s = s.replace(/([。！？])[A-Za-z0-9-]+$/u, '$1');
  }
  // A line of nothing but punctuation and symbols is no line.
  if (![...s].some((c) => { const k = scriptOf(c); return k !== 'punct' && k !== 'space'; })) return '';
  return s;
}

const TO_FULL: Record<string, string> = { ',': '，', '.': '。', '!': '！', '?': '？', ':': '：', ';': '；', ')': '）', '~': '～' };
const TO_HALF: Record<string, string> = { '，': ',', '。': '.', '！': '!', '？': '?', '：': ':', '；': ';', '（': '(', '）': ')', '、': ',' };

/** Punctuation after Chinese or Japanese text in full width; spaces around it dropped. */
export function cjkPunctuation(text: string, family: Family): string {
  const chars = [...text];
  const out: string[] = [];
  const cjkChar = (c: string | undefined) => c !== undefined && (scriptOf(c) === 'han' || scriptOf(c) === 'kana');
  for (let i = 0; i < chars.length; i++) {
    const c = chars[i]!;
    let prev = out.length - 1;
    while (prev >= 0 && out[prev] === ' ') prev--;
    let next = i + 1;
    while (next < chars.length && chars[next] === ' ') next++;
    // `.` between digits (3.5) and `...` stay; `(` takes its width from what follows.
    if (c === '(' && cjkChar(chars[next])) out.push('（');
    else if (c === '.' && chars[i + 1] === '.') {
      let j = i;
      while (chars[j] === '.') j++;
      out.push(cjkChar(out[prev]) ? '…' : chars.slice(i, j).join(''));
      i = j - 1;
    } else if (family === 'zh' && c === '-' && i === chars.length - 1 && cjkChar(out[prev])) out.push('～'); // 啊～ read as 啊-
    else if (TO_FULL[c] && cjkChar(out[prev]) && !(c === '.' && /\d/u.test(chars[i + 1] ?? ''))) out.push(family === 'ja' && c === ',' ? '、' : TO_FULL[c]!);
    else out.push(c);
  }
  return out
    .join('')
    .replace(/ +([，。！？：；、）」』…～])/gu, '$1')
    .replace(/([（「『]) +/gu, '$1')
    .replace(/([，。！？：；、]) +(?=[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}])/gu, '$1');
}

/** Punctuation of a Latin-script line in ordinary width, with no space before it. */
export function latinPunctuation(text: string): string {
  return [...text]
    .map((c) => TO_HALF[c] ?? c)
    .join('')
    .replace(/(\S) +([,.!?:;)](?![\p{L}\p{N}]))/gu, '$1$2')
    .replace(/\( +/gu, '(');
}

/** One read line made consistent for `lang`; '' when nothing of the language is left. */
export function normaliseLine(text: string, lang: string): string {
  const family = familyOf(lang);
  let s = halfWidthAlnum(text).replace(/\s+/gu, ' ').trim();
  s = fixLookalikes(s, lang);
  s = removeStrays(s, lang);
  s = isCjk(family) ? cjkPunctuation(s, family) : family === 'latin' ? latinPunctuation(s) : s;
  return s.replace(/\s+/gu, ' ').trim();
}
