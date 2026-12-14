/**
 * The adaptive yes/no vocabulary check (ONB-02, KNOW-24): pure logic, no browser, no storage.
 *
 * The learner sees one written word at a time and answers "I know it" or "I don't". Real words
 * come from frequency bands of the language pack (wordfreq ranks, 1 = most common); about one item
 * in five is a made-up word that looks real (a pseudo-word). Saying yes to a pseudo-word is a
 * "false alarm", and the false-alarm rate corrects the yes-rate on real words for over-claiming.
 *
 * **Scoring (Documented).** Yes/no tests with pseudo-words go back to Meara & Buxton (1987), "An
 * alternative to multiple choice vocabulary tests", Language Testing 4(2), 142–154. Huibregtse,
 * Admiraal & Meara (2002), "Scores on a yes–no vocabulary test: correction for guessing and
 * response style", Language Testing 19, 227–245, compare four corrections: h − f (Anderson &
 * Freebody 1983), cfg, the correction for guessing (Meara & Buxton 1987), Δm (Meara 1992) and
 * I_SDT (Huibregtse et al. 2002), as summarised by Stubbe & Stewart (2012), "Optimizing scoring
 * formulas for yes/no vocabulary tests with linear models", Shiken Research Bulletin 16(2), 2–7,
 * which also reports that Mochida & Harrington (2006) found no substantial difference between the
 * formulas when checked against a conventional test. We use cfg, the classical correction for
 * guessing, per frequency band: p = (h − f) / (1 − f), where h is the share of yes answers to the
 * band's real words and f the share of yes answers to pseudo-words (floored at 0). Following the
 * practice of discarding forms with many false alarms (Schmitt, Jiang & Grabe 2011 dropped forms
 * with more than 10% false alarms), a result with more than a quarter of pseudo-words accepted is
 * reported as unreliable (**Assumed**: the quarter; our pseudo-word count is small).
 *
 * **Adaptive.** A first sweep asks two words from every band, spread out so a beginner and an
 * advanced learner both see words at their edge early. After that it works like a staircase: each
 * real item goes to the band where answers switch from yes to no (the first band the smoothed
 * rates put below one half) or a neighbour of it, whichever has the fewest answers, so the
 * estimate narrows where it is least certain. 50 items, 10 of them pseudo-words: about a minute at
 * a second or so per word.
 *
 * **Estimate.** Per-band rates are made non-increasing with rarer bands (pool-adjacent-violators,
 * weighted by answers), bands without answers take their neighbours' value, and the estimate of
 * words known among the 10,000 most common is Σ width × p over the bands.
 */

// ------------------------------------------------------------------ bands

/** Frequency bands by rank, inclusive; together the 10,000 most common words. */
export const BANDS: readonly (readonly [number, number])[] = [
  [1, 500],
  [501, 1000],
  [1001, 2000],
  [2001, 3000],
  [3001, 4000],
  [4001, 5000],
  [5001, 6500],
  [6501, 8000],
  [8001, 10000],
];

export const TOP_WORDS = BANDS[BANDS.length - 1]![1];

/** The band a rank falls in, or -1 beyond the last band. */
export function bandOf(rank: number): number {
  return BANDS.findIndex(([lo, hi]) => rank >= lo && rank <= hi);
}

const width = (b: number) => BANDS[b]![1] - BANDS[b]![0] + 1;

/** Order of the first sweep: spread across the range, then filling in. */
const SWEEP: readonly number[] = [0, 4, 8, 2, 6, 1, 5, 3, 7];

// ------------------------------------------------------------- randomness

/** A small seeded random generator (mulberry32), so a test can be replayed exactly. */
export function seededRandom(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** A shuffled copy. */
export function shuffled<T>(items: readonly T[], random: () => number): T[] {
  const out = [...items];
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [out[i], out[j]] = [out[j]!, out[i]!];
  }
  return out;
}

// ------------------------------------------------------------------ items

/** A real word offered in the check. */
export interface TestWord {
  text: string;
  rank: number;
}

/** What the check draws from: real words per band (index = band), and pseudo-words. */
export interface TestPool {
  lang: string;
  bands: TestWord[][];
  pseudo: string[];
}

export type TestItem = { text: string; pseudo: false; band: number; rank: number } | { text: string; pseudo: true };

export type Answer = TestItem & { yes: boolean };

export interface TestOptions {
  seed?: number;
  /** Items in all. Default 50. */
  length?: number;
  /** Of which pseudo-words. Default 10. */
  pseudo?: number;
}

export const DEFAULT_LENGTH = 50;
export const DEFAULT_PSEUDO = 10;

interface BandCount {
  yes: number;
  n: number;
}

/** Answers to real words per band. */
export function bandCounts(answers: readonly Answer[]): BandCount[] {
  const out = BANDS.map(() => ({ yes: 0, n: 0 }));
  for (const a of answers) {
    if (a.pseudo) continue;
    out[a.band]!.n++;
    if (a.yes) out[a.band]!.yes++;
  }
  return out;
}

/**
 * Pool-adjacent-violators: the non-increasing sequence closest to `values` (weighted least
 * squares). Knowing rarer words more often than commoner ones is noise, not a finding.
 */
export function nonIncreasing(values: readonly number[], weights: readonly number[]): number[] {
  const blocks: { value: number; weight: number; count: number }[] = [];
  values.forEach((value, i) => {
    blocks.push({ value, weight: weights[i]!, count: 1 });
    while (blocks.length > 1 && blocks[blocks.length - 2]!.value < blocks[blocks.length - 1]!.value) {
      const b = blocks.pop()!;
      const a = blocks.pop()!;
      const weight = a.weight + b.weight;
      blocks.push({ value: weight > 0 ? (a.value * a.weight + b.value * b.weight) / weight : (a.value + b.value) / 2, weight, count: a.count + b.count });
    }
  });
  return blocks.flatMap((b) => Array<number>(b.count).fill(b.value));
}

/** Fills bands without answers from their nearest answered neighbours (the mean of both sides). */
function fillGaps(values: (number | undefined)[]): number[] {
  return values.map((v, i) => {
    if (v !== undefined) return v;
    let before: number | undefined;
    let after: number | undefined;
    for (let j = i - 1; j >= 0 && before === undefined; j--) before = values[j];
    for (let j = i + 1; j < values.length && after === undefined; j++) after = values[j];
    if (before !== undefined && after !== undefined) return (before + after) / 2;
    return before ?? after ?? 0;
  });
}

/** The correction for guessing (cfg, Meara & Buxton 1987): hit rate h corrected by false-alarm rate f. */
export function correctForGuessing(h: number, f: number): number {
  if (f >= 1) return 0;
  return Math.min(1, Math.max(0, (h - f) / (1 - f)));
}

// ---------------------------------------------------------------- estimate

/**
 * Share of a typical video's words covered by knowing the k most common words (proper nouns and
 * the like aside), interpolated in log k between these points. **Assumed**: the points follow
 * English studies of word families in speech and television (Nation 2006, "How large a vocabulary
 * is needed for reading and listening?"; Webb & Rodgers 2009, "The lexical coverage of movies":
 * about 3,000 families give 95%, 6,000–7,000 give 98%); our ranks are lemmas of other languages,
 * so the figure is rough. The real per-video figure (DISC-01) replaces it once a video is open.
 */
const COVERAGE: readonly (readonly [number, number])[] = [
  [1, 0.04],
  [100, 0.5],
  [500, 0.75],
  [1000, 0.84],
  [2000, 0.9],
  [3000, 0.95],
  [5000, 0.97],
  [7000, 0.98],
  [10000, 0.985],
];

export function coverageOfTop(k: number): number {
  if (k <= 0) return 0;
  if (k >= COVERAGE[COVERAGE.length - 1]![0]) return COVERAGE[COVERAGE.length - 1]![1];
  for (let i = 1; i < COVERAGE.length; i++) {
    const [k1, c1] = COVERAGE[i]!;
    if (k <= k1) {
      const [k0, c0] = COVERAGE[i - 1]!;
      const t = (Math.log(k) - Math.log(k0)) / (Math.log(k1) - Math.log(k0));
      return c0 + t * (c1 - c0);
    }
  }
  return COVERAGE[COVERAGE.length - 1]![1];
}

/** Below this share of a band known, its words are not seeded as known. **Assumed.** */
export const SEED_THRESHOLD = 0.8;
/** More pseudo-words accepted than this share makes the result unreliable. **Assumed.** */
export const FALSE_ALARM_LIMIT = 0.25;

export interface Estimate {
  /** Words known among the 10,000 most common, corrected for false alarms. */
  known: number;
  /** `known` rounded for showing: "about 3,400". */
  rounded: number;
  /** Rough share of a typical video's words covered, 0–1. */
  coverage: number;
  /** Share of pseudo-words answered yes. */
  falseAlarms: number;
  /** Corrected share known per band. */
  bands: number[];
  /** Words up to this rank are taken as known when seeding (0: none). */
  seedRank: number;
  /** False alarms were too many for the result to mean much. */
  reliable: boolean;
  answered: number;
}

/** Rounds a word count the way people say it: 37 → 40, 1,234 → 1,200. */
export function roundCount(n: number): number {
  if (n < 100) return Math.round(n / 10) * 10;
  if (n < 1000) return Math.round(n / 50) * 50;
  return Math.round(n / 100) * 100;
}

/** The rank where the band estimates, interpolated between band middles, fall below the threshold. */
export function seedRankFor(bands: readonly number[], threshold = SEED_THRESHOLD): number {
  const mids = BANDS.map(([lo, hi]) => (lo + hi) / 2);
  if (bands[0]! < threshold) return 0;
  for (let b = 1; b < bands.length; b++) {
    if (bands[b]! >= threshold) continue;
    const p0 = bands[b - 1]!;
    const p1 = bands[b]!;
    const t = p0 === p1 ? 0 : (p0 - threshold) / (p0 - p1);
    return Math.round(mids[b - 1]! + t * (mids[b]! - mids[b - 1]!));
  }
  return TOP_WORDS;
}

export function estimate(answers: readonly Answer[]): Estimate {
  const pseudo = answers.filter((a) => a.pseudo);
  const falseAlarms = pseudo.length ? pseudo.filter((a) => a.yes).length / pseudo.length : 0;
  const counts = bandCounts(answers);
  const answeredBands = counts.map((c, b) => ({ c, b })).filter(({ c }) => c.n > 0);
  const corrected = answeredBands.map(({ c }) => correctForGuessing(c.yes / c.n, falseAlarms));
  const smooth = nonIncreasing(
    corrected,
    answeredBands.map(({ c }) => c.n),
  );
  const byBand: (number | undefined)[] = BANDS.map(() => undefined);
  answeredBands.forEach(({ b }, i) => (byBand[b] = smooth[i]));
  const bands = fillGaps(byBand);
  const known = bands.reduce((sum, p, b) => sum + p * width(b), 0);
  const coverage = bands.reduce((sum, p, b) => sum + p * (coverageOfTop(BANDS[b]![1]) - coverageOfTop(BANDS[b]![0] - 1)), 0);
  return {
    known: Math.round(known),
    rounded: roundCount(known),
    coverage,
    falseAlarms,
    bands,
    seedRank: seedRankFor(bands),
    reliable: falseAlarms <= FALSE_ALARM_LIMIT,
    answered: answers.length,
  };
}

// --------------------------------------------------------------- the test

/**
 * One run of the check. `next()` gives the item to show, `answer(yes)` records it; when `done`,
 * `estimate()` gives the result. The same pool and seed give the same items for the same answers.
 */
export class AdaptiveTest {
  readonly length: number;
  private readonly random: () => number;
  private readonly plan: boolean[];
  private readonly pools: TestWord[][];
  private readonly pseudo: string[];
  private readonly answers: Answer[] = [];
  private current: TestItem | undefined;
  private sweep = 0;

  constructor(pool: TestPool, options: TestOptions = {}) {
    this.random = seededRandom(options.seed ?? Date.now());
    this.pools = pool.bands.map((words) => shuffled(words, this.random));
    this.pseudo = shuffled(pool.pseudo, this.random);
    const real = this.pools.reduce((n, words) => n + words.length, 0);
    const pseudoCount = Math.min(options.pseudo ?? DEFAULT_PSEUDO, this.pseudo.length);
    this.length = Math.min(options.length ?? DEFAULT_LENGTH, real + pseudoCount);
    // One pseudo-word somewhere in each stretch of length/pseudo items, never first.
    this.plan = Array<boolean>(this.length).fill(false);
    if (pseudoCount > 0) {
      const stretch = this.length / pseudoCount;
      for (let k = 0; k < pseudoCount; k++) {
        const from = Math.max(1, Math.floor(k * stretch));
        const to = Math.max(from, Math.floor((k + 1) * stretch) - 1);
        this.plan[Math.min(this.length - 1, from + Math.floor(this.random() * (to - from + 1)))] = true;
      }
    }
  }

  get answered(): readonly Answer[] {
    return this.answers;
  }

  get done(): boolean {
    return this.answers.length >= this.length || (!this.current && !this.peek());
  }

  /** The item to show now, or undefined when the check is over. */
  next(): TestItem | undefined {
    if (this.answers.length >= this.length) return undefined;
    this.current ??= this.pick();
    return this.current;
  }

  answer(yes: boolean): void {
    const item = this.next();
    if (!item) return;
    this.answers.push({ ...item, yes });
    this.current = undefined;
  }

  estimate(): Estimate {
    return estimate(this.answers);
  }

  private peek(): boolean {
    return this.pools.some((p) => p.length > 0) || this.pseudo.length > 0;
  }

  private pick(): TestItem | undefined {
    const wantPseudo = this.plan[this.answers.length] && this.pseudo.length > 0;
    if (wantPseudo) return { text: this.pseudo.pop()!, pseudo: true };
    const band = this.nextBand();
    if (band === undefined) {
      // No real words left: finish with what pseudo-words remain, if any were planned.
      return this.pseudo.length ? { text: this.pseudo.pop()!, pseudo: true } : undefined;
    }
    const word = this.pools[band]!.pop()!;
    return { text: word.text, pseudo: false, band, rank: word.rank };
  }

  private nextBand(): number | undefined {
    const available = (b: number) => (this.pools[b]?.length ?? 0) > 0;
    // The first sweep: two words from every band, spread out.
    while (this.sweep < SWEEP.length * 2) {
      const b = SWEEP[this.sweep % SWEEP.length]!;
      this.sweep++;
      if (available(b)) return b;
    }
    // Then around the band where answers switch from yes to no: the first band (by the smoothed
    // rates) known less than half the time. Of it and its neighbours, the one with fewest answers.
    const counts = bandCounts(this.answers);
    const answered = counts.map((c) => (c.n ? c.yes / c.n : undefined));
    const smooth = nonIncreasing(
      fillGaps(answered),
      counts.map((c) => c.n),
    );
    let boundary = smooth.findIndex((p) => p < 0.5);
    if (boundary < 0) boundary = BANDS.length - 1;
    const near = [boundary, boundary - 1, boundary + 1].filter((b) => b >= 0 && b < BANDS.length && available(b));
    const pool = near.length ? near : BANDS.map((_, b) => b).filter(available).sort((x, y) => Math.abs(x - boundary) - Math.abs(y - boundary));
    let best: number | undefined;
    for (const b of pool) if (best === undefined || counts[b]!.n < counts[best]!.n) best = b;
    return best;
  }
}
