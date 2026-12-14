/**
 * AI translation of dictionary meanings (LANG-04), as the gloss layer's translator
 * (`setGlossTranslator` in lib/gloss-language.ts).
 *
 * Meanings are only translated when the learner asks, in the word popup ("Translate with AI", which
 * sends `ai:translateGloss`; each answer is cached per word and sense). This translator never asks
 * the provider: when entries are read it lays the translations already in the cache over English
 * fallback meanings, so a word translated once reads in the learner's language everywhere after,
 * at no cost. Nothing happens while AI help is off.
 *
 * A translated sense keeps its English in `aiSource` and carries the tag `AI translation`, so every
 * view that lists a sense's tags labels it.
 */
import type { Entry } from '@mitaii/engine/view';
import { cacheGet, glossKey } from './cache.ts';
import { AI_TRANSLATION_LABEL } from './client.ts';
import { loadAiSettings } from './settings.ts';
import { senseSource, type TranslatedSense } from './translated-sense.ts';

export { isAiTranslated, senseSource, type TranslatedSense } from './translated-sense.ts';

/** The cache key of a sense's translation; the same one `ai:translateGloss` writes. */
export function senseKey(packLang: string, learnerLang: string, entryId: number, sense: number, source: string): string {
  return glossKey(packLang, learnerLang, entryId, sense, source);
}

/** Lays cached translations over `entries`; `lookup` is the cache (injectable for tests). */
export async function applyCachedTranslations(
  entries: Entry[],
  learnerLang: string,
  packLang: string,
  lookup: (keys: string[]) => Promise<Map<string, { gloss: string }>> = (keys) => cacheGet('glosses', keys),
): Promise<Entry[]> {
  const keys = entries.flatMap((e) => e.senses.map((s, i) => senseKey(packLang, learnerLang, e.id, i, senseSource(s))));
  if (!keys.length) return entries;
  const found = await lookup(keys);
  if (!found.size) return entries;
  return entries.map((e) => {
    let translated = 0;
    const senses = e.senses.map((s, i): TranslatedSense => {
      const source = senseSource(s);
      const hit = found.get(senseKey(packLang, learnerLang, e.id, i, source));
      if (!hit) return s;
      translated++;
      return { ...s, glosses: [hit.gloss], tags: [...(s.tags ?? []).filter((t) => t !== AI_TRANSLATION_LABEL), AI_TRANSLATION_LABEL], aiSource: source };
    });
    if (!translated) return e;
    // Every meaning in the learner's language now: no longer an English fallback.
    return { ...e, senses, ...(translated === e.senses.length && { glossLang: learnerLang }) };
  });
}

/** The translator registered with the gloss layer (lib/ai/handler.ts). */
export async function cachedGlossTranslator(entries: Entry[], learnerLang: string, packLang: string): Promise<Entry[]> {
  if (!(await loadAiSettings()).enabled) return entries;
  return applyCachedTranslations(entries, learnerLang, packLang);
}
