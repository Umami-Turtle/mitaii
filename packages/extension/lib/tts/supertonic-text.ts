/**
 * What Supertonic 3 reads (pure functions, no I/O). Supertonic takes plain text, wrapped in a
 * language tag, one character per symbol (`unicode_indexer.json`), with the normalisation of its own
 * front end (supertone-inc/supertonic `web/helper.js`, MIT): NFKD, a few symbols replaced, spaces
 * tidied, and a full stop added when the text has no final punctuation.
 *
 * It reads kanji itself and sometimes wrongly (東京 as 今日 in our test), so Japanese is given the ja
 * pack's kana readings instead (docs/offline-speech.md).
 */
import type { Token } from '@mitaii/engine/view';
import { surfaceReading } from './phonemes.ts';

const KANA_ONLY = /^[ぁ-ゟ゠-ヿー]+$/u;

/** A Japanese line's tokens as kana: each word's reading, punctuation as written; a word without a reading stays as written. */
export function supertonicJapanese(tokens: readonly Token[], fallback: string): string {
  if (!tokens.length) return fallback;
  return tokens
    .map((token) => {
      if (!token.isWord || KANA_ONLY.test(token.text)) return token.text;
      return surfaceReading(token) ?? token.text;
    })
    .join('');
}

/** Supertonic's own clean-up of text before it is read (`preprocessText` in its web helper). */
export function supertonicPreprocess(text: string, lang: string): string {
  let out = text.normalize('NFKD');
  out = out.replace(/[\u{1F600}-\u{1F64F}\u{1F300}-\u{1F5FF}\u{1F680}-\u{1F6FF}\u{1F700}-\u{1F77F}\u{1F780}-\u{1F7FF}\u{1F800}-\u{1F8FF}\u{1F900}-\u{1F9FF}\u{1FA00}-\u{1FA6F}\u{1FA70}-\u{1FAFF}\u{2600}-\u{26FF}\u{2700}-\u{27BF}\u{1F1E6}-\u{1F1FF}]+/gu, '');
  const replacements: Record<string, string> = {
    '–': '-', '‑': '-', '—': '-', _: ' ', '“': '"', '”': '"', '‘': "'", '’': "'", '´': "'", '`': "'",
    '[': ' ', ']': ' ', '|': ' ', '/': ' ', '#': ' ', '→': ' ', '←': ' ',
  };
  for (const [from, to] of Object.entries(replacements)) out = out.replaceAll(from, to);
  out = out.replace(/[♥☆♡©\\]/g, '');
  out = out.replaceAll('@', ' at ').replaceAll('e.g.,', 'for example, ').replaceAll('i.e.,', 'that is, ');
  out = out.replace(/ ([,.!?;:'])/g, '$1');
  out = out.replace(/""+/g, '"').replace(/''+/g, "'");
  out = out.replace(/\s+/g, ' ').trim();
  if (!/[.!?;:,'")\]}…。」』】〉》›»]$/u.test(out)) out += '.';
  return `<${lang}>${out}</${lang}>`;
}

/** Splits text into pieces Supertonic reads well: at sentence ends, at most `max` characters each (120 for Japanese). */
export function supertonicChunks(text: string, lang: string): string[] {
  const max = lang === 'ja' || lang === 'ko' ? 120 : 300;
  const sentences = text.match(/[^。！？.!?]+[。！？.!?]*\s*/gu)?.map((s) => s.trim()).filter(Boolean) ?? [];
  const out: string[] = [];
  let current = '';
  for (const sentence of sentences) {
    if (current && current.length + sentence.length + 1 > max) {
      out.push(current);
      current = '';
    }
    current = current ? `${current} ${sentence}` : sentence;
  }
  if (current) out.push(current);
  return out.flatMap((c) => (c.length > max ? [c.slice(0, max)] : [c]));
}

/** Supertonic's symbol ids for preprocessed text: one per UTF-16 unit, -1 when unknown (as upstream). */
export function supertonicIds(text: string, indexer: readonly number[]): number[] {
  const ids: number[] = [];
  for (let i = 0; i < text.length; i++) {
    const code = text.codePointAt(i)!;
    ids.push(code < indexer.length ? indexer[code]! : -1);
  }
  return ids;
}
