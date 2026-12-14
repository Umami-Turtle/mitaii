//! Finding speech in audio, so a subtitle can be aligned to what is said
//! when the stream has no subtitle track of its own.
//!
//! The detector is `earshot` (MIT/Apache-2.0): a small neural network over
//! 16 ms frames of 16 kHz audio, trained to tell voice from music and noise in
//! any language. Audio at other rates is resampled first. Its per-frame
//! scores are smoothed into spans the same way `earshot::segments` does,
//! but incrementally, so audio can be fed as it plays. Speech in the first
//! 320 ms after starting or seeking is not reported: the network needs that
//! long to settle.

use super::align::Span;

const RATE: f64 = earshot::SAMPLE_RATE as f64;
const FRAME: usize = earshot::FRAME_SIZE;
const FRAME_MS: f64 = FRAME as f64 * 1000.0 / RATE;

// The thresholds of `earshot::SegmenterOptions::default()`.
const SMOOTHING: f32 = 0.4;
const ATTACK: f32 = 0.6;
const DECAY: f32 = 0.5;
const PREROLL_FRAMES: usize = 5;
const MIN_FRAMES: usize = 6;
const START_FRAMES: u16 = 2;
const END_FRAMES: u16 = 4;
/// Pauses shorter than this inside speech are not worth a span boundary.
const MERGE_GAP_MS: i64 = 250;
/// Frames (16 ms each) the detector needs before its answers mean anything.
const WARM_UP_FRAMES: usize = 20;

enum State {
    Silence,
    PendingStart { voice_frames: u16 },
    Voice { start: usize, silence_frames: u16 },
}

/// Turns any sample rate into 16 kHz, a sample at a time. Downsampling
/// averages the input samples that fall into each output sample (a box
/// filter: enough to keep aliasing out of a voice detector's way);
/// upsampling interpolates linearly.
struct Resampler {
    /// Input samples per output sample.
    step: f64,
    seen: u64,
    sum: f64,
    count: u32,
    current: u64,
    previous: f32,
    next_out: u64,
}

impl Resampler {
    fn new(sample_rate: f64) -> Resampler {
        Resampler {
            step: sample_rate / RATE,
            seen: 0,
            sum: 0.0,
            count: 0,
            current: 0,
            previous: 0.0,
            next_out: 0,
        }
    }

    fn push(&mut self, x: f32, out: &mut impl FnMut(f32)) {
        let x = if x.is_finite() {
            x.clamp(-1.0, 1.0)
        } else {
            0.0
        };
        let g = self.seen;
        self.seen += 1;
        if self.step == 1.0 {
            out(x);
        } else if self.step > 1.0 {
            let k = (g as f64 / self.step) as u64;
            if k != self.current && self.count > 0 {
                out((self.sum / f64::from(self.count)) as f32);
                self.sum = 0.0;
                self.count = 0;
            }
            self.current = k;
            self.sum += f64::from(x);
            self.count += 1;
        } else {
            if g > 0 {
                while (self.next_out as f64) * self.step < g as f64 {
                    let frac = (self.next_out as f64 * self.step - (g - 1) as f64) as f32;
                    out(self.previous + (x - self.previous) * frac);
                    self.next_out += 1;
                }
            }
            self.previous = x;
        }
    }
}

/// Finds speech in audio fed in pieces, as it plays.
pub struct SpeechDetector {
    detector: Box<earshot::Detector>,
    resampler: Resampler,
    frame: Vec<f32>,
    smoothed: f32,
    frames: usize,
    state: State,
    /// Time of frame 0.
    base_ms: i64,
    /// The latest span, held back in case the next one follows closely.
    held: Option<Span>,
    done: Vec<Span>,
}

impl SpeechDetector {
    /// `sample_rate` of the audio that will be pushed, in Hz (8,000–384,000).
    pub fn new(sample_rate: f64) -> SpeechDetector {
        let rate = if sample_rate.is_finite() {
            sample_rate.clamp(8_000.0, 384_000.0)
        } else {
            RATE
        };
        SpeechDetector {
            detector: earshot::Detector::default_boxed(),
            resampler: Resampler::new(rate),
            frame: Vec::with_capacity(FRAME),
            smoothed: 0.0,
            frames: 0,
            state: State::Silence,
            base_ms: 0,
            held: None,
            done: Vec::new(),
        }
    }

    /// Feeds mono samples in [-1, 1], continuing where the last call ended.
    /// Returns the spans of speech that are complete so far.
    pub fn push(&mut self, samples: &[f32]) -> Vec<Span> {
        let mut resampler = std::mem::replace(&mut self.resampler, Resampler::new(RATE));
        for &x in samples {
            resampler.push(x, &mut |y| {
                self.frame.push(y);
                if self.frame.len() == FRAME {
                    self.step_frame();
                    self.frame.clear();
                }
            });
        }
        self.resampler = resampler;
        std::mem::take(&mut self.done)
    }

    /// Ends the audio: returns the spans still open.
    pub fn finish(&mut self) -> Vec<Span> {
        if let State::Voice { start, .. } = self.state
            && self.frames - start >= MIN_FRAMES
        {
            self.emit(start, self.frames);
        }
        self.state = State::Silence;
        let mut out = std::mem::take(&mut self.done);
        out.extend(self.held.take());
        out
    }

    /// Starts over at `at_ms`, e.g. after the video was seeked. Spans in
    /// progress are dropped.
    pub fn reset(&mut self, at_ms: i64) {
        let rate = self.resampler.step * RATE;
        self.resampler = Resampler::new(rate);
        self.detector.reset();
        self.frame.clear();
        self.smoothed = 0.0;
        self.frames = 0;
        self.state = State::Silence;
        self.base_ms = at_ms;
        self.done.extend(self.held.take());
    }

    fn step_frame(&mut self) {
        let n = self.frames;
        self.frames += 1;
        // The network's memory starts out leaning towards "voice" and takes
        // about 20 frames to settle on any sound, so its first answers after a
        // start or a seek are not used.
        let raw = self.detector.predict(self.frame.as_slice()).as_f32();
        let raw = if n < WARM_UP_FRAMES { 0.0 } else { raw };
        self.smoothed = SMOOTHING * self.smoothed + (1.0 - SMOOTHING) * raw;
        let threshold = if matches!(self.state, State::Voice { .. }) {
            DECAY
        } else {
            ATTACK
        };
        let voice = self.smoothed >= threshold;
        match &mut self.state {
            State::Silence => {
                if voice {
                    self.state = State::PendingStart { voice_frames: 1 };
                }
            }
            State::PendingStart { voice_frames } => {
                if voice {
                    *voice_frames += 1;
                    if *voice_frames >= START_FRAMES {
                        let start =
                            (n + 1 - usize::from(*voice_frames)).saturating_sub(PREROLL_FRAMES);
                        self.state = State::Voice {
                            start,
                            silence_frames: 0,
                        };
                    }
                } else {
                    self.state = State::Silence;
                }
            }
            State::Voice {
                start,
                silence_frames,
            } => {
                *silence_frames = if voice { 0 } else { *silence_frames + 1 };
                if *silence_frames >= END_FRAMES {
                    let start = *start;
                    self.state = State::Silence;
                    if n - start >= MIN_FRAMES {
                        self.emit(start, n);
                    }
                }
            }
        }
    }

    fn emit(&mut self, start_frame: usize, end_frame: usize) {
        let ms = |frame: usize| self.base_ms + (frame as f64 * FRAME_MS).round() as i64;
        let span = Span {
            start_ms: ms(start_frame),
            end_ms: ms(end_frame),
        };
        match self.held.as_mut() {
            Some(held) if span.start_ms - held.end_ms < MERGE_GAP_MS => {
                held.end_ms = held.end_ms.max(span.end_ms)
            }
            _ => self.done.extend(self.held.replace(span)),
        }
    }
}

/// Spans of speech in a whole recording: mono samples in [-1, 1] at
/// `sample_rate` Hz, starting at time 0.
pub fn detect_speech(samples: &[f32], sample_rate: f64) -> Vec<Span> {
    let mut detector = SpeechDetector::new(sample_rate);
    let mut spans = detector.push(samples);
    spans.extend(detector.finish());
    spans
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::subtitles::align::tests::Lcg;
    use std::f32::consts::TAU;

    /// A crude voice: a glottal pulse train at a wandering pitch through three
    /// vowel formants, switching vowels and loudness at syllable rate.
    fn voice(seconds: f32, rate: f32, seed: u64) -> Vec<f32> {
        let mut rng = Lcg(seed);
        let vowels = [
            [730.0, 1090.0, 2440.0],
            [270.0, 2290.0, 3010.0],
            [570.0, 840.0, 2410.0],
            [300.0, 870.0, 2240.0],
            [530.0, 1840.0, 2480.0],
        ];
        let n = (seconds * rate) as usize;
        let mut out = Vec::with_capacity(n);
        let mut phase = 0.0f32;
        // Two-pole resonators, one per formant.
        let mut state = [[0.0f32; 2]; 3];
        let mut vowel = vowels[0];
        let syllable = (rate * 0.2) as usize;
        for i in 0..n {
            if i % syllable == 0 {
                vowel = vowels[rng.next(5) as usize];
            }
            let t = i as f32 / rate;
            let pitch = 120.0 + 30.0 * (TAU * 0.7 * t).sin();
            phase += pitch / rate;
            let pulse = if phase >= 1.0 {
                phase -= 1.0;
                1.0
            } else {
                0.0
            };
            let noise = (rng.next(2001) as f32 / 1000.0 - 1.0) * 0.02;
            let mut y = 0.0;
            for (f, s) in vowel.iter().zip(state.iter_mut()) {
                let r = (-std::f32::consts::PI * 90.0 / rate).exp();
                let a1 = 2.0 * r * (TAU * f / rate).cos();
                let v = pulse + noise + a1 * s[0] - r * r * s[1];
                s[1] = s[0];
                s[0] = v;
                y += v;
            }
            let pos = (i % syllable) as f32 / syllable as f32;
            let envelope = (std::f32::consts::PI * pos).sin().powf(0.5);
            out.push(y * envelope * 0.02);
        }
        out
    }

    fn silence(seconds: f32, rate: f32) -> Vec<f32> {
        vec![0.0; (seconds * rate) as usize]
    }

    fn tone(seconds: f32, rate: f32, hz: f32) -> Vec<f32> {
        (0..(seconds * rate) as usize)
            .map(|i| 0.3 * (TAU * hz * i as f32 / rate).sin())
            .collect()
    }

    #[test]
    fn hears_nothing_in_silence_noise_or_steady_tones() {
        assert!(detect_speech(&silence(5.0, 48_000.0), 48_000.0).is_empty());
        for rate in [16_000.0f32, 44_100.0, 48_000.0] {
            for hz in [100.0, 220.0, 440.0, 1000.0, 3000.0] {
                let spans = detect_speech(&tone(5.0, rate, hz), f64::from(rate));
                assert!(spans.is_empty(), "{hz} Hz tone at {rate} Hz: {spans:?}");
            }
        }
        let mut rng = Lcg(5);
        let noise: Vec<f32> = (0..80_000)
            .map(|_| (rng.next(2001) as f32 / 1000.0 - 1.0) * 0.2)
            .collect();
        assert!(detect_speech(&noise, 16_000.0).is_empty());
        assert!(detect_speech(&[], 16_000.0).is_empty());
        assert!(detect_speech(&[f32::NAN; 4000], 16_000.0).is_empty());
    }

    #[test]
    fn finds_the_voiced_stretches_at_any_rate() {
        for rate in [
            16_000.0f32,
            48_000.0,
            44_100.0,
            22_050.0,
            12_000.0,
            11_025.0,
        ] {
            let mut audio = silence(2.0, rate);
            audio.extend(voice(3.0, rate, 1));
            audio.extend(silence(3.0, rate));
            audio.extend(voice(2.0, rate, 2));
            audio.extend(silence(1.0, rate));
            let spans = detect_speech(&audio, f64::from(rate));
            assert_eq!(spans.len(), 2, "{rate} Hz: {spans:?}");
            for (span, (start, end)) in spans.iter().zip([(2_000, 5_000), (8_000, 10_000)]) {
                // Inside the voiced stretch (give or take the pre-roll and end
                // delay) and covering most of it; this crude voice's syllables
                // fade in, so the very start can be missed.
                assert!(
                    span.start_ms >= start - 300 && span.end_ms <= end + 300,
                    "{rate} Hz: {spans:?}"
                );
                let covered = span.end_ms.min(end) - span.start_ms.max(start);
                assert!(
                    covered as f64 >= 0.7 * (end - start) as f64,
                    "{rate} Hz: {spans:?}"
                );
            }
        }
    }

    #[test]
    fn streams_in_pieces_like_a_whole() {
        let rate = 48_000.0;
        let mut audio = silence(1.0, rate);
        audio.extend(voice(2.0, rate, 3));
        audio.extend(silence(2.0, rate));
        let whole = detect_speech(&audio, 48_000.0);
        let mut detector = SpeechDetector::new(48_000.0);
        let mut pieces = Vec::new();
        for chunk in audio.chunks(128 * 3 + 7) {
            pieces.extend(detector.push(chunk));
        }
        pieces.extend(detector.finish());
        assert_eq!(pieces, whole);
        assert!(!whole.is_empty());

        // After a seek, times continue from the new position.
        let mut detector = SpeechDetector::new(48_000.0);
        detector.push(&audio[..24_000]);
        detector.reset(60_000);
        let mut spans = detector.push(&audio);
        spans.extend(detector.finish());
        assert!((spans[0].start_ms - 61_000).abs() <= 300, "{spans:?}");
    }
}
