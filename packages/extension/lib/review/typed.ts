/**
 * SRS-18: typed answers. The learner types the word (or its reading) and the comparison forgives
 * what a keyboard makes hard: full-width and half-width forms, upper and lower case, "ae" for "ä"
 * and "ss" for "ß", kana or romaji for a Japanese word (typed through the browser's own input, so
 * an input method's kana and kanji arrive as they are), and characters or pinyin for a Chinese word,
 * with tone marks, tone numbers or no tones at all. The result proposes a rating the learner can
 * change: right is "good", nearly right (a slip of a letter, a wrong tone) is "hard", anything else
 * "again". The difference is shown letter by letter.
 */
import type { Rating } from '@mitaii/engine';

export type Verdict = 'right' | 'close' | 'wrong';

export interface DiffPart {
  text: string;
  /** `same` in both; `missing` expected but not typed; `extra` typed but not expected. */
  op: 'same' | 'missing' | 'extra';
}

export interface TypedResult {
  verdict: Verdict;
  rating: Rating;
  /** The form the typing was compared with (the word, its reading). */
  expected: string;
  diff: DiffPart[];
  /** Why a nearly right answer was not right, when there is a short reason. */
  note?: 'tones' | 'spelling' | 'case';
}

export interface Expected {
  lang: string;
  /** The word as written. */
  headword: string;
  /** Its reading (kana for Japanese, pinyin for Chinese), when it has one. */
  reading?: string;
  /** Ask for the reading only (Japanese and Chinese "how is it read?"). */
  readingOnly?: boolean;
  /** German nouns: the article that goes with the word ("die"), accepted in front of it. */
  article?: string;
}

// ------------------------------------------------------------------ Japanese

const toHiragana = (text: string) => text.replace(/[\u30a1-\u30f6]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0x60));

const ROMAJI: Record<string, string> = {
  a: 'あ', i: 'い', u: 'う', e: 'え', o: 'お',
  ka: 'か', ki: 'き', ku: 'く', ke: 'け', ko: 'こ', kya: 'きゃ', kyu: 'きゅ', kyo: 'きょ',
  ga: 'が', gi: 'ぎ', gu: 'ぐ', ge: 'げ', go: 'ご', gya: 'ぎゃ', gyu: 'ぎゅ', gyo: 'ぎょ',
  sa: 'さ', si: 'し', shi: 'し', su: 'す', se: 'せ', so: 'そ', sha: 'しゃ', shu: 'しゅ', she: 'しぇ', sho: 'しょ', sya: 'しゃ', syu: 'しゅ', syo: 'しょ',
  za: 'ざ', zi: 'じ', ji: 'じ', zu: 'ず', ze: 'ぜ', zo: 'ぞ', ja: 'じゃ', ju: 'じゅ', je: 'じぇ', jo: 'じょ', zya: 'じゃ', zyu: 'じゅ', zyo: 'じょ', jya: 'じゃ', jyu: 'じゅ', jyo: 'じょ',
  ta: 'た', ti: 'ち', chi: 'ち', tu: 'つ', tsu: 'つ', te: 'て', to: 'と', cha: 'ちゃ', chu: 'ちゅ', che: 'ちぇ', cho: 'ちょ', tya: 'ちゃ', tyu: 'ちゅ', tyo: 'ちょ',
  da: 'だ', di: 'ぢ', du: 'づ', de: 'で', do: 'ど', dya: 'ぢゃ', dyu: 'ぢゅ', dyo: 'ぢょ',
  na: 'な', ni: 'に', nu: 'ぬ', ne: 'ね', no: 'の', nya: 'にゃ', nyu: 'にゅ', nyo: 'にょ',
  ha: 'は', hi: 'ひ', hu: 'ふ', fu: 'ふ', he: 'へ', ho: 'ほ', hya: 'ひゃ', hyu: 'ひゅ', hyo: 'ひょ', fa: 'ふぁ', fi: 'ふぃ', fe: 'ふぇ', fo: 'ふぉ',
  ba: 'ば', bi: 'び', bu: 'ぶ', be: 'べ', bo: 'ぼ', bya: 'びゃ', byu: 'びゅ', byo: 'びょ',
  pa: 'ぱ', pi: 'ぴ', pu: 'ぷ', pe: 'ぺ', po: 'ぽ', pya: 'ぴゃ', pyu: 'ぴゅ', pyo: 'ぴょ',
  ma: 'ま', mi: 'み', mu: 'む', me: 'め', mo: 'も', mya: 'みゃ', myu: 'みゅ', myo: 'みょ',
  ya: 'や', yu: 'ゆ', yo: 'よ',
  ra: 'ら', ri: 'り', ru: 'る', re: 'れ', ro: 'ろ', rya: 'りゃ', ryu: 'りゅ', ryo: 'りょ',
  la: 'ら', li: 'り', lu: 'る', le: 'れ', lo: 'ろ',
  wa: 'わ', wi: 'うぃ', we: 'うぇ', wo: 'を', n: 'ん', "n'": 'ん', nn: 'ん',
  va: 'ゔぁ', vi: 'ゔぃ', vu: 'ゔ', ve: 'ゔぇ', vo: 'ゔぉ',
  xa: 'ぁ', xi: 'ぃ', xu: 'ぅ', xe: 'ぇ', xo: 'ぉ', xya: 'ゃ', xyu: 'ゅ', xyo: 'ょ', xtu: 'っ', xtsu: 'っ',
  '-': 'ー',
};

const MACRONS: Record<string, string> = { ā: 'aa', ī: 'ii', ū: 'uu', ē: 'ee', ō: 'ou', â: 'aa', î: 'ii', û: 'uu', ê: 'ee', ô: 'ou' };

/**
 * Romaji (Hepburn, Kunrei or the way input methods take it) as hiragana; kana in the text stay as
 * they are. Returns undefined when something cannot be read as romaji.
 */
export function romajiToKana(text: string): string | undefined {
  const src = text.toLowerCase().replace(/[āīūēōâîûêô]/g, (c) => MACRONS[c]!);
  let out = '';
  let i = 0;
  while (i < src.length) {
    const c = src[i]!;
    if (!/[a-z'-]/.test(c)) {
      out += c;
      i++;
      continue;
    }
    // A doubled consonant is a small tsu (kk, tt, tch, ss…), but "nn" is ん.
    const next = src[i + 1];
    if (next && c === next && /[bcdfghjkmpqrstvwxyz]/.test(c)) {
      out += 'っ';
      i++;
      continue;
    }
    if (c === 't' && src.startsWith('tch', i)) {
      out += 'っ';
      i++;
      continue;
    }
    // "n'" and "nn" are ん (in "konnichiwa" the second n starts "ni"); so is "n" before a
    // consonant other than y, or at the end.
    if (c === 'n') {
      const n1 = src[i + 1];
      const n2 = src[i + 2];
      if (n1 === "'") {
        out += 'ん';
        i += 2;
        continue;
      }
      if (n1 === 'n') {
        out += 'ん';
        i += n2 && /[aiueoy]/.test(n2) ? 1 : 2;
        continue;
      }
      if (!n1 || !/[aiueoy]/.test(n1)) {
        out += 'ん';
        i++;
        continue;
      }
    }
    let matched = false;
    for (const len of [4, 3, 2, 1]) {
      const piece = src.slice(i, i + len);
      const kana = ROMAJI[piece];
      if (kana) {
        out += kana;
        i += len;
        matched = true;
        break;
      }
    }
    if (!matched) return undefined;
  }
  return out;
}

/** Kana for comparison: katakana as hiragana, long marks and spaces dropped. */
function kanaKey(text: string): string {
  return toHiragana(text.normalize('NFKC')).replace(/[\s・ー〜~]/g, '');
}

// ------------------------------------------------------------------ Chinese

const TONE_MARKS: Record<string, number> = { '\u0304': 1, '\u0301': 2, '\u030c': 3, '\u0300': 4 };

interface Pinyin {
  /** Letters only, ü as v, no spaces or apostrophes. */
  letters: string;
  /** Tones 1–4 in order; neutral tones left out. */
  tones: number[];
  /** Whether any tone was written. */
  toned: boolean;
}

/** Pinyin with tone marks, tone numbers or no tones, read the same way. */
export function readPinyin(text: string): Pinyin | undefined {
  const decomposed = text.normalize('NFKC').toLowerCase().normalize('NFD');
  let letters = '';
  const tones: number[] = [];
  let toned = false;
  for (let i = 0; i < decomposed.length; i++) {
    const c = decomposed[i]!;
    if (c === '\u0308') {
      // ü: the u before it becomes v.
      if (letters.endsWith('u')) letters = letters.slice(0, -1) + 'v';
      continue;
    }
    if (c in TONE_MARKS) {
      tones.push(TONE_MARKS[c]!);
      toned = true;
      continue;
    }
    if (/[1-5]/.test(c)) {
      if (c !== '5') tones.push(Number(c));
      toned = true;
      continue;
    }
    if (c === '0') {
      toned = true;
      continue;
    }
    if (/[a-z]/.test(c)) letters += c === 'ü' ? 'v' : c;
    else if (/[\s'’·-]/.test(c)) continue;
    else return undefined;
  }
  return letters ? { letters: letters.replace(/u:/g, 'v'), tones, toned } : undefined;
}

// ------------------------------------------------------------------ comparison

/** Latin text for a forgiving comparison: width forms, case, ä as ae, ß as ss. */
function latinKey(text: string): string {
  return text
    .normalize('NFKC')
    .toLowerCase()
    .replace(/ä/g, 'ae')
    .replace(/ö/g, 'oe')
    .replace(/ü/g, 'ue')
    .replace(/ß/g, 'ss')
    .replace(/\s+/g, ' ')
    .trim();
}

/** Levenshtein distance between two strings, by code point. */
export function distance(a: string, b: string): number {
  const x = [...a];
  const y = [...b];
  let prev = Array.from({ length: y.length + 1 }, (_, j) => j);
  for (let i = 1; i <= x.length; i++) {
    const row = [i];
    for (let j = 1; j <= y.length; j++) row.push(Math.min(prev[j]! + 1, row[j - 1]! + 1, prev[j - 1]! + (x[i - 1] === y[j - 1] ? 0 : 1)));
    prev = row;
  }
  return prev[y.length]!;
}

/** What was typed against what was expected, letter by letter (longest common subsequence). */
export function diff(typed: string, expected: string): DiffPart[] {
  const a = [...typed];
  const b = [...expected];
  const lcs = Array.from({ length: a.length + 1 }, () => new Array<number>(b.length + 1).fill(0));
  for (let i = a.length - 1; i >= 0; i--) for (let j = b.length - 1; j >= 0; j--) lcs[i]![j] = a[i] === b[j] ? lcs[i + 1]![j + 1]! + 1 : Math.max(lcs[i + 1]![j]!, lcs[i]![j + 1]!);
  const parts: DiffPart[] = [];
  const push = (text: string, op: DiffPart['op']) => {
    const last = parts.at(-1);
    if (last?.op === op) last.text += text;
    else parts.push({ text, op });
  };
  let i = 0;
  let j = 0;
  while (i < a.length || j < b.length) {
    if (i < a.length && j < b.length && a[i] === b[j]) {
      push(a[i]!, 'same');
      i++;
      j++;
    } else if (j < b.length && (i >= a.length || lcs[i]![j + 1]! >= lcs[i + 1]![j]!)) {
      push(b[j]!, 'missing');
      j++;
    } else {
      push(a[i]!, 'extra');
      i++;
    }
  }
  return parts;
}

const result = (verdict: Verdict, expected: string, typed: string, note?: TypedResult['note']): TypedResult => ({
  verdict,
  rating: verdict === 'right' ? 'good' : verdict === 'close' ? 'hard' : 'again',
  expected,
  diff: diff(typed.trim(), expected),
  ...(note && { note }),
});

/** A slip: at most one letter in five (at least one) wrong. */
const slip = (a: string, b: string) => distance(a, b) <= Math.max(1, Math.floor([...b].length / 5));

function compareJapanese(typed: string, want: Expected): TypedResult {
  const plain = typed.normalize('NFKC').replace(/\s+/g, '');
  const reading = want.reading ?? want.headword;
  const shown = want.readingOnly ? reading : want.headword;
  if (!want.readingOnly && plain === want.headword.normalize('NFKC')) return result('right', want.headword, typed);
  const kana = /[a-z]/i.test(plain) ? romajiToKana(plain) : plain;
  const typedKana = kana ? kanaKey(kana) : undefined;
  const wanted = kanaKey(reading);
  if (typedKana && typedKana === wanted) return result('right', want.readingOnly ? reading : shown, kana ?? typed);
  if (typedKana && slip(typedKana, wanted)) return result('close', reading, kana ?? typed, 'spelling');
  if (!want.readingOnly && slip(plain, want.headword)) return result('close', want.headword, typed, 'spelling');
  return result('wrong', shown, kana && /[a-z]/i.test(plain) ? kana : typed);
}

function compareChinese(typed: string, want: Expected): TypedResult {
  const plain = typed.normalize('NFKC').replace(/\s+/g, '');
  if (!want.readingOnly && plain === want.headword.normalize('NFKC')) return result('right', want.headword, typed);
  const reading = want.reading;
  const got = readPinyin(typed);
  const wanted = reading ? readPinyin(reading) : undefined;
  const shown = want.readingOnly || !/\p{Script=Han}/u.test(plain) ? (reading ?? want.headword) : want.headword;
  if (got && wanted) {
    if (got.letters === wanted.letters) {
      if (!got.toned || got.tones.join() === wanted.tones.join()) return result('right', reading!, typed);
      return result('close', reading!, typed, 'tones');
    }
    if (slip(got.letters, wanted.letters)) return result('close', reading!, typed, 'spelling');
  }
  if (!want.readingOnly && /\p{Script=Han}/u.test(plain) && slip(plain, want.headword)) return result('close', want.headword, typed, 'spelling');
  return result('wrong', shown, typed);
}

function compareLatin(typed: string, want: Expected): TypedResult {
  const target = want.readingOnly && want.reading ? want.reading : want.headword;
  let attempt = typed.normalize('NFKC').replace(/\s+/g, ' ').trim();
  // German nouns may be typed with their article.
  if (want.article) {
    const lead = attempt.split(' ');
    if (lead.length > 1 && latinKey(lead[0]!) === latinKey(want.article)) attempt = lead.slice(1).join(' ');
  }
  if (attempt === target) return result('right', target, attempt);
  if (latinKey(attempt) === latinKey(target)) return result('right', target, attempt, attempt.toLowerCase() === target.toLowerCase() ? 'case' : undefined);
  if (slip(latinKey(attempt), latinKey(target))) return result('close', target, attempt, 'spelling');
  return result('wrong', target, attempt);
}

/** Compares what the learner typed with the word (or reading) the card asks for. */
export function compareTyped(typed: string, want: Expected): TypedResult {
  if (!typed.trim()) return result('wrong', want.readingOnly && want.reading ? want.reading : want.headword, '');
  if (want.lang === 'ja') return compareJapanese(typed, want);
  if (want.lang === 'zh' || want.lang.startsWith('zh-')) return compareChinese(typed, want);
  return compareLatin(typed, want);
}
