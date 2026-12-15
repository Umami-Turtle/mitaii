//! Forgetting (KNOW-22): how an item's estimate fades while the learner does
//! not meet it.
//!
//! Decay is a reading of a record at a moment, never stored: the record is
//! what its log gives ([`super::replay`]), and [`decay`] says how much of its
//! estimate is left `now`. So replaying a log still equals recording it event
//! by event, and nothing has to run while the learner is away.
//!
//! The learner's own word stands: a word they marked known, or whose flashcard
//! matured, keeps its state and is never drawn as fading; only its estimate
//! falls, slowly. Words only taken as known (from exposures, KNOW-10, or the
//! vocabulary check, KNOW-24) are drawn as fading once enough of their
//! estimate has gone, and are offered in the weekly sweep (KNOW-11).
//!
//! The curve is the power law FSRS uses for retention (**Documented**:
//! `R(t) = (1 + 19/81 · t/S)^-0.5`, open-spaced-repetition's FSRS-4.5, where
//! `S` is the time at which 90% is left). The stabilities are guesses
//! (**Assumed**, to be fitted to sweep answers later): 90 days for a word only
//! taken as known with no exposure behind it, half as much again per session
//! it was seen in (up to 8), a year for a confirmed word. With the default
//! threshold (85% of the estimate left) a word from the vocabulary check that
//! never turns up fades after about five months, one seen in three sessions
//! after about a year.

use super::{CardStatus, KnowledgeRecord, KnowledgeState, Rules};
use serde::Serialize;

const DAY_MS: f64 = 86_400_000.0;

/// FSRS-4.5's retention curve: `FACTOR` and `DECAY` make `R(S) = 0.9`.
const FACTOR: f64 = 19.0 / 81.0;
const DECAY: f64 = -0.5;

/// Days a confirmed word (a mark or a mature card) keeps 90% (**Assumed**).
pub const CONFIRMED_STABILITY_DAYS: f64 = 365.0;

/// How much of an item's estimate is left at a moment.
#[derive(Debug, Clone, Copy, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Decay {
    /// Whole days since the item was last met (seen, looked up, marked, reviewed).
    pub idle_days: u32,
    /// Share of the estimate left, from 0 to 1.
    pub retention: f64,
    /// The estimate now: the record's `p_known` times `retention`.
    pub p_now: f64,
    /// Taken as known but not confirmed, and so much of the estimate gone
    /// that it may be forgotten (see [`Rules::fade_below`]).
    pub fading: bool,
}

/// Days after which `retention` reaches 90% for this record (**Assumed**).
pub fn stability_days(record: &KnowledgeRecord, rules: &Rules) -> f64 {
    if record.confirmed || record.card == CardStatus::Mature {
        return CONFIRMED_STABILITY_DAYS.max(rules.stability_days);
    }
    rules.stability_days * (1.0 + 0.5 * f64::from(record.sessions.min(8)))
}

/// The share of memory left after `idle_days` with this stability.
pub fn retention(idle_days: f64, stability: f64) -> f64 {
    if idle_days <= 0.0 || stability <= 0.0 {
        return 1.0;
    }
    (1.0 + FACTOR * idle_days / stability).powf(DECAY)
}

/// The record's estimate at `now` (milliseconds since the epoch).
pub fn decay(record: &KnowledgeRecord, now: i64, rules: &Rules) -> Decay {
    let last = record.updated.max(record.last_seen);
    let idle_ms = (now - last).max(0) as f64;
    let idle_days = (idle_ms / DAY_MS).floor();
    let retention = retention(idle_ms / DAY_MS, stability_days(record, rules));
    let retention = (retention * 1000.0).round() / 1000.0;
    let p_now = (record.p_known * retention * 100.0).round() / 100.0;
    let fading = record.state == KnowledgeState::Known
        && !record.confirmed
        && record.card == CardStatus::None
        && retention < rules.fade_below;
    Decay {
        idle_days: idle_days.min(f64::from(u32::MAX)) as u32,
        retention,
        p_now,
        fading,
    }
}

#[cfg(test)]
mod tests {
    use super::super::KnowledgeEvent::{AssumeKnown, Card, Exposure, Glance, Mark};
    use super::super::{KnowledgeEvent, Mark as M, replay};
    use super::*;

    const DAY: i64 = 86_400_000;
    const MIN: i64 = 60_000;

    fn assuming() -> Rules {
        Rules {
            assume_known: true,
            ..Rules::default()
        }
    }

    fn record(events: &[KnowledgeEvent]) -> KnowledgeRecord {
        replay("de", "x", events, &assuming()).unwrap()
    }

    /// Three exposures a day for three days: taken as known on the third.
    fn seen_often() -> Vec<KnowledgeEvent> {
        (0..9)
            .map(|i| Exposure {
                at: (i / 3) * DAY + (i % 3) * MIN,
            })
            .collect()
    }

    #[test]
    fn follows_the_fsrs_curve() {
        assert_eq!(retention(0.0, 90.0), 1.0);
        assert!((retention(90.0, 90.0) - 0.9).abs() < 1e-9);
        let mut last = 1.0;
        for days in [1.0, 30.0, 90.0, 365.0, 3650.0] {
            let r = retention(days, 90.0);
            assert!(r < last && r > 0.0, "{days}: {r}");
            last = r;
        }
    }

    #[test]
    fn a_word_taken_as_known_fades_after_months_unseen() {
        let r = record(&seen_often());
        assert_eq!(r.state, KnowledgeState::Known);
        let at = r.updated;
        let soon = decay(&r, at + 30 * DAY, &assuming());
        assert!(!soon.fading && soon.p_now <= r.p_known && soon.p_now > 0.7, "{soon:?}");
        assert_eq!(soon.idle_days, 30);
        // Seen in three sessions: about a year before it fades.
        assert!(!decay(&r, at + 300 * DAY, &assuming()).fading);
        let later = decay(&r, at + 420 * DAY, &assuming());
        assert!(later.fading && later.p_now < soon.p_now, "{later:?}");
        // Meeting it again brings it back.
        let mut again = seen_often();
        again.push(Exposure { at: at + 419 * DAY });
        assert!(!decay(&record(&again), at + 420 * DAY, &assuming()).fading);
    }

    #[test]
    fn a_word_from_the_vocabulary_check_fades_sooner() {
        let r = record(&[AssumeKnown { at: 0 }]);
        assert!(!decay(&r, 120 * DAY, &assuming()).fading);
        assert!(decay(&r, 160 * DAY, &assuming()).fading);
    }

    #[test]
    fn the_learners_own_word_never_fades_but_its_estimate_does() {
        for events in [
            vec![Mark {
                at: 0,
                state: M::Known,
            }],
            vec![Card {
                at: 0,
                mature: true,
            }],
        ] {
            let r = record(&events);
            let d = decay(&r, 2000 * DAY, &assuming());
            assert!(!d.fading);
            assert!(d.p_now < r.p_known && d.p_now > 0.5, "{d:?}");
        }
    }

    #[test]
    fn only_known_words_fade_and_a_threshold_of_zero_turns_it_off() {
        let seen = record(&[Exposure { at: 0 }, Glance { at: 1 }]);
        assert!(!decay(&seen, 5000 * DAY, &assuming()).fading);
        let r = record(&[AssumeKnown { at: 0 }]);
        let off = Rules {
            fade_below: 0.0,
            ..assuming()
        };
        assert!(!decay(&r, 5000 * DAY, &off).fading);
        // Time before the record (a clock set back) is no time at all.
        assert_eq!(decay(&r, -DAY, &assuming()).retention, 1.0);
    }

    #[test]
    fn serializes_for_the_app() {
        let r = record(&[AssumeKnown { at: 0 }]);
        let json = serde_json::to_string(&decay(&r, 200 * DAY, &assuming())).unwrap();
        assert!(json.starts_with(r#"{"idleDays":200,"retention":"#), "{json}");
        assert!(json.ends_with(r#""fading":true}"#), "{json}");
    }
}
