/**
 * The pack's words in frequency order, for the vocabulary check (ONB-02), seeding (KNOW-24) and
 * the starter deck (SRS-28). Pure: takes entries, returns lists.
 *
 * The engine has no call that lists entries by rank, so the background reads every entry once
 * (`onboarding/packs.ts`) and keeps those with a rank up to `MAX_RANK`. The engine call that would
 * replace the scan: `Language.byRank(maxRank) → { id, headword, reading, pos, freq, common, itemKey }[]`,
 * sorted by rank, with the item key computed by the language's own `entry_item_key`.
 */
import type { Entry } from '@mitaii/engine/view';
import { TOP_WORDS } from './vocab-test.ts';

/** Ranks kept: the 10,000 the check covers (the starter deck takes its words from them too). */
export const MAX_RANK = TOP_WORDS;

export interface RankedWord {
  id: number;
  headword: string;
  reading?: string;
  pos: string[];
  rank: number;
  common: boolean;
  /** Knowledge item key, as the analyser keys this word in subtitles. */
  key: string;
}

/**
 * The knowledge item key of an entry. Mirrors the engine's `entry_item_key`
 * (`crates/mitaii-core/src/lang/{support,ja,zh}.rs`): Japanese keys by headword and reading,
 * Chinese by headword, every other language by headword and first part of speech.
 * Checked against the analyser on the real packs in `test/onboarding.test.ts`.
 */
export function entryKey(lang: string, entry: Pick<Entry, 'headword' | 'reading' | 'pos'>): string {
  const join = (d: string | undefined) => (d ? `${entry.headword}|${d}` : entry.headword);
  if (lang === 'ja') return join(entry.reading);
  if (lang === 'zh') return entry.headword;
  return join(entry.pos[0]);
}

/** Names are left out: CC-CEDICT marks them by a capitalised pinyin reading, other packs as `name`. */
function isName(lang: string, e: Pick<Entry, 'pos' | 'reading'>): boolean {
  return e.pos.includes('name') || (lang === 'zh' && /^[A-Z]/.test(e.reading ?? ''));
}

/** Ranked entries, most common first (ties in entry order), without names. */
export function rankedWords(lang: string, entries: Iterable<Entry>, maxRank = MAX_RANK): RankedWord[] {
  const out: RankedWord[] = [];
  for (const e of entries) {
    if (!e.freq || e.freq > maxRank || isName(lang, e)) continue;
    out.push({ id: e.id, headword: e.headword, reading: e.reading || undefined, pos: e.pos, rank: e.freq, common: e.common === true, key: entryKey(lang, e) });
  }
  return out.sort((a, b) => a.rank - b.rank || a.id - b.id);
}

/** Parts of speech that make poor test items: grammar, affixes, names and numbers. */
const NOT_ITEMS = new Set(['name', 'particle', 'aux', 'suffix', 'prefix', 'counter', 'num', 'article', 'symbol', 'phrase', 'intj', 'abbrev', 'punct', 'unc']);

const KANA = /^[぀-ヿーー]+$/;
const CJK = /[㐀-鿿]/;

/**
 * Whether a word makes a fair item for the check and the starter deck: an ordinary word, written
 * the way it is usually written. Japanese needs JMdict's "common" mark (many ranked JMdict entries
 * are rare homographs that share a common word's rank), and at least two characters.
 */
export function isTestWord(lang: string, w: RankedWord): boolean {
  if (w.pos.some((p) => NOT_ITEMS.has(p))) return false;
  const text = w.headword;
  if (/[\s\p{Nd}.,;:!?'"()\-–/]/u.test(text)) return false;
  if (lang === 'ja') return w.common && [...text].length >= 2 && (CJK.test(text) || KANA.test(text));
  if (lang === 'zh') return [...text].every((ch) => CJK.test(ch)) && !/^第|^[一二三四五六七八九十百千万零两]+$/.test(text);
  // W62: Korean and Thai words are short, Thai writes vowels and tones as marks, and scripts without capitals
  // are their own upper case.
  if (lang === 'ko') return [...text].length >= 2 && /^\p{Script=Hangul}+$/u.test(text);
  if (lang === 'th') return [...text].length >= 2 && /^[\p{Script=Thai}\p{M}]+$/u.test(text);
  if (lang === 'ar') return [...text].length >= 3 && /^[\p{Script=Arabic}\p{M}]+$/u.test(text);
  // Spaced languages: a word of letters, not an abbreviation.
  return [...text].length >= 3 && /^\p{L}+$/u.test(text) && text !== text.toUpperCase();
}

/** One candidate per written form (the most common reading or part of speech wins). */
export function distinctTestWords(lang: string, words: readonly RankedWord[]): RankedWord[] {
  const seen = new Set<string>();
  const out: RankedWord[] = [];
  for (const w of words) {
    if (!isTestWord(lang, w)) continue;
    const id = lang === 'de' ? w.headword.toLowerCase() : w.headword;
    if (seen.has(id)) continue;
    seen.add(id);
    out.push(w);
  }
  return out;
}
