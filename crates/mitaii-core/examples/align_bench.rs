//! Times subtitle parsing and alignment on synthetic film-like tracks.
//!
//!     cargo run --release -p mitaii-core --example align_bench -- [lines]

use mitaii_core::subtitles::Cue;
use mitaii_core::subtitles::align::{AlignOptions, align_to_reference};
use mitaii_core::subtitles::formats::{ParseOptions, parse_subtitles};
use mitaii_core::subtitles::timing::shift_cues;
use std::time::Instant;

struct Lcg(u64);
impl Lcg {
    fn next(&mut self, below: u64) -> i64 {
        self.0 = self
            .0
            .wrapping_mul(6_364_136_223_846_793_005)
            .wrapping_add(1_442_695_040_888_963_407);
        ((self.0 >> 33) % below) as i64
    }
}

/// Lines of 0.8–5 s with pauses of 0.1–4 s, one in twenty followed by 15 s more.
fn track(lines: usize, seed: u64) -> Vec<Cue> {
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

/// The same speech split differently, as another language's track would be.
fn resegment(cues: &[Cue]) -> Vec<Cue> {
    cues.iter()
        .enumerate()
        .flat_map(|(i, c)| {
            if i % 5 == 0 && c.end_ms - c.start_ms > 2000 {
                let mid = (c.start_ms + c.end_ms) / 2;
                vec![
                    Cue::new(c.start_ms + 90, mid - 40, "a"),
                    Cue::new(mid + 40, c.end_ms - 70, "b"),
                ]
            } else {
                vec![Cue::new(
                    c.start_ms - 60 + (i as i64 % 7) * 20,
                    c.end_ms + 50 - (i as i64 % 3) * 40,
                    "x",
                )]
            }
        })
        .collect()
}

fn best<T>(mut run: impl FnMut() -> T) -> (T, f64) {
    let mut fastest = f64::INFINITY;
    let mut out = None;
    for _ in 0..3 {
        let start = Instant::now();
        out = Some(run());
        fastest = fastest.min(start.elapsed().as_secs_f64() * 1000.0);
    }
    (out.unwrap(), fastest)
}

fn main() {
    let lines: usize = std::env::args()
        .nth(1)
        .and_then(|n| n.parse().ok())
        .unwrap_or(1500);
    let truth = track(lines, 3);

    let srt: String = truth
        .iter()
        .enumerate()
        .map(|(i, c)| {
            let t = |ms: i64| {
                format!(
                    "{:02}:{:02}:{:02},{:03}",
                    ms / 3_600_000,
                    ms / 60_000 % 60,
                    ms / 1000 % 60,
                    ms % 1000
                )
            };
            format!(
                "{}\n{} --> {}\n<i>Zeile</i> {i}\nzweite Zeile\n\n",
                i + 1,
                t(c.start_ms),
                t(c.end_ms)
            )
        })
        .collect();
    let (parsed, ms) = best(|| parse_subtitles(&srt, &ParseOptions::default()).unwrap());
    println!("parse {} SRT cues: {ms:.2} ms", parsed.cues.len());

    let cut = truth[lines / 2].start_ms - 500;
    let stream: Vec<Cue> = truth
        .iter()
        .filter(|c| c.start_ms < cut || c.start_ms >= cut + 90_000)
        .map(|c| {
            if c.start_ms >= cut {
                shift_cues(std::slice::from_ref(c), -90_000).remove(0)
            } else {
                c.clone()
            }
        })
        .collect();
    let reference = resegment(&stream);
    let file = shift_cues(&truth, 3_000);
    let (a, ms) =
        best(|| align_to_reference(&track(lines, 99), &reference, &AlignOptions::default()));
    println!(
        "align two unrelated tracks: {ms:.0} ms; {} segment(s), confidence {:.2}",
        a.segments.len(),
        a.confidence
    );
    let pal = mitaii_core::subtitles::timing::retime_cues(&file, 23.976 / 25.0, 0);
    let (a, ms) = best(|| align_to_reference(&pal, &reference, &AlignOptions::default()));
    println!(
        "align a 25 fps file: {ms:.0} ms; ratio {:.5}, {} segment(s), confidence {:.2}",
        a.ratio,
        a.segments.len(),
        a.confidence
    );
    for (name, options) in [
        (
            "one offset",
            AlignOptions {
                split: false,
                detect_framerate: false,
                ..Default::default()
            },
        ),
        (
            "one offset + framerate",
            AlignOptions {
                split: false,
                ..Default::default()
            },
        ),
        (
            "splits",
            AlignOptions {
                detect_framerate: false,
                ..Default::default()
            },
        ),
        ("splits + framerate (default)", AlignOptions::default()),
    ] {
        let (a, ms) = best(|| align_to_reference(&file, &reference, &options));
        println!(
            "align {} to {} cues, {name}: {ms:.0} ms; {} segment(s), confidence {:.2}",
            file.len(),
            reference.len(),
            a.segments.len(),
            a.confidence
        );
    }
}
