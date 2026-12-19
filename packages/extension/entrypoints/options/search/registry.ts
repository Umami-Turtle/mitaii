/**
 * UX-10: the settings search's index. Each section declares its settings next to its own file
 * (`sections/<Section>.search.ts`), and `Options.tsx` lists those with the sections, so the search
 * follows the page without a list kept anywhere else.
 *
 * How a new setting registers: add one entry to its section's `.search.ts` file with
 * - `id`: unique, like `watching.autoPause`;
 * - `label`: the catalogue key of the text the page shows as the setting's label (its `FieldLabel`,
 *   or the heading of a group such as a table of shortcuts). The search finds the control on the
 *   page by that text, so the section needs no change;
 * - `hint`: the key of its one-line explanation (the `FieldDescription`, or a new key in
 *   `lib/i18n/en/setup.ts` when the page shows none);
 * - `synonyms` (optional): the key of a comma-separated list of other words people might type, in
 *   the interface language (`setup.syn.*`);
 * - `parent` (optional): the id of the setting that has to be on for this one to show (the search
 *   jumps there while it is hidden).
 * `test/settings-search.test.tsx` checks every key exists in English and German, and that every
 * labelled control the sections draw is registered.
 */
import type { Key } from '../../../lib/i18n/index.ts';

export interface SettingEntry {
  id: string;
  label: Key;
  hint: Key;
  synonyms?: Key;
  parent?: string;
}

export interface SectionSettings {
  /** The section's id (its tab, and `options.html#<id>`). */
  section: string;
  entries: readonly SettingEntry[];
}

export function defineSettings(section: string, entries: readonly SettingEntry[]): SectionSettings {
  return { section, entries };
}

export interface SearchHit {
  section: string;
  entry: SettingEntry;
  score: number;
}

/** Lower case, without accents, ß as ss: "Schrift" finds "schrift", "Farbe" finds "Farbé". */
export function normalize(text: string): string {
  return text
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .toLocaleLowerCase()
    .replace(/ß/g, 'ss')
    .replace(/[“”„"'’‘«»()]/g, '');
}

const words = (text: string) => normalize(text).split(/[\s,.;:/–-]+/).filter(Boolean);

/**
 * Settings matching every word of the query in their label, explanation or synonyms, best first: a
 * word starting a label word counts most, then the label, the synonyms, the explanation. Queries
 * shorter than two characters find nothing.
 */
export function searchSettings(index: readonly SectionSettings[], query: string, say: (key: Key) => string): SearchHit[] {
  const asked = words(query);
  if (normalize(query).trim().length < 2 || !asked.length) return [];
  const hits: SearchHit[] = [];
  let order = 0;
  for (const { section, entries } of index) {
    for (const entry of entries) {
      order++;
      const label = normalize(say(entry.label));
      const labelWords = words(say(entry.label));
      const synonyms = entry.synonyms ? normalize(say(entry.synonyms)) : '';
      const hint = normalize(say(entry.hint));
      let score = 0;
      for (const w of asked) {
        const s = labelWords.some((lw) => lw.startsWith(w)) ? 4 : label.includes(w) ? 3 : synonyms.includes(w) ? 2 : hint.includes(w) ? 1 : 0;
        if (!s) {
          score = 0;
          break;
        }
        score += s;
      }
      if (score) hits.push({ section, entry, score: score * 10000 - order });
    }
  }
  return hits.sort((a, b) => b.score - a.score);
}

/** An entry by its id. */
export function findEntry(index: readonly SectionSettings[], id: string): { section: string; entry: SettingEntry } | undefined {
  for (const { section, entries } of index) {
    const entry = entries.find((e) => e.id === id);
    if (entry) return { section, entry };
  }
  return undefined;
}
