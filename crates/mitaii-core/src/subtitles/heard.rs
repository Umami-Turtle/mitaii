//! Checking a subtitle file against what was heard so far (W63, ACQ-23).
//!
//! `align` compares a whole track with a whole reference. While a video plays
//! only the part already heard is known, so this module asks a narrower
//! question: within the stretches heard, at which single offset (and frame
//! rate) do the lines fall on the speech and the gaps on the silence, and is
//! that answer clear enough to act on?
//!
//! The measure is the correlation (phi) of two yes/no signals over the time
//! heard: "a line is up" and "someone speaks". It is 1 when they agree
//! everywhere, 0 when they have nothing to do with each other. Unlike the
//! share of lines on speech it cannot be fooled by a stretch where someone
//! talks without a pause. An answer is `sure` only when enough was heard, the
//! best offset agrees well, and no other offset comes near it.

use super::align::{Span, union};
use super::{Cue, is_non_speech};
use serde::{Deserialize, Serialize};

/// Offsets looked at: this far either way.
const REACH_MS: i64 = 180_000;
/// Step of the search, and of the refinement around the best offset.
const STEP_MS: i64 = 100;
/// Another offset at least this far from the best one is a different answer.
const APART_MS: i64 = 1_500;
/// A file for another frame rate: PAL (25) against film (23.976).
const RATIOS: [f64; 3] = [1.0, 25.0 * 1001.0 / 24_000.0, 24_000.0 / (25.0 * 1001.0)];
/// Another frame rate has to fit this much better than the file's own.
const RATIO_MARGIN: f64 = 0.08;

/// What has to be true before a fix is made without asking.
const SURE_SPEECH_MS: i64 = 30_000;
const SURE_LINES: usize = 12;
const SURE_FIT: f64 = 0.5;
const SURE_MARGIN: f64 = 0.2;

#[derive(Debug, Clone, Copy, PartialEq, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct HeardCheck {
    /// Lines belong at `time × ratio + offsetMs`.
    pub offset_ms: i64,
    pub ratio: f64,
    /// How far the lines around the part heard move.
    pub shift_ms: i64,
    /// Agreement (−1 to 1) as the lines are, at the best place, and at the
    /// best place that is a different answer.
    pub now: f64,
    pub fit: f64,
    pub next: f64,
    pub heard_ms: i64,
    pub speech_ms: i64,
    /// Lines in the part heard, once moved.
    pub lines: usize,
    /// Clear enough to move the lines without asking.
    pub sure: bool,
    /// Enough was heard to say that no offset fits: the lines are not what is said.
    pub unrelated: bool,
}

/// Time covered by sorted, separate spans before a moment.
struct Covered {
    spans: Vec<Span>,
    before: Vec<i64>,
}

impl Covered {
    fn new(spans: Vec<Span>) -> Covered {
        let mut sum = 0;
        let before = spans
            .iter()
            .map(|s| {
                let b = sum;
                sum += s.end_ms - s.start_ms;
                b
            })
            .collect();
        Covered { spans, before }
    }

    fn until(&self, t: i64) -> i64 {
        let i = self.spans.partition_point(|s| s.start_ms < t);
        if i == 0 {
            return 0;
        }
        let s = self.spans[i - 1];
        self.before[i - 1] + (t.min(s.end_ms) - s.start_ms)
    }

    fn within(&self, a: i64, b: i64) -> i64 {
        self.until(b) - self.until(a)
    }
}

fn overlap(a: &[Span], b: &[Span]) -> Vec<Span> {
    let mut out = Vec::new();
    let (mut i, mut j) = (0, 0);
    while i < a.len() && j < b.len() {
        let s = a[i].start_ms.max(b[j].start_ms);
        let e = a[i].end_ms.min(b[j].end_ms);
        if s < e {
            out.push(Span { start_ms: s, end_ms: e });
        }
        if a[i].end_ms < b[j].end_ms {
            i += 1;
        } else {
            j += 1;
        }
    }
    out
}

/// Compares `cues` with the speech found in the stretches of the video heard
/// so far. `heard` and `speech` are on the video's clock.
pub fn check_heard(cues: &[Cue], heard: &[Span], speech: &[Span]) -> HeardCheck {
    let heard = union(heard);
    let speech = overlap(&union(speech), &heard);
    let total: i64 = heard.iter().map(|s| s.end_ms - s.start_ms).sum();
    let spoken: i64 = speech.iter().map(|s| s.end_ms - s.start_ms).sum();
    let mut check = HeardCheck {
        ratio: 1.0,
        heard_ms: total,
        speech_ms: spoken,
        ..HeardCheck::default()
    };
    let lines: Vec<Span> = cues
        .iter()
        .filter(|c| c.role.is_none() && !is_non_speech(&c.text) && c.end_ms > c.start_ms)
        .map(|c| Span { start_ms: c.start_ms, end_ms: c.end_ms })
        .collect();
    if lines.is_empty() || spoken < 3_000 || total - spoken < 3_000 {
        return check;
    }
    let middle = (heard[0].start_ms + heard[heard.len() - 1].end_ms) / 2;

    // The agreement at one offset: `on` is the line time in the part heard, `both` the part of it on speech.
    let fit_at = |covered: &Covered, d: i64| -> f64 {
        let within = |spans: &[Span]| -> i64 { spans.iter().map(|s| covered.within(s.start_ms - d, s.end_ms - d)).sum() };
        let on = within(&heard) as f64;
        let both = within(&speech) as f64;
        let (n, s) = (total as f64, spoken as f64);
        let spread = (on * (n - on) * s * (n - s)).sqrt();
        if spread < 1.0 { 0.0 } else { (both * n - on * s) / spread }
    };
    let stretched = |ratio: f64| -> Covered {
        let at = |t: i64| (t as f64 * ratio).round() as i64;
        Covered::new(union(&lines.iter().map(|l| Span { start_ms: at(l.start_ms), end_ms: at(l.end_ms) }).collect::<Vec<_>>()))
    };

    let mut best: Option<(f64, f64, i64, Vec<f64>, i64)> = None;
    for ratio in RATIOS {
        let covered = stretched(ratio);
        // The same reach around the part heard, whatever the frame rate did to the lines there.
        let centre = middle - (middle as f64 * ratio).round() as i64;
        let steps = 2 * REACH_MS / STEP_MS + 1;
        let fits: Vec<f64> = (0..steps).map(|k| fit_at(&covered, centre - REACH_MS + k * STEP_MS)).collect();
        if ratio == 1.0 {
            check.now = fit_at(&covered, 0);
        }
        let (k, fit) = fits.iter().copied().enumerate().max_by(|a, b| a.1.total_cmp(&b.1)).unwrap_or((0, 0.0));
        let score = if ratio == 1.0 { fit + RATIO_MARGIN } else { fit };
        if best.as_ref().is_none_or(|b| score > b.0) {
            best = Some((score, ratio, k as i64, fits, centre));
        }
    }
    let Some((_, ratio, k, fits, centre)) = best else { return check };
    let covered = stretched(ratio);
    let coarse = centre - REACH_MS + k * STEP_MS;
    // To 10 ms, then to where speech starts: subtitles stay up after the words, which pulls the best overlap late.
    let near = (-STEP_MS / 10..=STEP_MS / 10).map(|i| coarse + i * 10).max_by(|a, b| fit_at(&covered, *a).total_cmp(&fit_at(&covered, *b))).unwrap_or(coarse);
    let starts: Vec<i64> = lines.iter().map(|l| (l.start_ms as f64 * ratio).round() as i64 + near).collect();
    let mut late: Vec<i64> = speech
        .iter()
        // Speech already going when listening began has no start to compare.
        .filter(|s| !heard.iter().any(|h| (s.start_ms - h.start_ms).abs() < 50))
        .filter_map(|s| starts.iter().map(|l| s.start_ms - l).min_by_key(|d| d.abs()))
        .filter(|d| d.abs() <= 700)
        .collect();
    late.sort_unstable();
    let offset = if late.len() >= 5 { near + late[late.len() / 2] } else { near };

    check.offset_ms = offset;
    check.ratio = ratio;
    check.shift_ms = ((middle - offset) as f64 / ratio).round() as i64;
    check.shift_ms = middle - check.shift_ms;
    check.fit = fits[k as usize];
    check.next = fits
        .iter()
        .enumerate()
        .filter(|(i, _)| (*i as i64 - k).abs() * STEP_MS >= APART_MS)
        .map(|(_, f)| *f)
        .fold(-1.0, f64::max);
    check.lines = lines
        .iter()
        .filter(|l| {
            let at = ((l.start_ms + l.end_ms) as f64 / 2.0 * ratio).round() as i64 + offset;
            heard.iter().any(|h| h.start_ms <= at && at < h.end_ms)
        })
        .count();
    let enough = spoken >= SURE_SPEECH_MS && total - spoken >= SURE_SPEECH_MS / 3;
    check.sure = enough && check.lines >= SURE_LINES && check.fit >= SURE_FIT && check.fit - check.next >= SURE_MARGIN;
    check.unrelated = spoken >= 2 * SURE_SPEECH_MS && total - spoken >= SURE_SPEECH_MS / 2 && check.fit < 0.4 && check.fit - check.next < 0.05;
    check
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::subtitles::align::tests::{Lcg, track};
    use crate::subtitles::timing::{retime_cues, shift_cues};

    /// What a voice detector hears of `cues` between `from` and `to`: speech starts a little off
    /// the line's start and ends before the line goes; one line in ten is not heard, music or a
    /// crowd is taken for speech now and then, and long lines have a pause in them.
    fn hear(cues: &[Cue], from: i64, to: i64, seed: u64) -> (Vec<Span>, Vec<Span>) {
        let mut rng = Lcg(seed);
        let heard = vec![Span { start_ms: from, end_ms: to }];
        let mut speech = Vec::new();
        for c in cues {
            let start = c.start_ms + rng.next(260) - 60;
            let end = (c.end_ms - rng.next(900)).max(start + 300);
            let missed = rng.next(10) == 0;
            if rng.next(12) == 0 {
                let noise = c.end_ms + rng.next(2_000);
                speech.push(Span { start_ms: noise, end_ms: noise + 500 + rng.next(1_500) });
            }
            if missed {
                continue;
            }
            if end - start > 3_000 && rng.next(2) == 0 {
                let mid = (start + end) / 2;
                speech.push(Span { start_ms: start, end_ms: mid - 200 });
                speech.push(Span { start_ms: mid + 200, end_ms: end });
            } else {
                speech.push(Span { start_ms: start, end_ms: end });
            }
        }
        (heard, speech)
    }

    /// Of `runs` made-up videos: how many were `sure`, how many of those were wrong by more than 400 ms.
    fn measure(runs: u64, minutes: f64, wrong_file: bool, offset: i64, ratio: f64) -> (u64, u64, i64) {
        let (mut sure, mut wrong, mut worst) = (0, 0, 0);
        for seed in 0..runs {
            let truth = track(900, 100 + seed);
            let from = 60_000 + (seed as i64 % 7) * 400_000;
            let (heard, speech) = hear(&truth, from, from + (minutes * 60_000.0) as i64, 7 + seed);
            let file = if wrong_file { track(900, 9_000 + seed) } else { shift_cues(&retime_cues(&truth, 1.0 / ratio, 0), -offset) };
            let check = check_heard(&file, &heard, &speech);
            if !check.sure {
                continue;
            }
            sure += 1;
            // Where a line in the middle of the part heard ends up.
            let middle = heard[0].start_ms + (heard[0].end_ms - heard[0].start_ms) / 2;
            let i = truth.iter().position(|c| c.start_ms >= middle).unwrap();
            let off = ((file[i].start_ms as f64 * check.ratio).round() as i64 + check.offset_ms - truth[i].start_ms).abs();
            worst = worst.max(off);
            if wrong_file || off > 400 {
                wrong += 1;
            }
        }
        (sure, wrong, worst)
    }

    /// PAL speed: a file made for 25 fps shown with a 23.976 fps video.
    const PAL: f64 = 25.0 * 1001.0 / 24_000.0;

    #[test]
    fn finds_made_up_offsets_and_frame_rates() {
        for (offset, ratio) in [(2_300, 1.0), (-8_000, 1.0), (95_000, 1.0), (1_500, PAL)] {
            let (sure, wrong, worst) = measure(6, 3.0, false, offset, ratio);
            assert!(sure >= 5 && wrong == 0, "offset {offset} ratio {ratio}: sure {sure}/6, wrong {wrong}, worst {worst} ms");
        }
    }

    #[test]
    fn a_file_for_something_else_is_never_moved() {
        assert_eq!(measure(12, 2.0, true, 0, 1.0).0, 0);
        for seed in 0..4 {
            let truth = track(900, 100 + seed);
            let (heard, speech) = hear(&truth, 60_000, 540_000, seed);
            assert!(!check_heard(&truth, &heard, &speech).unrelated);
            assert!(!check_heard(&track(900, 5_000 + seed), &heard, &speech).sure);
        }
    }

    /// A file for a cut without a 40 s scene: before and after the scene each part has its own
    /// offset; with both in the part heard there is no one answer, and nothing is moved wrongly.
    #[test]
    fn a_different_cut_is_found_part_by_part() {
        for seed in 0..4 {
            let truth = track(900, 300 + seed);
            let at = truth[200].start_ms - 50;
            let file: Vec<Cue> = truth.iter().enumerate().map(|(i, c)| if i < 200 { c.clone() } else { shift_cues(std::slice::from_ref(c), -40_000).remove(0) }).collect();
            let check = |from: i64, to: i64| {
                let (heard, speech) = hear(&truth, from, to, seed);
                check_heard(&file, &heard, &speech)
            };
            let before = check(at - 200_000, at);
            let after = check(at, at + 200_000);
            assert!(before.sure && before.offset_ms.abs() < 400, "{before:?}");
            assert!(after.sure && (after.offset_ms - 40_000).abs() < 400, "{after:?}");
            let across = check(at - 100_000, at + 100_000);
            assert!(!across.sure || across.offset_ms.abs() < 400 || (across.offset_ms - 40_000).abs() < 400, "{across:?}");
        }
    }

    /// The figures in docs/architecture.md:
    /// `cargo test --release -p mitaii-core --lib heard::tests::figures -- --ignored --nocapture`
    #[test]
    #[ignore = "a measurement, about a minute in release"]
    fn figures() {
        for minutes in [1.0, 1.5, 2.0, 3.0, 4.0] {
            let (sure, wrong, _) = measure(1_000, minutes, true, 0, 1.0);
            println!("another video's file, {minutes} min heard: {sure}/1000 sure (each one wrong: {wrong})");
        }
        for (offset, ratio) in [(0, 1.0), (2_300, 1.0), (-8_000, 1.0), (95_000, 1.0), (1_500, PAL)] {
            for minutes in [1.0, 1.5, 2.0, 3.0, 4.0] {
                let (sure, wrong, worst) = measure(200, minutes, false, offset, ratio);
                println!("offset {offset} ratio {ratio:.4}, {minutes} min heard: {sure}/200 sure, {wrong} wrong by over 400 ms, worst {worst} ms");
            }
        }
        let (mut right, mut other) = (0, 0);
        for seed in 0..200 {
            let truth = track(900, 100 + seed);
            let (heard, speech) = hear(&truth, 60_000, 540_000, seed);
            right += u64::from(check_heard(&truth, &heard, &speech).unrelated);
            other += u64::from(check_heard(&track(900, 5_000 + seed), &heard, &speech).unrelated);
        }
        println!("called unrelated after 8 min: {other}/200 files for something else, {right}/200 right ones");
    }

    #[test]
    fn too_little_heard_says_nothing() {
        let truth = track(300, 5);
        let (heard, speech) = hear(&truth, 60_000, 75_000, 1);
        let check = check_heard(&truth, &heard, &speech);
        assert!(!check.sure && !check.unrelated);
        assert_eq!(check_heard(&[], &heard, &speech).fit, 0.0);
        assert!(!check_heard(&truth, &[], &[]).sure);
    }
}
