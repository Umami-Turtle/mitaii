//! Automatic synchronisation of a subtitle track.
//!
//! Only *when* lines are spoken is compared, never what they say, so the
//! reference can be a track in any language, YouTube's auto-captions, or the
//! speech spans a voice detector found in the audio. The result is a
//! framerate ratio and a list of offsets that change where the cut differs
//! (a scene added or removed, a recap missing):
//! `aligned = time × ratio + offset of the segment the line starts in`.
//!
//! The method follows alass (Automatic Language-Agnostic Subtitle
//! Synchronisation): every line is scored at every possible offset by how much
//! of it falls on reference speech, and dynamic programming picks one offset
//! per line, paying a penalty each time the offset changes. Unlike alass, the
//! offset may jump either way at a change, so a scene the file has and the
//! reference lacks is skipped as cleanly as one the reference adds, and the
//! reference is reduced to a speech-occupancy curve, so scoring a line at an
//! offset costs two lookups. That makes a 1,500-line film take tens of
//! milliseconds where `alass-core` took seconds (see docs/architecture.md).
//! The search runs over every offset in 0.5 s steps, then each segment's
//! offset is refined to 10 ms.

use super::{Cue, is_non_speech};
use serde::{Deserialize, Serialize};

/// A stretch of time, e.g. one where someone is speaking.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Span {
    pub start_ms: i64,
    pub end_ms: i64,
}

/// From `from_ms` (in the unaligned track's own time) until the next
/// segment, lines move by `offset_ms` after being stretched by the ratio.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AlignSegment {
    pub from_ms: i64,
    pub offset_ms: i64,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Alignment {
    /// In order of `from_ms`; never empty. One segment means one offset for
    /// the whole track.
    pub segments: Vec<AlignSegment>,
    /// Framerate correction: 1 when none was needed.
    pub ratio: f64,
    /// 0 to 1: how much better the aligned lines fall on reference speech
    /// than the same search achieves against the reference played backwards
    /// (which cannot truly match). Around 0.5 and up is a convincing match;
    /// near 0 means the tracks do not belong together.
    pub confidence: f64,
}

impl Alignment {
    pub fn identity() -> Alignment {
        Alignment {
            segments: vec![AlignSegment {
                from_ms: 0,
                offset_ms: 0,
            }],
            ratio: 1.0,
            confidence: 0.0,
        }
    }

    /// Offset for a line starting at `start_ms` (unaligned time).
    pub fn offset_at(&self, start_ms: i64) -> i64 {
        let i = self.segments.partition_point(|s| s.from_ms <= start_ms);
        self.segments
            .get(i.saturating_sub(1))
            .map_or(0, |s| s.offset_ms)
    }

    /// Where a time in the unaligned track lands, for a line starting at `start_ms`.
    pub fn map(&self, time_ms: i64, start_ms: i64) -> i64 {
        (time_ms as f64 * self.ratio).round() as i64 + self.offset_at(start_ms)
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct AlignOptions {
    /// Allow different offsets in different parts (different cuts). Off finds
    /// one offset for the whole track.
    pub split: bool,
    /// How reluctant the aligner is to start a new segment, on alass's scale
    /// (7 is its default): a change of offset must gain as much as
    /// `split_penalty × lines / 1000` perfectly placed lines. Higher means
    /// fewer segments.
    pub split_penalty: f64,
    /// Try the common framerate mismatches (23.976, 24, 25, 29.97, 30 fps).
    pub detect_framerate: bool,
}

impl Default for AlignOptions {
    fn default() -> Self {
        AlignOptions {
            split: true,
            split_penalty: 7.0,
            detect_framerate: true,
        }
    }
}

const FRAMERATES: [f64; 5] = [24000.0 / 1001.0, 24.0, 25.0, 30000.0 / 1001.0, 30.0];

/// Step of the search over all offsets, and the finer one each segment is refined with.
const COARSE_MS: i64 = 500;
const FRAMERATE_STEP_MS: i64 = 1000;
const FINE_MS: i64 = 10;
/// Largest offset considered: beyond an hour, the file is not for this video.
const MAX_OFFSET_MS: i64 = 3_600_000;
/// Most DP cells (lines × offsets) one search may use; longer inputs search
/// in larger steps. Keeps memory (one bit per cell) under 16 MB.
const MAX_CELLS: i64 = 120_000_000;

/// Aligns `cues` to a reference track (any language). Sound descriptions
/// ("[music]") are left out of the comparison on both sides, since a track
/// for the hard of hearing has them and others do not.
pub fn align_to_reference(cues: &[Cue], reference: &[Cue], options: &AlignOptions) -> Alignment {
    let reference: Vec<Span> = speech(reference).collect();
    align(cues, &reference, options)
}

/// Aligns `cues` to spans of detected speech.
pub fn align_to_spans(cues: &[Cue], spans: &[Span], options: &AlignOptions) -> Alignment {
    align(cues, spans, options)
}

/// The cues moved as `alignment` says. Each line moves as a whole, by the
/// offset of the segment it starts in.
pub fn apply_alignment(cues: &[Cue], alignment: &Alignment) -> Vec<Cue> {
    cues.iter()
        .map(|c| {
            let mut c = c.clone();
            let start = c.start_ms;
            c.start_ms = alignment.map(start, start);
            c.end_ms = alignment.map(c.end_ms, start);
            if let Some(words) = c.words.as_mut() {
                for w in words {
                    w.start_ms = alignment.map(w.start_ms, start);
                }
            }
            c
        })
        .collect()
}

/// Lines that are speech, as spans. Signs and songs are left out (W63,
/// SUB-23), unless the file has nothing else.
fn speech(cues: &[Cue]) -> impl Iterator<Item = Span> + '_ {
    let spoken = cues.iter().any(|c| c.role.is_none());
    cues.iter()
        .filter(move |c| !spoken || c.role.is_none())
        .filter(|c| !is_non_speech(&c.text))
        .map(|c| Span {
            start_ms: c.start_ms,
            end_ms: c.end_ms,
        })
        .filter(|s| plausible(*s))
}

/// Times a video can have: from an hour before its start to a day after.
/// Anything else is broken input, and would make the search's arrays huge.
fn plausible(s: Span) -> bool {
    s.end_ms > s.start_ms && s.start_ms >= -3_600_000 && s.end_ms <= 86_400_000
}

/// Longest stretch of reference the aligner looks at (12 hours, 17 MB of
/// occupancy at 10 ms).
const MAX_REFERENCE_MS: i64 = 12 * 3_600_000;

/// The reference as cumulative speech time: `covered(a, b)` is how many
/// milliseconds of [a, b) are speech, in two lookups.
struct Occupancy {
    origin: i64,
    /// Speech time before each 10 ms bin edge.
    prefix: Vec<f32>,
    first: i64,
    last: i64,
}

impl Occupancy {
    fn new(spans: &[Span]) -> Occupancy {
        let merged = union(spans);
        let first = merged.first().map_or(0, |s| s.start_ms);
        let last = merged.last().map_or(0, |s| s.end_ms);
        let bins = ((last - first) / FINE_MS + 2) as usize;
        let mut per_bin = vec![0f32; bins];
        for s in &merged {
            let (a, b) = (s.start_ms - first, s.end_ms - first);
            let (mut bin, end_bin) = (a / FINE_MS, (b - 1) / FINE_MS);
            while bin <= end_bin {
                let lo = a.max(bin * FINE_MS);
                let hi = b.min((bin + 1) * FINE_MS);
                per_bin[bin as usize] += (hi - lo) as f32;
                bin += 1;
            }
        }
        let mut prefix = Vec::with_capacity(bins + 1);
        let mut sum = 0f32;
        prefix.push(0.0);
        for v in per_bin {
            sum += v;
            prefix.push(sum);
        }
        Occupancy {
            origin: first,
            prefix,
            first,
            last,
        }
    }

    /// Speech time before `t`, interpolated inside a bin.
    #[inline]
    fn cumulative(&self, t: i64) -> f32 {
        let x = t - self.origin;
        if x <= 0 {
            return 0.0;
        }
        let bin = (x / FINE_MS) as usize;
        if bin + 1 >= self.prefix.len() {
            return self.prefix[self.prefix.len() - 1];
        }
        let frac = (x % FINE_MS) as f32 / FINE_MS as f32;
        self.prefix[bin] + (self.prefix[bin + 1] - self.prefix[bin]) * frac
    }

    /// How well a line [a, b) fits at this place: from −1 (all silence) to
    /// 1 (all speech).
    #[inline]
    fn score(&self, a: i64, b: i64) -> f32 {
        let covered = self.cumulative(b) - self.cumulative(a);
        let len = (b - a) as f32;
        (2.0 * covered - len) / len
    }
}

/// The best offset for every line, as multiples of `step` from `min_offset`.
struct Search {
    min_offset: i64,
    step: i64,
    /// Offset index of each line.
    chosen: Vec<usize>,
}

/// One offset per line, changing only where that gains more than `penalty`
/// (in lines' worth of score). `lines` must be sorted by start.
fn search(lines: &[Span], reference: &Occupancy, step: i64, penalty: f32) -> Search {
    let first_start = lines[0].start_ms;
    let last_end = lines.iter().map(|l| l.end_ms).max().unwrap_or(first_start);
    let mut step = step;
    // Every offset at which some line touches the reference, within an hour.
    let lowest = (reference.first - last_end).max(-MAX_OFFSET_MS) - step;
    let highest = (reference.last - first_start).min(MAX_OFFSET_MS) + step;
    let (lowest, highest) = if lowest <= highest {
        (lowest, highest)
    } else {
        (-step, step)
    };
    let range = highest - lowest;
    if (range / step + 1) * lines.len() as i64 > MAX_CELLS {
        let wider = step * (range / step + 1) * lines.len() as i64 / MAX_CELLS + 1;
        step = (wider + FINE_MS - 1) / FINE_MS * FINE_MS;
    }
    let min_offset = lowest;
    let k = (range / step + 1) as usize;

    // The reference resampled at the search step, from far enough before
    // and after it that no line at any offset falls outside. A line's
    // position within a bin is then the same at every offset, so its score
    // at offset j is four lookups at index j.
    let origin = first_start + min_offset - step;
    let bins = ((last_end + min_offset + k as i64 * step - origin) / step + 3) as usize;
    let cumulative: Vec<f32> = (0..=bins)
        .map(|j| reference.cumulative(origin + j as i64 * step))
        .collect();
    let slope: Vec<f32> = cumulative.windows(2).map(|w| w[1] - w[0]).collect();
    let place = |t: i64| {
        let x = (t + min_offset - origin) as f64 / step as f64;
        (x.floor() as usize, (x - x.floor()) as f32)
    };
    // Scores of one line at every offset, into `out`.
    let score_line = |line: &Span, out: &mut [f32]| {
        let (a, fa) = place(line.start_ms);
        let (b, fb) = place(line.end_ms);
        let two = 2.0 / (line.end_ms - line.start_ms) as f32;
        let (ca, sa) = (&cumulative[a..a + k], &slope[a..a + k]);
        let (cb, sb) = (&cumulative[b..b + k], &slope[b..b + k]);
        for j in 0..k {
            let covered = (cb[j] + fb * sb[j]) - (ca[j] + fa * sa[j]);
            out[j] = covered * two - 1.0;
        }
    };

    let words = k.div_ceil(64);
    let splits = penalty.is_finite();
    // One bit per line and offset: did the best path change offset here?
    let mut jumped = if splits {
        vec![0u64; words * lines.len()]
    } else {
        Vec::new()
    };
    let mut best_before: Vec<usize> = Vec::with_capacity(lines.len());
    let mut row = vec![0f32; k];
    let mut scores = vec![0f32; k];
    score_line(&lines[0], &mut row);
    for (i, line) in lines.iter().enumerate().skip(1) {
        score_line(line, &mut scores);
        if splits {
            let (best_k, best) = argmax(&row);
            best_before.push(best_k);
            let jump = best - penalty;
            let bits = &mut jumped[i * words..(i + 1) * words];
            for ((cells, here), word) in row
                .chunks_mut(64)
                .zip(scores.chunks(64))
                .zip(bits.iter_mut())
            {
                let mut taken = 0u64;
                for (b, (cell, v)) in cells.iter_mut().zip(here).enumerate() {
                    let take = jump > *cell;
                    taken |= u64::from(take) << b;
                    *cell = if take { jump } else { *cell } + v;
                }
                *word = taken;
            }
        } else {
            for (cell, v) in row.iter_mut().zip(&scores) {
                *cell += v;
            }
        }
    }
    let (mut at, _) = argmax(&row);
    let mut chosen = vec![0; lines.len()];
    for i in (0..lines.len()).rev() {
        chosen[i] = at;
        if i > 0 && splits && jumped[i * words + at / 64] & (1 << (at % 64)) != 0 {
            at = best_before[i - 1];
        }
    }
    Search {
        min_offset,
        step,
        chosen,
    }
}

fn argmax(row: &[f32]) -> (usize, f32) {
    row.iter()
        .enumerate()
        .fold((0, f32::NEG_INFINITY), |best, (j, v)| {
            if *v > best.1 { (j, *v) } else { best }
        })
}

fn align(cues: &[Cue], reference: &[Span], options: &AlignOptions) -> Alignment {
    let mut input: Vec<Span> = speech(cues).collect();
    input.sort_by_key(|s| s.start_ms);
    let mut reference: Vec<Span> = reference
        .iter()
        .copied()
        .filter(|s| plausible(*s))
        .collect();
    if let Some(first) = reference.iter().map(|s| s.start_ms).min() {
        reference.retain(|s| s.end_ms - first <= MAX_REFERENCE_MS);
    }
    if input.is_empty() || reference.is_empty() {
        return Alignment::identity();
    }
    let (mut alignment, share) = fit(&input, &reference, options, None);
    // Chance level: the same search against the reference played backwards,
    // which has the same density and line lengths but cannot truly match.
    let end = reference.iter().map(|s| s.end_ms).max().unwrap_or(0);
    let mirrored: Vec<Span> = reference
        .iter()
        .map(|s| Span {
            start_ms: end - s.end_ms,
            end_ms: end - s.start_ms,
        })
        .collect();
    let (_, chance) = fit(&input, &mirrored, options, Some(alignment.ratio));
    alignment.confidence = if chance >= 1.0 {
        0.0
    } else {
        ((share - chance) / (1.0 - chance)).clamp(0.0, 1.0)
    };
    alignment
}

/// The best alignment of sorted `input` to `reference`, and the share of the
/// aligned lines' time that falls on reference speech. `ratio` skips the
/// framerate search.
fn fit(
    input: &[Span],
    reference: &[Span],
    options: &AlignOptions,
    ratio: Option<f64>,
) -> (Alignment, f64) {
    let occupancy = Occupancy::new(reference);
    // alass scores a perfect line 1 and a misplaced one about 0; lines here
    // score from −1 to 1, so its penalty scale is doubled.
    let penalty = if options.split {
        (2.0 * options.split_penalty.max(0.0) * input.len().min(reference.len()) as f64 / 1000.0)
            as f32
    } else {
        f32::INFINITY
    };
    let scaled = |ratio: f64| -> Vec<Span> {
        input
            .iter()
            .map(|s| Span {
                start_ms: (s.start_ms as f64 * ratio).round() as i64,
                end_ms: ((s.end_ms as f64 * ratio).round() as i64)
                    .max((s.start_ms as f64 * ratio).round() as i64 + 1),
            })
            .collect()
    };

    // Framerate: the stretch under which one offset fits best (with changes
    // of offset allowed, a slightly wrong stretch would be patched up by
    // extra segments instead). It has to win clearly.
    let mut ratio = ratio.unwrap_or(1.0);
    if options.detect_framerate && ratio == 1.0 {
        let fit = |r: f64| {
            let lines = scaled(r);
            let coarse = search(&lines, &occupancy, FRAMERATE_STEP_MS, f32::INFINITY);
            let d = coarse.min_offset + coarse.chosen[0] as i64 * coarse.step;
            refine(&lines, &occupancy, d, coarse.step).1
        };
        let mut best = fit(1.0) + input.len() as f32 * 0.01;
        for candidate in candidate_ratios() {
            let score = fit(candidate);
            if score > best {
                best = score;
                ratio = candidate;
            }
        }
    }

    let lines = scaled(ratio);
    let coarse = search(&lines, &occupancy, COARSE_MS, penalty);
    // Runs of lines sharing an offset, each refined in 10 ms steps within
    // one coarse step either side.
    let mut runs: Vec<(usize, usize, i64)> = Vec::new();
    for (i, &k) in coarse.chosen.iter().enumerate() {
        let d = coarse.min_offset + k as i64 * coarse.step;
        match runs.last_mut() {
            Some(run) if run.2 == d => run.1 = i + 1,
            _ => runs.push((i, i + 1, d)),
        }
    }
    // A handful of lines with an offset of their own are lines the reference
    // does not have (a recap, an extra scene) that found a chance fit
    // somewhere else; they go with their neighbours instead.
    let smallest = (lines.len() / 50).max(10);
    while runs.len() > 1 {
        let Some(i) = (0..runs.len())
            .filter(|&i| runs[i].1 - runs[i].0 < smallest)
            .min_by_key(|&i| runs[i].1 - runs[i].0)
        else {
            break;
        };
        let into = if i == 0 { 1 } else { i - 1 };
        let (lo, hi) = (runs[i].0.min(runs[into].0), runs[i].1.max(runs[into].1));
        runs[into] = (lo, hi, runs[into].2);
        runs.remove(i);
        // Neighbours that now share an offset become one run.
        runs.dedup_by(|b, a| {
            if a.2 == b.2 {
                a.1 = b.1;
                true
            } else {
                false
            }
        });
    }
    let mut segments: Vec<AlignSegment> = Vec::new();
    for (from, to, d) in runs {
        let (offset_ms, _) = refine(&lines[from..to], &occupancy, d, coarse.step);
        if segments.last().is_none_or(|s| s.offset_ms != offset_ms) {
            segments.push(AlignSegment {
                from_ms: input[from].start_ms,
                offset_ms,
            });
        }
    }

    let alignment = Alignment {
        segments,
        ratio,
        confidence: 0.0,
    };
    let aligned: Vec<Span> = input
        .iter()
        .map(|s| Span {
            start_ms: alignment.map(s.start_ms, s.start_ms),
            end_ms: alignment.map(s.end_ms, s.start_ms),
        })
        .collect();
    let share = share_on(&aligned, reference);
    (alignment, share)
}

/// The best single offset for `lines` in 10 ms steps within `step` of `d`,
/// and its score.
fn refine(lines: &[Span], occupancy: &Occupancy, d: i64, step: i64) -> (i64, f32) {
    let fit = |offset: i64| -> f32 {
        lines
            .iter()
            .map(|l| occupancy.score(l.start_ms + offset, l.end_ms + offset))
            .sum()
    };
    let mut best = (d, fit(d));
    let mut offset = d - step;
    while offset <= d + step {
        let score = fit(offset);
        if score > best.1 || (score == best.1 && (offset - d).abs() < (best.0 - d).abs()) {
            best = (offset, score);
        }
        offset += FINE_MS;
    }
    best
}

fn candidate_ratios() -> Vec<f64> {
    let mut ratios: Vec<f64> = Vec::new();
    for a in FRAMERATES {
        for b in FRAMERATES {
            let r = a / b;
            if (r - 1.0).abs() > 1e-6 && !ratios.iter().any(|x| (x - r).abs() < 1e-6) {
                ratios.push(r);
            }
        }
    }
    ratios
}

/// Merged, sorted, non-empty spans.
pub(super) fn union(spans: &[Span]) -> Vec<Span> {
    let mut sorted: Vec<Span> = spans
        .iter()
        .copied()
        .filter(|s| s.end_ms > s.start_ms)
        .collect();
    sorted.sort_by_key(|s| s.start_ms);
    let mut out: Vec<Span> = Vec::with_capacity(sorted.len());
    for s in sorted {
        match out.last_mut() {
            Some(last) if s.start_ms <= last.end_ms => last.end_ms = last.end_ms.max(s.end_ms),
            _ => out.push(s),
        }
    }
    out
}

/// Share of the lines' time that falls on reference speech.
fn share_on(lines: &[Span], reference: &[Span]) -> f64 {
    let reference = union(reference);
    let lines = union(lines);
    let total: i64 = lines.iter().map(|s| s.end_ms - s.start_ms).sum();
    if total == 0 {
        return 0.0;
    }
    // Two sorted lists of disjoint spans: one merge pass finds the overlap.
    let (mut i, mut j, mut overlap) = (0, 0, 0i64);
    while i < lines.len() && j < reference.len() {
        let (a, b) = (lines[i], reference[j]);
        overlap += (a.end_ms.min(b.end_ms) - a.start_ms.max(b.start_ms)).max(0);
        if a.end_ms <= b.end_ms {
            i += 1;
        } else {
            j += 1;
        }
    }
    overlap as f64 / total as f64
}

#[cfg(test)]
pub(crate) mod tests {
    use super::*;
    use crate::subtitles::timing::{retime_cues, shift_cues};

    /// A pseudo-random generator, so the synthetic tracks are the same every run.
    pub(crate) struct Lcg(pub u64);
    impl Lcg {
        pub fn next(&mut self, below: u64) -> i64 {
            self.0 = self
                .0
                .wrapping_mul(6_364_136_223_846_793_005)
                .wrapping_add(1_442_695_040_888_963_407);
            ((self.0 >> 33) % below) as i64
        }
    }

    /// A dialogue track: lines of 0.8–5 s with gaps of 0.1–4 s (sometimes a
    /// long pause), like a film's.
    pub(crate) fn track(lines: usize, seed: u64) -> Vec<Cue> {
        let mut rng = Lcg(seed);
        let mut t = 5_000;
        (0..lines)
            .map(|i| {
                t += 100 + rng.next(3_900) + if rng.next(20) == 0 { 15_000 } else { 0 };
                let start = t;
                t += 800 + rng.next(4_200);
                Cue::new(start, t, format!("line {i}"))
            })
            .collect()
    }

    /// The same speech split into lines differently, as another language's
    /// subtitle would be: some lines split in two, neighbours sometimes joined,
    /// edges a little off.
    pub(crate) fn resegment(cues: &[Cue], seed: u64) -> Vec<Cue> {
        let mut rng = Lcg(seed);
        let mut out: Vec<Cue> = Vec::new();
        let mut i = 0;
        while i < cues.len() {
            let c = &cues[i];
            let jitter = |rng: &mut Lcg| rng.next(301) - 150;
            match rng.next(6) {
                0 if c.end_ms - c.start_ms > 2000 => {
                    let mid = (c.start_ms + c.end_ms) / 2;
                    out.push(Cue::new(c.start_ms + jitter(&mut rng), mid - 50, "a"));
                    out.push(Cue::new(mid + 50, c.end_ms + jitter(&mut rng), "b"));
                }
                1 if i + 1 < cues.len() && cues[i + 1].start_ms - c.end_ms < 1500 => {
                    out.push(Cue::new(c.start_ms, cues[i + 1].end_ms, "joined"));
                    i += 1;
                }
                _ => out.push(Cue::new(
                    c.start_ms + jitter(&mut rng),
                    c.end_ms + jitter(&mut rng),
                    "x",
                )),
            }
            i += 1;
        }
        out
    }

    /// Share of lines that land within `tolerance_ms` of where they belong.
    fn accuracy(aligned: &[Cue], truth: &[Cue], tolerance_ms: i64) -> f64 {
        let good = aligned
            .iter()
            .zip(truth)
            .filter(|(a, t)| (a.start_ms - t.start_ms).abs() <= tolerance_ms)
            .count();
        good as f64 / truth.len() as f64
    }

    #[test]
    fn finds_a_constant_offset() {
        let truth = track(400, 1);
        let reference = resegment(&truth, 2);
        let late = shift_cues(&truth, 7_340);
        let a = align_to_reference(&late, &reference, &AlignOptions::default());
        assert_eq!(a.ratio, 1.0);
        assert_eq!(a.segments.len(), 1, "{:?}", a.segments);
        assert!(
            (a.segments[0].offset_ms + 7_340).abs() <= 150,
            "{:?}",
            a.segments
        );
        assert!(a.confidence > 0.6, "{}", a.confidence);
        assert!(accuracy(&apply_alignment(&late, &a), &truth, 200) > 0.97);
    }

    #[test]
    fn finds_a_framerate_mismatch() {
        let truth = track(600, 3);
        let reference = resegment(&truth, 4);
        // Timed for a 25 fps release, shown on the 23.976 fps film, and 2 s off.
        let pal = shift_cues(&retime_cues(&truth, 23.976 / 25.0, 0), 2_000);
        let a = align_to_reference(&pal, &reference, &AlignOptions::default());
        assert!((a.ratio - 25.0 / 23.976).abs() < 1e-5, "{}", a.ratio);
        assert!(accuracy(&apply_alignment(&pal, &a), &truth, 200) > 0.95);
        assert!(a.confidence > 0.6, "{}", a.confidence);
    }

    #[test]
    fn follows_a_removed_scene() {
        // The reference (the stream) lacks a 90 s scene the file still has.
        let truth = track(500, 5);
        let cut_at = truth[250].start_ms - 1_000;
        let file: Vec<Cue> = truth.to_vec();
        let stream: Vec<Cue> = truth
            .iter()
            .filter(|c| c.start_ms < cut_at || c.start_ms >= cut_at + 90_000)
            .map(|c| {
                let mut c = c.clone();
                if c.start_ms >= cut_at {
                    c.start_ms -= 90_000;
                    c.end_ms -= 90_000;
                }
                c
            })
            .collect();
        let reference = resegment(&stream, 6);
        let late = shift_cues(&file, 3_000);
        let a = align_to_reference(&late, &reference, &AlignOptions::default());
        assert_eq!(a.ratio, 1.0);
        let aligned = apply_alignment(&late, &a);
        let kept: Vec<(Cue, Cue)> = aligned
            .iter()
            .zip(&file)
            .filter(|(_, f)| f.start_ms < cut_at || f.start_ms >= cut_at + 90_000)
            .map(|(a, f)| {
                let mut t = f.clone();
                if f.start_ms >= cut_at {
                    t.start_ms -= 90_000;
                }
                (a.clone(), t)
            })
            .collect();
        let good = kept
            .iter()
            .filter(|(a, t)| (a.start_ms - t.start_ms).abs() <= 200)
            .count();
        assert!(
            good as f64 / kept.len() as f64 > 0.95,
            "{good}/{} {:?}",
            kept.len(),
            a.segments
        );
        assert!(a.segments.len() <= 4, "{:?}", a.segments);
    }

    /// `cues` with the stretch [from, from + len) removed and what follows moved up.
    fn cut(cues: &[Cue], from: i64, len: i64) -> Vec<Cue> {
        cues.iter()
            .filter(|c| c.start_ms < from || c.start_ms >= from + len)
            .map(|c| {
                if c.start_ms >= from {
                    shift_cues(std::slice::from_ref(c), -len).remove(0)
                } else {
                    c.clone()
                }
            })
            .collect()
    }

    #[test]
    fn follows_a_missing_recap_and_an_added_scene() {
        let truth = track(400, 11);
        // The file opens with a 60 s recap the stream does not have.
        let recap = cut(&truth, 4_000, 60_000);
        let a = align_to_reference(&truth, &resegment(&recap, 12), &AlignOptions::default());
        let aligned = apply_alignment(&truth, &a);
        let good = aligned
            .iter()
            .zip(&truth)
            .filter(|(_, t)| t.start_ms >= 64_000)
            .filter(|(a, t)| (a.start_ms - (t.start_ms - 60_000)).abs() <= 200)
            .count();
        let total = truth.iter().filter(|t| t.start_ms >= 64_000).count();
        assert!(
            good as f64 / total as f64 > 0.97,
            "{good}/{total} {:?}",
            a.segments
        );

        // The other way round: the stream has a scene the file lacks.
        let file = cut(&truth, truth[200].start_ms - 500, 75_000);
        let a = align_to_reference(
            &shift_cues(&file, -1_200),
            &resegment(&truth, 13),
            &AlignOptions::default(),
        );
        let offsets: Vec<i64> = a.segments.iter().map(|s| s.offset_ms).collect();
        assert!(offsets.len() <= 3, "{:?}", a.segments);
        assert!(
            (offsets[0] - 1_200).abs() <= 150 && (offsets.last().unwrap() - 76_200).abs() <= 150,
            "{:?}",
            a.segments
        );
    }

    #[test]
    fn aligns_to_speech_spans() {
        // Speech as a voice detector reports it: pauses under 250 ms merged,
        // edges padded, a few lines missed, and some music detected as speech.
        let truth = track(500, 14);
        let mut rng = Lcg(15);
        let mut spans: Vec<Span> = Vec::new();
        for c in &truth {
            if rng.next(10) == 0 {
                continue;
            }
            let s = Span {
                start_ms: c.start_ms - 80 - rng.next(100),
                end_ms: c.end_ms + 60 + rng.next(200),
            };
            match spans.last_mut() {
                Some(last) if s.start_ms - last.end_ms < 250 => last.end_ms = s.end_ms,
                _ => spans.push(s),
            }
        }
        for _ in 0..30 {
            let at = rng.next(truth.last().unwrap().end_ms as u64);
            spans.push(Span {
                start_ms: at,
                end_ms: at + 1_500,
            });
        }
        spans.sort_by_key(|s| s.start_ms);
        let pal = shift_cues(&retime_cues(&truth, 24.0 / 25.0, 0), 9_500);
        let a = align_to_spans(&pal, &spans, &AlignOptions::default());
        assert!((a.ratio - 25.0 / 24.0).abs() < 1e-9, "{}", a.ratio);
        assert!(accuracy(&apply_alignment(&pal, &a), &truth, 250) > 0.95);
        assert!(a.confidence > 0.5, "{}", a.confidence);
    }

    #[test]
    fn one_offset_when_asked() {
        let truth = track(200, 7);
        let a = align_to_reference(
            &shift_cues(&truth, -4_000),
            &truth,
            &AlignOptions {
                split: false,
                detect_framerate: false,
                ..Default::default()
            },
        );
        assert_eq!(
            a.segments,
            vec![AlignSegment {
                from_ms: truth[0].start_ms - 4_000,
                offset_ms: 4_000
            }]
        );
    }

    #[test]
    fn unrelated_tracks_get_low_confidence() {
        let a = align_to_reference(&track(300, 8), &track(300, 9), &AlignOptions::default());
        assert!(a.confidence < 0.35, "{}", a.confidence);
    }

    #[test]
    fn copes_with_empty_and_degenerate_input() {
        let t = track(5, 10);
        assert_eq!(
            align_to_reference(&[], &t, &AlignOptions::default()),
            Alignment::identity()
        );
        assert_eq!(
            align_to_reference(&t, &[], &AlignOptions::default()),
            Alignment::identity()
        );
        let odd = vec![
            Cue::new(5, 5, "zero"),
            Cue::new(9, 3, "backwards"),
            Cue::new(0, 1, "[Musik]"),
        ];
        assert_eq!(
            align_to_reference(&odd, &t, &AlignOptions::default()),
            Alignment::identity()
        );
        let one = vec![Cue::new(1000, 1001, "x")];
        align_to_reference(&one, &one, &AlignOptions::default());
        align_to_spans(
            &t,
            &[Span {
                start_ms: -500,
                end_ms: -100,
            }],
            &AlignOptions::default(),
        );
    }

    #[test]
    fn applies_segments_by_line_start() {
        let a = Alignment {
            segments: vec![
                AlignSegment {
                    from_ms: 0,
                    offset_ms: 100,
                },
                AlignSegment {
                    from_ms: 10_000,
                    offset_ms: -500,
                },
            ],
            ratio: 2.0,
            confidence: 1.0,
        };
        let out = apply_alignment(
            &[
                Cue::new(-50, 20, "a"),
                Cue::new(9_000, 11_000, "b"),
                Cue::new(10_000, 10_500, "c"),
            ],
            &a,
        );
        let got: Vec<_> = out.iter().map(|c| (c.start_ms, c.end_ms)).collect();
        assert_eq!(got, vec![(0, 140), (18_100, 22_100), (19_500, 20_500)]);
    }
}
