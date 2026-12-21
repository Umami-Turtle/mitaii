/**
 * LISTEN-03 (W55): dictation and fill-the-gap answers, compared word by word as forgivingly as typed
 * answers on cards (SRS-18, lib/review/typed.ts): case, accents typed plainly ("ae" for "ä", "ss" for
 * "ß"), full-width forms, punctuation and spacing do not matter; a slip of a letter in five is "nearly";
 * Japanese may be typed in kana or romaji for any word, Chinese in characters or pinyin with or without
 * tones. What the learner missed is returned word by word, so the words not caught by ear can be
 * counted (`listenMiss`, the same event as "Didn't catch that", SUB-16).
 */
import type { Token } from '@mitaii/engine/view';
import { compareTyped, distance, readPinyin, romajiToKana } from '../review/typed.ts';

export type WordVerdict = 'right' | 'close' | 'missed';

export interface DictatedWord {
  /** The word as heard (written in the line), its place in the line, and its knowledge key. */
  text: string;
  start: number;
  end: number;
  key?: string;
  verdict: WordVerdict;
}

export interface Dictation {
  words: DictatedWord[];
  /** Typed words that are not in the line. */
  extra: string[];
  /** Share of the line's words caught (a near miss counts half), 0–1; "close" from 0.6 (**Assumed**). */
  score: number;
  verdict: 'right' | 'close' | 'wrong';
}

const UNSPACED = new Set(['ja', 'zh', 'yue']);
const base = (lang: string) => lang.toLowerCase().split(/[-_]/)[0]!;
const toHiragana = (text: string) => text.replace(/[ァ-ヶ]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0x60));
const latinKey = (text: string) => text.normalize('NFKC').toLowerCase().replace(/ä/g, 'ae').replace(/ö/g, 'oe').replace(/ü/g, 'ue').replace(/ß/g, 'ss').normalize('NFKD').replace(/\p{M}/gu, '');
const slip = (a: string, b: string) => distance(a, b) <= Math.max(1, Math.floor([...b].length / 5));
/** Letters and numbers only. */
const bare = (text: string) => text.normalize('NFKC').replace(/[^\p{L}\p{N}]+/gu, '');

/** The words of a line to dictate: the engine's word tokens, or the line split at spaces when there are none. */
export function lineWords(line: string, tokens: readonly Token[] | undefined): { text: string; start: number; end: number; key?: string; reading?: string }[] {
  const words = (tokens ?? []).filter((t) => t.isWord && t.partOf == null).map((t) => ({ text: line.slice(t.start, t.end), start: t.start, end: t.end, key: t.itemKey, reading: t.reading }));
  if (words.length) return words;
  const out: { text: string; start: number; end: number }[] = [];
  for (const m of line.matchAll(/[\p{L}\p{N}][\p{L}\p{N}'’-]*/gu)) out.push({ text: m[0], start: m.index!, end: m.index! + m[0].length });
  return out;
}

function summary(words: DictatedWord[], extra: string[]): Dictation {
  const caught = words.reduce((n, w) => n + (w.verdict === 'right' ? 1 : w.verdict === 'close' ? 0.5 : 0), 0);
  const score = words.length ? caught / words.length : 0;
  const verdict = words.every((w) => w.verdict === 'right') && !extra.length ? 'right' : score >= 0.6 ? 'close' : 'wrong';
  return { words, extra, score, verdict };
}

/** Spaced languages: typed words aligned with the line's words (longest common run), each judged as a typed answer. */
function compareSpaced(typed: string, expected: ReturnType<typeof lineWords>, lang: string): Dictation {
  const got = [...typed.matchAll(/[\p{L}\p{N}][\p{L}\p{N}'’-]*/gu)].map((m) => m[0]);
  const match = (g: string, e: string) => {
    const r = compareTyped(g, { lang, headword: e });
    return r.verdict === 'wrong' ? 0 : r.verdict === 'right' ? 2 : 1;
  };
  const n = expected.length;
  const m = got.length;
  // Best alignment: right words weigh 2, near misses 1.
  const score = Array.from({ length: n + 1 }, () => new Array<number>(m + 1).fill(0));
  for (let i = n - 1; i >= 0; i--)
    for (let j = m - 1; j >= 0; j--) {
      const s = match(got[j]!, expected[i]!.text);
      score[i]![j] = Math.max(score[i + 1]![j]!, score[i]![j + 1]!, s ? s + score[i + 1]![j + 1]! : 0);
    }
  const words: DictatedWord[] = [];
  const extra: string[] = [];
  let i = 0;
  let j = 0;
  while (i < n) {
    const e = expected[i]!;
    const s = j < m ? match(got[j]!, e.text) : 0;
    if (j < m && s && score[i]![j] === s + score[i + 1]![j + 1]!) {
      words.push({ ...e, verdict: s === 2 ? 'right' : 'close' });
      i++;
      j++;
    } else if (j < m && score[i]![j + 1]! >= score[i + 1]![j]!) {
      extra.push(got[j++]!);
    } else {
      words.push({ ...e, verdict: 'missed' });
      i++;
    }
  }
  while (j < m) extra.push(got[j++]!);
  return summary(words.map(({ text, start, end, key, verdict }) => ({ text, start, end, ...(key && { key }), verdict })), extra);
}

/** Japanese and Chinese: the line's words found in order in what was typed, as written or as read. */
function compareUnspaced(typed: string, expected: ReturnType<typeof lineWords>, lang: string): Dictation {
  const ja = lang === 'ja';
  let text = bare(typed);
  if (ja && /[a-z]/i.test(text)) text = romajiToKana(text.toLowerCase()) ?? text;
  if (ja) text = toHiragana(text);
  const pinyin = !ja && /^[a-z0-9üv:]+$/i.test(text) ? readPinyin(typed)?.letters : undefined;
  const words: DictatedWord[] = [];
  let at = 0;
  const forms = (w: (typeof expected)[number]) => {
    const written = bare(w.text);
    if (ja) return [toHiragana(written), w.reading ? toHiragana(bare(w.reading)) : ''].filter(Boolean);
    if (pinyin !== undefined) return [w.reading ? (readPinyin(w.reading)?.letters ?? '') : ''].filter(Boolean);
    return [written];
  };
  const hay = pinyin ?? text;
  for (const w of expected) {
    const options = forms(w);
    let found = -1;
    let len = 0;
    for (const f of options) {
      const i = hay.indexOf(f, at);
      // A word may be preceded by a few stray characters, not by a whole other sentence.
      if (i >= 0 && i - at <= Math.max(3, f.length) && (found < 0 || i < found)) {
        found = i;
        len = f.length;
      }
    }
    const entry = { text: w.text, start: w.start, end: w.end, ...(w.key && { key: w.key }) };
    if (found >= 0) {
      words.push({ ...entry, verdict: 'right' });
      at = found + len;
      continue;
    }
    // A near miss: the next stretch of the same length is one character off.
    const near = options.find((f) => f.length >= 2 && slip(hay.slice(at, at + f.length), f));
    if (near) {
      words.push({ ...entry, verdict: 'close' });
      at += near.length;
    } else words.push({ ...entry, verdict: 'missed' });
  }
  const rest = hay.slice(at);
  return summary(words, rest ? [rest] : []);
}

/** Compares a typed line with the line heard. `tokens` are the line's tokens from the engine. */
export function compareDictation(typed: string, line: string, lang: string, tokens?: readonly Token[]): Dictation {
  const expected = lineWords(line, tokens);
  if (!typed.trim()) return summary(expected.map((w) => ({ text: w.text, start: w.start, end: w.end, ...(w.key && { key: w.key }), verdict: 'missed' })), []);
  return UNSPACED.has(base(lang)) ? compareUnspaced(typed, expected, base(lang)) : compareSpaced(typed, expected, base(lang));
}

/** Fill the gap: one word typed for the gap, compared as a typed answer (its written form or its reading). */
export function compareGap(typed: string, word: { text: string; reading?: string; lemma?: string }, lang: string): 'right' | 'close' | 'wrong' {
  const tries = [word.text, word.lemma].filter((x): x is string => Boolean(x));
  let best: 'right' | 'close' | 'wrong' = 'wrong';
  for (const headword of tries) {
    const r = compareTyped(typed, { lang: base(lang), headword, reading: word.reading });
    if (r.verdict === 'right') return 'right';
    if (r.verdict === 'close') best = 'close';
  }
  if (best === 'wrong' && !UNSPACED.has(base(lang)) && slip(latinKey(bare(typed)), latinKey(bare(word.text)))) best = 'close';
  return best;
}

/** Which word of a line to blank for "fill the gap": the least known word that is a real word, longest first. */
export function gapWord(line: string, tokens: readonly Token[], stateOf: (key: string) => string | undefined): number | undefined {
  const rank = (state: string | undefined) => (state === undefined || state === 'new' ? 0 : state === 'seen' ? 1 : state === 'lookedUp' ? 2 : state === 'learning' ? 3 : 4);
  let best: number | undefined;
  let bestScore = Infinity;
  tokens.forEach((t, i) => {
    if (!t.isWord || !t.itemKey || t.partOf != null || /^\p{N}+$/u.test(t.text) || /name|proper/i.test(t.pos ?? '')) return;
    const state = stateOf(t.itemKey);
    if (state === 'ignored') return;
    const score = rank(state) * 100 - [...line.slice(t.start, t.end)].length;
    if (score < bestScore) {
      bestScore = score;
      best = i;
    }
  });
  return best;
}

/** The speed ladder's steps (LISTEN-03): the same line slower, at speed, faster. */
export const LADDER = [0.75, 1, 1.25] as const;
