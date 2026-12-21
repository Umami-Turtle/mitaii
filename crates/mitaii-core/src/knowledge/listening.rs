//! Knowing a word by ear (KNOW-19, KNOW-27, LISTEN-02).
//!
//! A record's reading evidence (exposures with the line shown, lookups, marks,
//! cards) gives [`super::estimate`]. Listening evidence is counted apart:
//!
//! - **heard**: the word was in a line heard before its text appeared
//!   (listen-first, SUB-08) or read aloud;
//! - **listen misses**: the learner pressed "Didn't catch that" (SUB-16) on a
//!   line with the word in it;
//! - **reviews by ear**: an audio-first card or an audio cloze (SRS-05/06)
//!   answered right or "again".
//!
//! [`ear_estimate`] is how likely the learner is to catch the word by ear. It
//! is a bet (**Assumed** weights, nothing fitted yet): it starts from the
//! reading estimate with a fixed lag, because a word is usually read before it
//! is caught in fast speech, and moves with the listening evidence. A miss is
//! weak (the line may have been missed for another of its words), a review by
//! ear strong.

use super::ignore::{ItemView, classify_line};
use super::{Comprehension, KnowledgeRecord, KnowledgeState};
use crate::lang::Token;
use serde::{Deserialize, Serialize};

/// How far behind reading listening is taken to be, in log-odds (**Assumed**).
pub const EAR_LAG: f64 = 1.0;
const HEARD: f64 = 0.3;
const MISS: f64 = 0.4;
const EAR_PASS: f64 = 1.0;
const EAR_FAIL: f64 = 1.5;

fn sigmoid(x: f64) -> f64 {
    1.0 / (1.0 + (-x).exp())
}

fn round2(p: f64) -> f64 {
    (p * 100.0).round() / 100.0
}

/// True when the record has any listening evidence of its own.
pub fn measured(r: &KnowledgeRecord) -> bool {
    r.heard + r.listen_misses + r.ear_passes + r.ear_fails > 0
}

/// The estimated probability, from 0 to 1, that the learner catches the item
/// by ear (see the module notes).
pub fn ear_estimate(r: &KnowledgeRecord) -> f64 {
    let reading = r.p_known.clamp(0.01, 0.99);
    let logit = (reading / (1.0 - reading)).ln() - EAR_LAG
        + HEARD * f64::from(r.heard.min(8))
        - MISS * f64::from(r.listen_misses.min(6))
        + EAR_PASS * f64::from(r.ear_passes.min(3))
        - EAR_FAIL * f64::from(r.ear_fails.min(3));
    round2(sigmoid(logit))
}

/// A word panel's summary of the two kinds of knowing.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum Level {
    /// 0.8 or more.
    Well,
    /// 0.5 or more.
    Some,
    NotYet,
}

impl Level {
    pub fn of(p: f64) -> Self {
        if p >= 0.8 {
            Level::Well
        } else if p >= 0.5 {
            Level::Some
        } else {
            Level::NotYet
        }
    }
}

/// Reading and listening knowledge of one item, for the word panel ("you read
/// it well; by ear, not yet").
#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Channels {
    pub reading: f64,
    pub ear: f64,
    pub reading_level: Level,
    pub ear_level: Level,
    /// The ear figure rests on listening evidence of the item's own, not only
    /// on the reading estimate.
    pub measured: bool,
    pub heard: u32,
    pub misses: u32,
    pub ear_passes: u32,
    pub ear_fails: u32,
}

pub fn channels(r: &KnowledgeRecord) -> Channels {
    let ear = ear_estimate(r);
    // Without any listening evidence of its own, a word is at best "some" by ear.
    let ear_level = match Level::of(ear) {
        Level::Well if !measured(r) => Level::Some,
        level => level,
    };
    Channels {
        reading: r.p_known,
        ear,
        reading_level: Level::of(r.p_known),
        ear_level,
        measured: measured(r),
        heard: r.heard,
        misses: r.listen_misses,
        ear_passes: r.ear_passes,
        ear_fails: r.ear_fails,
    }
}

/// A word often missed by ear (KNOW-27).
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MissedWord {
    pub key: String,
    pub state: KnowledgeState,
    pub misses: u32,
    pub ear_fails: u32,
    pub heard: u32,
    pub ear_passes: u32,
    /// Share of the times it was met that it was missed by ear.
    pub miss_rate: f64,
    pub ear: f64,
    pub last_seen: i64,
}

/// At least this many misses (by the H key or a review by ear) before a word
/// is listed (**Assumed**).
pub const MIN_MISSES: u32 = 2;

/// Words the learner often misses by ear, most missed first (KNOW-27): misses
/// by the H key count once, reviews by ear failed twice; the rate divides by
/// how often the word was met, so words in every line ("ich", "the") do not
/// fill the list by being everywhere. Ignored words are left out.
pub fn missed_by_ear(records: &[KnowledgeRecord], limit: usize) -> Vec<MissedWord> {
    let mut out: Vec<MissedWord> = records
        .iter()
        .filter(|r| r.state != KnowledgeState::Ignored && r.listen_misses + r.ear_fails >= MIN_MISSES)
        .map(|r| {
            let missed = f64::from(r.listen_misses + 2 * r.ear_fails);
            let met = f64::from(r.exposures + r.heard + 2 * (r.ear_passes + r.ear_fails)).max(1.0);
            MissedWord {
                key: r.key.clone(),
                state: r.state,
                misses: r.listen_misses,
                ear_fails: r.ear_fails,
                heard: r.heard,
                ear_passes: r.ear_passes,
                miss_rate: round2((missed / met).min(1.0)),
                ear: ear_estimate(r),
                last_seen: r.last_seen,
            }
        })
        .collect();
    out.sort_by(|a, b| {
        b.miss_rate
            .total_cmp(&a.miss_rate)
            .then(b.misses.cmp(&a.misses))
            .then(a.key.cmp(&b.key))
    });
    out.truncate(limit);
    out
}

/// How much of a title is caught by ear (LISTEN-02, a bet).
#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct EarScore {
    /// Expected number of word occurrences caught by ear.
    pub caught: f64,
    pub total: u32,
    pub ratio: f64,
}

#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TitleScores {
    /// Share of the words known: the comprehension figure (KNOW-18).
    pub reading: Comprehension,
    /// Share of the words expected to be caught by ear.
    pub ear: EarScore,
}

/// Reading and listening scores of analysed lines (a title's subtitles):
/// "you know 94 % of the words, you catch 78 % by ear". Words are counted the
/// way [`super::comprehension_of_lines`] counts them. A word counts towards the
/// ear figure with its [`ear_estimate`] when it is known, and not at all when
/// it is not: a word not known by reading is taken as not caught by ear.
pub fn title_scores(
    lines: &[Vec<Token>],
    item: &dyn Fn(&str) -> Option<KnowledgeRecord>,
) -> TitleScores {
    let (mut known, mut total, mut excluded) = (0, 0, 0);
    let mut caught = 0.0;
    for line in lines {
        for (t, class) in line.iter().zip(classify_line(line)) {
            let (true, None, Some(key)) = (t.is_word, t.part_of, t.item_key.as_deref()) else {
                continue;
            };
            let record = item(key);
            let view = record.as_ref().map(ItemView::from);
            let marked = view.is_some_and(|v| v.marked);
            let state = view.map(|v| v.state);
            if state == Some(KnowledgeState::Ignored) || (class.is_some() && !marked) {
                excluded += 1;
                continue;
            }
            total += 1;
            if state == Some(KnowledgeState::Known) {
                known += 1;
                caught += record.as_ref().map_or(0.0, ear_estimate);
            }
        }
    }
    TitleScores {
        reading: Comprehension::new(known, total, excluded),
        ear: EarScore {
            caught: round2(caught),
            total,
            ratio: if total > 0 { caught / f64::from(total) } else { 0.0 },
        },
    }
}

#[cfg(test)]
mod tests {
    use super::super::{KnowledgeEvent, Mark, Rules, replay};
    use super::*;
    use crate::lang::generic::segment_words;
    use KnowledgeEvent::{EarReview, Exposure, Heard, ListenMiss};

    fn run(events: &[KnowledgeEvent]) -> KnowledgeRecord {
        replay("de", "x", events, &Rules::default()).unwrap()
    }

    #[test]
    fn listening_counts_apart_from_reading() {
        let read = [KnowledgeEvent::Mark {
            at: 0,
            state: Mark::Known,
        }];
        let r = run(&read);
        // Known by reading, nothing heard yet: "read well, by ear some".
        let c = channels(&r);
        assert_eq!((c.reading_level, c.ear_level, c.measured), (Level::Well, Level::Some, false));
        // Missed by ear twice and failed a review by ear: "by ear, not yet".
        let mut log = read.to_vec();
        log.extend([ListenMiss { at: 1 }, ListenMiss { at: 2 }, EarReview { at: 3, passed: false }]);
        let missed = run(&log);
        assert_eq!(missed.p_known, r.p_known, "the reading estimate does not move");
        assert_eq!(missed.state, KnowledgeState::Known);
        assert_eq!(channels(&missed).ear_level, Level::NotYet);
        // Heard often and passed reviews by ear: well.
        let mut log = read.to_vec();
        log.extend([Heard { at: 1 }, Heard { at: 2 }, EarReview { at: 3, passed: true }]);
        assert_eq!(channels(&run(&log)).ear_level, Level::Well);
        // The events read as the extension stores them.
        let e: KnowledgeEvent = serde_json::from_str(r#"{"type":"earReview","at":3,"passed":true}"#).unwrap();
        assert_eq!(e, EarReview { at: 3, passed: true });
        let e: KnowledgeEvent = serde_json::from_str(r#"{"type":"heard","at":3}"#).unwrap();
        assert_eq!(e, Heard { at: 3 });
    }

    #[test]
    fn the_ear_estimate_follows_reading_and_stays_below_it_without_listening() {
        let seen = run(&[Exposure { at: 0 }]);
        assert!(ear_estimate(&seen) < seen.p_known);
        let known = run(&[KnowledgeEvent::Mark { at: 0, state: Mark::Known }]);
        assert!(ear_estimate(&known) < known.p_known && ear_estimate(&known) > 0.8);
    }

    #[test]
    fn lists_words_missed_often_for_their_share_of_meetings() {
        let mut everywhere = vec![Exposure { at: 0 }; 200];
        everywhere.extend([ListenMiss { at: 1 }, ListenMiss { at: 2 }, ListenMiss { at: 3 }]);
        let mut rare = vec![Exposure { at: 0 }; 4];
        rare.extend([ListenMiss { at: 1 }, ListenMiss { at: 2 }]);
        let once = [Exposure { at: 0 }, ListenMiss { at: 1 }];
        let records = [
            replay("de", "ich", &everywhere, &Rules::default()).unwrap(),
            replay("de", "Eichhörnchen", &rare, &Rules::default()).unwrap(),
            replay("de", "einmal", &once, &Rules::default()).unwrap(),
        ];
        let list = missed_by_ear(&records, 10);
        let keys: Vec<&str> = list.iter().map(|m| m.key.as_str()).collect();
        assert_eq!(keys, ["Eichhörnchen", "ich"]);
        assert_eq!(list[0].miss_rate, 0.5);
    }

    #[test]
    fn scores_a_title_by_reading_and_by_ear() {
        let mut tokens = segment_words("Ich gehe heute nach Hause");
        for t in tokens.iter_mut().filter(|t| t.is_word) {
            t.item_key = Some(t.text.to_lowercase());
            t.entry_ids = Some(vec![1]);
        }
        let known = run(&[KnowledgeEvent::Mark { at: 0, state: Mark::Known }]);
        let mut missed_log = vec![KnowledgeEvent::Mark { at: 0, state: Mark::Known }];
        missed_log.extend([ListenMiss { at: 1 }, ListenMiss { at: 2 }, ListenMiss { at: 3 }, EarReview { at: 4, passed: false }]);
        let missed = run(&missed_log);
        let scores = title_scores(&[tokens], &|key| match key {
            "ich" | "gehe" | "nach" => Some(known.clone()),
            "heute" => Some(missed.clone()),
            _ => None,
        });
        assert_eq!((scores.reading.known, scores.reading.total), (4, 5));
        assert!(scores.ear.ratio < scores.reading.ratio);
        assert!(scores.ear.ratio > 0.4, "{}", scores.ear.ratio);
        assert_eq!(scores.ear.total, 5);
    }
}
