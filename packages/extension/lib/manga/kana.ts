/**
 * W59 (MANGA-04): furigana read from a scan often loses its small kana: the recogniser reads ょ as よ
 * and っ as つ in glyphs 12 pixels high (きよう for きょう). Such a reading is matched to the
 * dictionary's with small kana folded into large ones, and the dictionary's spelling is kept.
 */
import type { Entry, Token } from '@mitaii/engine/view';
import { toHiragana } from '../dictionaries/yomitan.ts';
import { entryForReading } from '../reader/words.ts';

const SMALL = 'ぁぃぅぇぉっゃゅょゎゕゖ';
const LARGE = 'あいうえおつやゆよわかけ';

/** Hiragana with small kana written large (きょう → きよう), for comparing readings. */
export function foldSmallKana(text: string): string {
  return [...toHiragana(text)].map((c) => {
    const i = SMALL.indexOf(c);
    return i < 0 ? c : LARGE[i]!;
  }).join('');
}

/** Whether two readings are the same but for small kana. */
export function sameButSmallKana(a: string, b: string): boolean {
  return foldSmallKana(a) === foldSmallKana(b);
}

/**
 * The entry a reading from a scan names, and the reading to show: an exact match first (as
 * `entryForReading`), then one that differs only in small kana, whose own reading is then used.
 */
export function entryForScanReading(token: Pick<Token, 'text' | 'lemma'>, reading: string, entries: readonly Entry[]): { entry?: Entry; reading: string } {
  const exact = entryForReading(token, reading, entries);
  if (exact) return { entry: exact, reading };
  const folded = foldSmallKana(reading);
  const near = entries.find((e) => e.reading && foldSmallKana(e.reading) === folded);
  return near ? { entry: near, reading: toHiragana(near.reading!) } : { reading };
}
