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
 * - `onboarding:level` `{lang, level}` → `SeedOutcome`: the words of a level, or the most common ones up
 *   to it, are taken as known (ONB-11, ONB-12); earlier level seeding above it is taken back.
 * - `onboarding:pastePreview` `{lang, text}` → `PastePreview`: the words of a pasted text (ONB-08).
 * - `onboarding:seedKeys` `{lang, keys}` → `SeedOutcome`: those words taken as known (ONB-08).
 * - `onboarding:undoSeed` `{lang, at}` → `{ undone }`: one seeding taken back (ONB-08, ONB-11).
 */
import { classifyTokens, languageInfo } from '@mitaii/engine';
import { analyzeLines, engineReady, packInfo } from '../languages.ts';
import { levelKeys } from './level-lists.ts';
import { findLevel, LEVEL_P_KNOWN, levelSeedRank } from './levels.ts';
import type { ModuleHandler, ModuleMessage } from '../modules/types.ts';
import { PACK_LANGUAGES } from '../packs/handler.ts';
import { videoComprehension } from './comprehension.ts';
import { packWords } from './packs.ts';
import { LEVEL_SOURCE, PASTE_SOURCE, seedKeys, seedKnowledge, undoSeeding, unseedAbove, unseedExcept } from './seed.ts';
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

/** ONB-11: the words up to a level taken as known; a lower level than before takes back the rest. */
export async function seedLevel(lang: string, name: string): Promise<SeedOutcome> {
  const level = findLevel(lang, name);
  if (!level) throw new Error(`onboarding: no level "${name}" for ${lang}`);
  const pack = await packWords(lang);
  if (!pack) throw new Error('onboarding: no dictionary for this language yet');
  // ONB-12: the level's own words where it has a list, else the most common words up to a share of its size.
  const listed = await levelKeys(lang, name);
  const rank = levelSeedRank(level);
  const earlier = (await loadOnboarding()).levelTimes[lang] ?? [];
  const unseeded = listed ? await unseedExcept(lang, listed, earlier) : await unseedAbove(lang, pack.words, rank, earlier);
  const result = listed
    ? await seedKeys(lang, new Map([...listed].map((key) => [key, LEVEL_P_KNOWN])), LEVEL_SOURCE)
    : await seedKnowledge(lang, pack.words, rank, () => LEVEL_P_KNOWN, Date.now(), LEVEL_SOURCE);
  await updateOnboarding((s) => ({
    ...s,
    levels: { ...s.levels, [lang]: { name, at: result.at, seeded: result.seeded } },
    levelTimes: result.seeded ? { ...s.levelTimes, [lang]: [...(s.levelTimes[lang] ?? []), result.at] } : s.levelTimes,
  }));
  return { ...result, unseeded };
}

/** The most text read from one paste: about ten pages. */
export const MAX_PASTE = 20000;
/** Words listed in the preview. */
const SAMPLE = 12;
const NOT_VOCABULARY = /^(name|propn|proper|num|number|symbol|punct)/i;

export interface PastePreview {
  /** Different words found, names and numbers left out. */
  count: number;
  keys: string[];
  /** A few of them, as written in the text, for the preview. */
  sample: string[];
  /** The text was longer than `MAX_PASTE` and only its start was read. */
  cut: boolean;
}

/** ONB-08: the words of a pasted text, without names, numbers, interjections and junk. */
export async function pastePreview(lang: string, text: string): Promise<PastePreview> {
  const cut = text.length > MAX_PASTE;
  const lines = text
    .slice(0, MAX_PASTE)
    .split(/\n+/)
    .map((l) => l.trim())
    .filter(Boolean);
  const tokens = lines.length ? await analyzeLines(lang, lines) : [];
  let classes: (string | null)[][] = [];
  try {
    classes = tokens.length ? classifyTokens(tokens) : [];
  } catch {
    // Classification is a refinement; the part of speech still leaves out names and numbers.
  }
  const words = new Map<string, string>();
  tokens.forEach((line, i) =>
    line.forEach((token, j) => {
      if (!token.isWord || !token.itemKey || words.has(token.itemKey)) return;
      if (classes[i]?.[j] || NOT_VOCABULARY.test(token.pos ?? '') || /\p{N}/u.test(token.text)) return;
      words.set(token.itemKey, token.text);
    }),
  );
  return { count: words.size, keys: [...words.keys()], sample: [...words.values()].slice(0, SAMPLE), cut };
}

/** ONB-08: the previewed words taken as known, with their own reason. */
export async function seedPasted(lang: string, keys: string[]): Promise<SeedOutcome> {
  const result = await seedKeys(lang, new Map(keys.map((k) => [k, LEVEL_P_KNOWN])), PASTE_SOURCE);
  return { ...result, unseeded: 0 };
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
    case 'onboarding:level':
      return seedLevel(str(message.lang, 'lang'), str(message.level, 'level'));
    case 'onboarding:pastePreview':
      return pastePreview(str(message.lang, 'lang'), typeof message.text === 'string' ? message.text : '');
    case 'onboarding:seedKeys': {
      const keys = message.keys;
      if (!Array.isArray(keys) || !keys.every((k) => typeof k === 'string' && k)) throw new Error('onboarding: "keys" must be a list of item keys');
      return seedPasted(str(message.lang, 'lang'), keys as string[]);
    }
    case 'onboarding:undoSeed': {
      const lang = str(message.lang, 'lang');
      const at = num(message.at, 'at');
      const undone = await undoSeeding(lang, at);
      await updateOnboarding((s) => {
        const levels = { ...s.levels };
        if (levels[lang]?.at === at) delete levels[lang];
        return { ...s, levels, levelTimes: { ...s.levelTimes, [lang]: (s.levelTimes[lang] ?? []).filter((t) => t !== at) } };
      });
      return { undone };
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

const MESSAGES = new Set(['onboarding:prepare', 'onboarding:seed', 'onboarding:starter', 'onboarding:videoComprehension', 'onboarding:tiers', 'onboarding:level', 'onboarding:pastePreview', 'onboarding:seedKeys', 'onboarding:undoSeed']);

export const onboardingHandler: ModuleHandler = (message: ModuleMessage) => (MESSAGES.has(message?.type) ? handle(message) : undefined);
