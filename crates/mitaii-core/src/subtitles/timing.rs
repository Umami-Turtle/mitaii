//! Moving cues in time: a constant shift, and a linear stretch for files made
//! for a different framerate (a 25 fps PAL release runs 4% faster than the
//! 23.976 fps film).

use super::Cue;

fn map_times(cues: &[Cue], f: impl Fn(i64) -> i64) -> Vec<Cue> {
    cues.iter()
        .map(|c| {
            let mut c = c.clone();
            c.start_ms = f(c.start_ms);
            c.end_ms = f(c.end_ms);
            if let Some(words) = c.words.as_mut() {
                for w in words {
                    w.start_ms = f(w.start_ms);
                }
            }
            c
        })
        .collect()
}

/// Every cue (and word) moved by `offset_ms`; positive is later. Times may
/// become negative: such cues are simply never shown.
pub fn shift_cues(cues: &[Cue], offset_ms: i64) -> Vec<Cue> {
    map_times(cues, |t| t.saturating_add(offset_ms))
}

/// Every time stretched by `ratio` around `anchor_ms`, which stays put:
/// `t → anchor + (t − anchor) × ratio`. See [`framerate_ratio`] for the ratio
/// that fixes a framerate mismatch.
pub fn retime_cues(cues: &[Cue], ratio: f64, anchor_ms: i64) -> Vec<Cue> {
    if !ratio.is_finite() || ratio <= 0.0 {
        return cues.to_vec();
    }
    let anchor = anchor_ms as f64;
    map_times(cues, |t| {
        (anchor + (t as f64 - anchor) * ratio).round() as i64
    })
}

/// The stretch that moves a subtitle timed for `subtitle_fps` onto a video
/// playing at `video_fps`. A 25 fps subtitle on a 23.976 fps video:
/// `framerate_ratio(25, 23.976)` ≈ 1.0427, every line later and longer.
pub fn framerate_ratio(subtitle_fps: f64, video_fps: f64) -> f64 {
    subtitle_fps / video_fps
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::subtitles::CueWord;

    fn cues() -> Vec<Cue> {
        let mut a = Cue::new(1000, 2000, "a");
        a.words = Some(vec![CueWord {
            text: "a".into(),
            start_ms: 1500,
            conf: None,
        }]);
        vec![a, Cue::new(60_000, 61_000, "b")]
    }

    fn times(cues: &[Cue]) -> Vec<(i64, i64)> {
        cues.iter().map(|c| (c.start_ms, c.end_ms)).collect()
    }

    #[test]
    fn shifts_cues_and_words() {
        let shifted = shift_cues(&cues(), -1500);
        assert_eq!(times(&shifted), vec![(-500, 500), (58_500, 59_500)]);
        assert_eq!(shifted[0].words.as_ref().unwrap()[0].start_ms, 0);
        assert_eq!(shift_cues(&shifted, 1500), cues());
    }

    #[test]
    fn stretches_around_an_anchor() {
        let r = framerate_ratio(25.0, 23.976);
        let out = retime_cues(&cues(), r, 0);
        assert_eq!(
            times(&out)[1],
            ((60_000.0 * r).round() as i64, (61_000.0 * r).round() as i64)
        );
        // The anchor stays where it is.
        let out = retime_cues(&cues(), 2.0, 60_000);
        assert_eq!(times(&out), vec![(-58_000, -56_000), (60_000, 62_000)]);
        assert_eq!(out[0].words.as_ref().unwrap()[0].start_ms, -57_000);
        // A nonsense ratio changes nothing.
        assert_eq!(retime_cues(&cues(), f64::NAN, 0), cues());
        assert_eq!(retime_cues(&cues(), 0.0, 0), cues());
    }
}
