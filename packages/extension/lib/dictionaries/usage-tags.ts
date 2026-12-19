/**
 * W45 (DICT-21): usage tags. Dictionaries mark some senses as slang, vulgar, old, formal, regional...,
 * each in its own codes: JMdict's (`vulg`, `sl`, `arch`, `col`, `hon`...), Wiktionary's words (`vulgar`,
 * `colloquial`, `Austria`...) and whatever an imported Yomitan dictionary uses (usually JMdict's). They
 * are shown as small chips with a translated name, only when a sense carries one, never as the raw
 * code. The quick popup shows only the ones a learner must not miss (`IMPORTANT`).
 *
 * Parts of speech, subject fields and the like are not usage tags; `splitUsage` leaves them as they were.
 */
import { h } from '../dom.ts';
import { t } from '../i18n/core.ts';

export const USAGE_KINDS = [
  'vulgar',
  'slang',
  'derogatory',
  'archaic',
  'obsolete',
  'dated',
  'historical',
  'formal',
  'polite',
  'humble',
  'honorific',
  'colloquial',
  'jocular',
  'childish',
  'literary',
  'poetic',
  'rare',
  'regional',
  'austria',
  'switzerland',
  'euphemistic',
  'sensitive',
  'abbreviation',
  'figurative',
] as const;
export type UsageKind = (typeof USAGE_KINDS)[number];

/** What the quick popup shows: a learner should know before using the word. */
export const IMPORTANT: ReadonlySet<UsageKind> = new Set(['vulgar', 'slang', 'derogatory', 'archaic', 'obsolete']);

/** Codes and words of the packs (JMdict, German Wiktionary) and Yomitan dictionaries, lower case. */
const CODES: Record<string, UsageKind> = {
  vulg: 'vulgar',
  vulgar: 'vulgar',
  'x': 'vulgar',
  sl: 'slang',
  slang: 'slang',
  'net-sl': 'slang',
  'm-sl': 'slang',
  derog: 'derogatory',
  derogatory: 'derogatory',
  pejorative: 'derogatory',
  arch: 'archaic',
  archaic: 'archaic',
  obs: 'obsolete',
  obsolete: 'obsolete',
  dated: 'dated',
  hist: 'historical',
  historical: 'historical',
  form: 'formal',
  formal: 'formal',
  pol: 'polite',
  hum: 'humble',
  hon: 'honorific',
  col: 'colloquial',
  colloquial: 'colloquial',
  informal: 'colloquial',
  fam: 'colloquial',
  joc: 'jocular',
  jocular: 'jocular',
  humorous: 'jocular',
  chn: 'childish',
  childish: 'childish',
  literary: 'literary',
  poet: 'poetic',
  poetic: 'poetic',
  rare: 'rare',
  regional: 'regional',
  dialectal: 'regional',
  dial: 'regional',
  austria: 'austria',
  austrian: 'austria',
  switzerland: 'switzerland',
  swiss: 'switzerland',
  euph: 'euphemistic',
  euphemistic: 'euphemistic',
  sens: 'sensitive',
  abbr: 'abbreviation',
  abbreviation: 'abbreviation',
  figuratively: 'figurative',
  figurative: 'figurative',
};

/** The usage kind of a tag, or undefined when it is not one. */
export function usageKind(tag: string): UsageKind | undefined {
  return CODES[tag.trim().toLowerCase()];
}

/** A sense's tags split into usage kinds (each once, in a fixed order) and everything else, as given. */
export function splitUsage(tags: readonly string[] | undefined): { usage: UsageKind[]; other: string[] } {
  const found = new Set<UsageKind>();
  const other: string[] = [];
  for (const tag of tags ?? []) {
    const kind = usageKind(tag);
    if (kind) found.add(kind);
    else other.push(tag);
  }
  return { usage: USAGE_KINDS.filter((k) => found.has(k)), other };
}

/** The usage kinds the quick popup shows for these tags. */
export function importantUsage(tags: readonly string[] | undefined): UsageKind[] {
  return splitUsage(tags).usage.filter((k) => IMPORTANT.has(k));
}

/** A usage kind in the interface language. */
export const usageLabel = (kind: UsageKind): string => t(`usage.${kind}`);

/** Chips for usage kinds (framework-free, for the word popup); null when there are none. */
export function usageChips(kinds: readonly UsageKind[]): HTMLElement | null {
  if (!kinds.length) return null;
  const el = h('span', 'usage-tags', ...kinds.map((k) => h('span', `usage-tag usage-${k}${IMPORTANT.has(k) ? ' important' : ''}`, usageLabel(k))));
  return el;
}
