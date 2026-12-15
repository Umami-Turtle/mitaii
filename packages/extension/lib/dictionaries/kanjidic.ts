/**
 * KANJIDIC2 in the Japanese pack (DICT-04): one entry per kanji, written by `crates/mitaii-pack/src/kanjidic.rs`,
 * stored under a key no text contains (`KANJI_KEY_PREFIX` + the character), with `pos: ['kanji']`.
 * English meanings are its senses; on/kun readings, strokes, school grade, the old JLPT level, the
 * newspaper frequency rank and meanings in French, Spanish and Portuguese are in `info`.
 *
 * Pure helpers (`kanjiFacts`) are shared by the background (which fetches the entries) and the word
 * panel (which draws them, `render.ts`); `kanjidicEntries` runs in the background only.
 */
import type { Entry } from '@mitaii/engine/view';

/** Must match `KEY_PREFIX` in `crates/mitaii-pack/src/kanjidic.rs`. */
export const KANJI_KEY_PREFIX = '\u0001kanji:';

/** Languages KANJIDIC2 has meanings in besides English, kept in `info` as `meanings-<lang>`. */
export const KANJIDIC_MEANING_LANGS = ['fr', 'es', 'pt'] as const;

export const kanjiKey = (char: string) => `${KANJI_KEY_PREFIX}${char}`;

/** True for an entry that is a kanji's KANJIDIC entry rather than a word. */
export const isKanjiEntry = (entry: Entry | undefined): boolean => entry?.pos[0] === 'kanji';

/** What the panel shows of a kanji. Numbers are absent when KANJIDIC has none. */
export interface KanjiFacts {
  on: string[];
  /** With KANJIDIC's "." before the okurigana: "かた.る". */
  kun: string[];
  meanings: string[];
  strokes?: number;
  /** 1–6: school year; 8: other everyday (Jōyō) kanji; 9–10: used in names (Jinmeiyō). */
  grade?: number;
  /** The JLPT levels from before 2010, 4 (easiest) to 1. */
  jlpt?: number;
  /** Rank among the 2,500 kanji most used in newspapers. */
  frequency?: number;
}

const list = (v: string | string[] | undefined): string[] => (Array.isArray(v) ? v : v ? [v] : []);
const num = (v: string | string[] | undefined): number | undefined => {
  const n = Number(list(v)[0]);
  return Number.isFinite(n) && n > 0 ? n : undefined;
};

/** A KANJIDIC entry's facts, its meanings in `glossLang` when KANJIDIC has them there, else in English. */
export function kanjiFacts(entry: Entry, glossLang?: string): KanjiFacts {
  const info = entry.info ?? {};
  const own = glossLang && glossLang !== 'en' ? list(info[`meanings-${glossLang}`]) : [];
  const english = entry.senses.flatMap((s) => s.glosses);
  const facts: KanjiFacts = { on: list(info.on), kun: list(info.kun), meanings: own.length ? own : english };
  const add = (key: 'strokes' | 'grade' | 'jlpt' | 'frequency') => {
    const n = num(info[key]);
    if (n !== undefined) facts[key] = n;
  };
  add('strokes');
  add('grade');
  add('jlpt');
  add('frequency');
  return facts;
}

/**
 * The entry as the panel should get it: its senses in the learner's language when KANJIDIC has
 * meanings there (marked with `glossLang`), so the panel needs no settings of its own.
 */
export function inLanguage(entry: Entry, glossLang: string): Entry {
  if (glossLang === 'en') return entry;
  const own = list(entry.info?.[`meanings-${glossLang}`]);
  return own.length ? { ...entry, senses: [{ glosses: own }], glossLang } : entry;
}

/** Background: the KANJIDIC entry of each character the pack has one for. */
export async function kanjidicEntries(
  lang: string,
  chars: string[],
  lookup: (lang: string, keys: string[]) => Promise<Map<string, Entry[]>>,
  glossLang: string,
): Promise<Record<string, Entry>> {
  if (lang !== 'ja' || !chars.length) return {};
  const found = await lookup(lang, chars.map(kanjiKey));
  const out: Record<string, Entry> = {};
  for (const c of chars) {
    const entry = found.get(kanjiKey(c))?.find(isKanjiEntry);
    if (entry) out[c] = inLanguage(entry, glossLang);
  }
  return out;
}
