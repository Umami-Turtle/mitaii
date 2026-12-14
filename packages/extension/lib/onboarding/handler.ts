/**
 * Background messages of onboarding and the per-video estimate (`onboarding:*`), listed in
 * `lib/modules/index.ts`. Pages call them through `messages.ts`.
 *
 * - `onboarding:prepare` `{lang, seed?}` → `PrepareResult`: words and pseudo-words for one check.
 * - `onboarding:seed` `{lang, seedRank, bands}` → `SeedOutcome`: words up to `seedRank` become
 *   known (assumed); earlier seeding above it is taken back (KNOW-24).
 * - `onboarding:starter` `{lang, count}` → `StarterResult`: the starter deck (SRS-28).
 * - `onboarding:videoComprehension` `{lang, lines, since}` → `VideoComprehension` (DISC-01).
 * - `onboarding:tiers` `{langs}` → `LanguageSupport[]`: each language's support tier now, and
 *   once its pack is downloaded (LANG-02).
 */
import { languageInfo } from '@mitaii/engine';
import { engineReady, packInfo } from '../languages.ts';
import type { ModuleHandler, ModuleMessage } from '../modules/types.ts';
import { PACK_LANGUAGES } from '../packs/handler.ts';
import { videoComprehension } from './comprehension.ts';
import { packWords } from './packs.ts';
import { seedKnowledge, unseedAbove } from './seed.ts';
import { loadOnboarding, updateOnboarding } from './settings.ts';
import { addStarterDeck, STARTER_SIZES } from './starter.ts';
import { languageSupport, type LanguageSupport, type TierSources } from './tiers.ts';
import { BANDS, bandOf, seededRandom, shuffled, TOP_WORDS, type TestPool } from './vocab-test.ts';

/** Words per band and pseudo-words sent for one check: more than it asks, so each run differs. */
const WORDS_PER_BAND = 12;
const PSEUDO_PER_CHECK = 14;

export type PrepareResult = { state: 'ready'; pool: TestPool } | { state: 'noPack' };

export interface SeedOutcome {
  seeded: number;
  kept: number;
  unseeded: number;
  at: number;
}

function str(value: unknown, field: string): string {
  if (typeof value !== 'string' || !value) throw new Error(`onboarding: "${field}" must be a non-empty string`);
  return value;
}

function num(value: unknown, field: string): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) throw new Error(`onboarding: "${field}" must be a number`);
  return value;
}

export async function prepare(lang: string, seed = Date.now()): Promise<PrepareResult> {
  const pack = await packWords(lang);
  if (!pack) return { state: 'noPack' };
  const random = seededRandom(seed);
  const bands = BANDS.map((_, b) =>
    shuffled(
      pack.testWords.filter((w) => bandOf(w.rank) === b),
      random,
    )
      .slice(0, WORDS_PER_BAND)
      .map((w) => ({ text: w.headword, rank: w.rank })),
  );
  return { state: 'ready', pool: { lang, bands, pseudo: shuffled(pack.pseudo, random).slice(0, PSEUDO_PER_CHECK) } };
}

export async function seed(lang: string, seedRank: number, bands: readonly number[]): Promise<SeedOutcome> {
  const pack = await packWords(lang);
  if (!pack) throw new Error('onboarding: no dictionary for this language yet');
  const rank = Math.max(0, Math.min(TOP_WORDS, Math.round(seedRank)));
  const unseeded = await unseedAbove(lang, pack.words, rank, (await loadOnboarding()).seedTimes[lang] ?? []);
  const result = await seedKnowledge(lang, pack.words, rank, (r) => bands[bandOf(r)] ?? 1);
  if (result.seeded) await updateOnboarding((s) => ({ ...s, seedTimes: { ...s.seedTimes, [lang]: [...(s.seedTimes[lang] ?? []), result.at] } }));
  return { ...result, unseeded };
}

export async function starter(lang: string, count: number) {
  const pack = await packWords(lang);
  if (!pack) throw new Error('onboarding: no dictionary for this language yet');
  const size = STARTER_SIZES.find((s) => s === count) ?? Math.max(1, Math.min(300, Math.round(count)));
  const result = await addStarterDeck(lang, pack.testWords, size);
  await updateOnboarding((s) => ({ ...s, starter: { ...s.starter, [lang]: { at: Date.now(), added: (s.starter[lang]?.added ?? 0) + result.added } } }));
  return result;
}

/** The engine decides the tier; the pack store says what is installed and what could be. */
const tierSources: TierSources = {
  tierOf: (lang, hasPack) => languageInfo(lang, hasPack).tier,
  pack: async (lang) => {
    const info = await packInfo(lang);
    return { installed: info.source !== 'none', available: Boolean(info.latest) || PACK_LANGUAGES.includes(lang) };
  },
};

export async function tiers(langs: string[], sources: TierSources = tierSources): Promise<LanguageSupport[]> {
  await engineReady();
  return Promise.all(langs.map((lang) => languageSupport(lang, sources)));
}

async function handle(message: ModuleMessage): Promise<unknown> {
  switch (message.type) {
    case 'onboarding:prepare':
      return prepare(str(message.lang, 'lang'), typeof message.seed === 'number' ? message.seed : undefined);
    case 'onboarding:seed': {
      const bands = Array.isArray(message.bands) ? message.bands.map((b) => (typeof b === 'number' && Number.isFinite(b) ? b : 1)) : [];
      return seed(str(message.lang, 'lang'), num(message.seedRank, 'seedRank'), bands);
    }
    case 'onboarding:starter':
      return starter(str(message.lang, 'lang'), num(message.count, 'count'));
    case 'onboarding:videoComprehension': {
      const lines = message.lines;
      if (!Array.isArray(lines) || !lines.every((l) => typeof l === 'string')) throw new Error('onboarding: "lines" must be a list of strings');
      return videoComprehension(str(message.lang, 'lang'), lines as string[], num(message.since, 'since'));
    }
    case 'onboarding:tiers': {
      const langs = message.langs;
      if (!Array.isArray(langs) || !langs.every((l) => typeof l === 'string' && l)) throw new Error('onboarding: "langs" must be a list of language codes');
      return tiers(langs as string[]);
    }
    default:
      throw new Error(`onboarding: unknown message ${message.type}`);
  }
}

const MESSAGES = new Set(['onboarding:prepare', 'onboarding:seed', 'onboarding:starter', 'onboarding:videoComprehension', 'onboarding:tiers']);

export const onboardingHandler: ModuleHandler = (message: ModuleMessage) => (MESSAGES.has(message?.type) ? handle(message) : undefined);
