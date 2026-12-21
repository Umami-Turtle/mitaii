/**
 * DISC-02 (W55): how hard a video, a book or a manga volume is for this learner, in three words:
 * comfortable, a stretch, or hard. Computed from the share of running words the learner knows (the
 * engine's `linesComprehension` rule, KNOW-18: ignored words, names, numbers and the like left out),
 * never from a generic level.
 *
 * The thresholds come from the research on lexical coverage, the share of running words a reader or
 * viewer knows. `(evidence)`
 *
 * - Hu & Nation (2000), reading fiction: about 98 % of running words known was needed for most readers
 *   to understand unaided; at 95 % some managed, at 90 % few did without help.
 * - Schmitt, Jiang & Grabe (2011): comprehension rises steadily with coverage, with no clean cut; 98 %
 *   gave about 60 % comprehension, 90 % about 50 %, and below that it falls further. So these labels
 *   are bands, not walls.
 * - Webb & Rodgers (2009) and Rodgers & Webb (2011) found television easier at the same coverage,
 *   because the pictures help: 90 to 95 % can be followed.
 *
 * So: **comfortable** at 98 % or more (watch or read without stopping much), **a stretch** from 90 %
 * up to 98 % (fine with lookups, the best range to learn from; 95 % inside it is where it gets easier),
 * **hard** below 90 % (less than half understood: better with something easier first, or with
 * priming). The same 98, 95 and 90 marks as the toolbar popup's advice (DISC-01) and the reader's
 * labels (READ-09), so a title is never "a stretch" in one place and "hard" in another. The words are
 * ours; the marks are the research's.
 */

export type DifficultyLabel = 'comfortable' | 'stretch' | 'hard';

/** 98 % of running words known: comfortable (Hu & Nation 2000). */
export const COMFORTABLE_AT = 0.98;
/** 90 % of running words known: a stretch, about half understood unaided (Schmitt, Jiang & Grabe 2011), followable with help. */
export const STRETCH_AT = 0.9;
/** 95 % of running words known: inside the stretch, where it gets easier (Hu & Nation 2000). */
export const EASIER_AT = 0.95;
/** Fewer running words than this counted: too little text to say anything. **Assumed.** */
export const MIN_WORDS = 20;

/** The label for a share of running words known, 0–1. */
export function labelOf(ratio: number): DifficultyLabel {
  if (ratio >= COMFORTABLE_AT) return 'comfortable';
  if (ratio >= STRETCH_AT) return 'stretch';
  return 'hard';
}

export interface Coverage {
  /** Running words counted (left-out words not included). */
  total: number;
  known: number;
}

/** The label of a count, or undefined when too few words were counted to tell. */
export function labelFor(coverage: Coverage | undefined, min = MIN_WORDS): DifficultyLabel | undefined {
  if (!coverage || coverage.total < min) return undefined;
  return labelOf(coverage.known / coverage.total);
}

/** The unknown running words between now and the next band up, so the learner sees how near it is. */
export function wordsToNextBand(coverage: Coverage): { label: DifficultyLabel; words: number } | undefined {
  if (!coverage.total) return undefined;
  const ratio = coverage.known / coverage.total;
  const target = ratio < STRETCH_AT ? STRETCH_AT : ratio < COMFORTABLE_AT ? COMFORTABLE_AT : undefined;
  if (target === undefined) return undefined;
  return { label: labelOf(target), words: Math.max(1, Math.ceil(target * coverage.total - coverage.known)) };
}
