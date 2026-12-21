/**
 * Word families (KNOW-20, W54), in the background: knowing *entscheiden* makes *Entscheidung* more
 * likely understood. Only where a link exists: the parts of a compound the analyser split (LANG-22,
 * given by the caller from the token), the same lemma as another part of speech, or a regular
 * derivation (`knowledge/family.rs`; **Assumed** rules for German and Japanese, as the packs carry
 * no derivation data yet). A relative only ever names an item the learner has a record of.
 *
 * It is a hint in the word panel ("You know entscheiden."), never "known": the family lifts the
 * estimate shown (`familyEstimate`, capped below "known") and nothing is recorded.
 */
import { familyEstimate, familyRelatives, type FamilyRelative, type KnowledgeState } from '@mitaii/engine';
import { knowledgeFor } from '../db.ts';
import { engineReady } from '../languages.ts';

export interface KnownRelative extends FamilyRelative {
  state: KnowledgeState;
  pKnown: number;
}

export interface FamilyHint {
  /** Relatives the learner knows, best first. */
  known: KnownRelative[];
  /** The word's own estimate, and lifted by its family (never to "known"). */
  own: number;
  estimate: number;
}

/** A relative counts as known when its state is known (taken as known or confirmed) or a mature card says so. */
const knows = (state: KnowledgeState, pKnown: number) => state === 'known' || pKnown >= 0.85;

/**
 * The family hint of `key`. `parts`: the item keys and lemmas of the compound parts the analyser
 * split the word into, when it did.
 */
export async function familyHint(lang: string, key: string, parts: readonly { key: string; lemma: string }[] = []): Promise<FamilyHint> {
  await engineReady();
  const relatives: FamilyRelative[] = [...parts.filter((p) => p.key && p.key !== key).map((p) => ({ key: p.key, lemma: p.lemma, link: 'part' as const })), ...familyRelatives(lang, key)];
  const unique = relatives.filter((r, i) => relatives.findIndex((o) => o.key === r.key) === i);
  const records = await knowledgeFor(lang, [key, ...unique.map((r) => r.key)]);
  const known: KnownRelative[] = [];
  for (const r of unique) {
    const record = records.get(r.key);
    if (record && knows(record.state, record.pKnown ?? 0)) known.push({ ...r, state: record.state, pKnown: record.pKnown ?? 0 });
  }
  known.sort((a, b) => b.pKnown - a.pKnown);
  const own = records.get(key)?.pKnown ?? 0;
  return { known, own, estimate: familyEstimate(own, known.map((k) => k.pKnown)) };
}
