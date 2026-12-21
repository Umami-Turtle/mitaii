/**
 * W58 (AI-09): how explanations are written, matched to the learner's level. "Match my level" looks at
 * how many words of the language the learner knows (the knowledge model's known words) and picks:
 * plain words for beginners, the usual explanations in between, terse notes for advanced learners.
 * The learner can choose one of the three instead, and can have explanations written in the language
 * they are learning.
 *
 * The bands follow the level presets (lib/onboarding/levels.ts): beginners are below about the second
 * level's size (A2, JLPT N4, HSK 2), advanced learners from about B2, N2 or HSK 5 (**Assumed**: a
 * rough guide, like the presets themselves).
 */
import type { Depth, DepthSetting } from './types.ts';

/** Known words below which explanations are plain, and from which they are terse. */
export const DEPTH_BANDS: Readonly<Record<string, readonly [number, number]>> = {
  de: [1300, 4000],
  ja: [1500, 6000],
  zh: [1272, 4316],
};
const DEFAULT_BAND: readonly [number, number] = [1500, 5000];

/** The depth for a number of known words. */
export function depthForKnown(lang: string, knownWords: number): Depth {
  const [plain, terse] = DEPTH_BANDS[lang] ?? DEFAULT_BAND;
  if (knownWords < plain) return 'plain';
  if (knownWords >= terse) return 'terse';
  return 'standard';
}

/** The depth to use: the learner's choice, or chosen from the known words. */
export function resolveDepth(setting: DepthSetting | undefined, lang: string, knownWords: number | undefined): Depth {
  if (setting === 'plain' || setting === 'standard' || setting === 'terse') return setting;
  // Nothing known about the learner yet: the usual explanations.
  if (knownWords === undefined) return 'standard';
  return depthForKnown(lang, knownWords);
}
