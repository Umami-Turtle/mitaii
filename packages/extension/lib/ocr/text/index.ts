/**
 * Text post-processing of the burned-in subtitle reader (W40, wave 8): what the recogniser read,
 * made right for the subtitle's language. Pure functions, no browser.
 *
 * - `cleanLines` / `splitLines` (lines.ts): one band's lines in reading order, cleaned, the
 *   subtitle's own rows apart from translations and logos.
 * - `normaliseLine` (normalise.ts): width, stray characters, lookalikes, punctuation of one line.
 * - `voteText` (vote.ts): one line read in several frames, decided character by character.
 */
export { cleanLines, looksEnglish, rows, splitLines, type SplitLines, type SplitOptions } from './lines.ts';
export { cjkPunctuation, fixLookalikes, halfWidthAlnum, latinPunctuation, normaliseLine, removeStrays } from './normalise.ts';
export { countScripts, familyOf, scriptOf, type Family, type Script } from './script.ts';
export { align, voteText, type Hypothesis } from './vote.ts';
