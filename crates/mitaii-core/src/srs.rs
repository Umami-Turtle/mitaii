//! Review scheduling for flashcards, built on FSRS.
//!
//! FSRS models each card's memory with a stability (how slowly it fades) and a
//! difficulty, and picks the interval at which the chance of recall falls to
//! the desired retention. The model here is the `fsrs` crate's default
//! (FSRS-7), which works in fractional days and so also schedules the
//! same-day repeats after a miss; there are no separate learning steps.

use fsrs::{FSRS, MemoryState};
use serde::{Deserialize, Serialize};

const DAY_MS: f64 = 86_400_000.0;
/// A card never comes back sooner than this, so a missed card is not shown
/// again while its answer is still in working memory.
pub const MIN_INTERVAL_MS: i64 = 60_000;
/// Nor later than this.
pub const MAX_INTERVAL_DAYS: f32 = 36_500.0;
pub const DEFAULT_RETENTION: f32 = 0.9;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Rating {
    Again,
    Hard,
    Good,
    Easy,
}

impl Rating {
    pub const ALL: [Rating; 4] = [Rating::Again, Rating::Hard, Rating::Good, Rating::Easy];
}

/// What the scheduler remembers about a card between reviews.
#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CardMemory {
    pub stability: f32,
    pub difficulty: f32,
    pub stability_fast: f32,
    /// When the card was last answered, in milliseconds since the Unix epoch.
    pub last_review: i64,
    pub due: i64,
    pub reps: u32,
    /// Times the card was forgotten after having been learnt.
    pub lapses: u32,
}

/// The result of answering a card one way.
#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Outcome {
    pub rating: Rating,
    pub memory: CardMemory,
    pub interval_days: f32,
}

#[derive(Debug)]
pub struct SrsError(String);

impl std::fmt::Display for SrsError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str(&self.0)
    }
}

impl std::error::Error for SrsError {}

pub struct Scheduler {
    fsrs: FSRS,
    retention: f32,
}

impl Scheduler {
    /// `parameters` are a learner's own fitted FSRS weights; empty means the
    /// defaults. `retention` is the share of reviews the learner wants to get
    /// right: higher means more reviews.
    pub fn new(parameters: &[f32], retention: f32) -> Result<Self, SrsError> {
        if !(0.7..=0.99).contains(&retention) {
            return Err(SrsError(format!(
                "retention {retention} is outside 0.70 to 0.99"
            )));
        }
        let fsrs = FSRS::new(parameters).map_err(|e| SrsError(e.to_string()))?;
        Ok(Self { fsrs, retention })
    }

    /// The four possible outcomes of reviewing `card` at `now` (a new card
    /// when `None`), in the order again, hard, good, easy.
    pub fn outcomes(&self, card: Option<&CardMemory>, now: i64) -> Result<[Outcome; 4], SrsError> {
        let state = card.map(memory_state);
        let elapsed = card.map_or(0.0, |c| days_between(c.last_review, now));
        let next = self
            .fsrs
            .next_states_with_elapsed_days(state, self.retention, elapsed)
            .map_err(|e| SrsError(e.to_string()))?;
        let reps = card.map_or(0, |c| c.reps) + 1;
        let lapses = card.map_or(0, |c| c.lapses);
        let build = |rating: Rating, item: &fsrs::ItemState| {
            let interval_days = item.interval.clamp(0.0, MAX_INTERVAL_DAYS);
            let wait = ((interval_days as f64 * DAY_MS) as i64).max(MIN_INTERVAL_MS);
            Outcome {
                rating,
                interval_days: (wait as f64 / DAY_MS) as f32,
                memory: CardMemory {
                    stability: item.memory.stability,
                    difficulty: item.memory.difficulty,
                    stability_fast: item.memory.stability_fast,
                    last_review: now,
                    due: now + wait,
                    reps,
                    // Forgetting a brand-new card is not a lapse.
                    lapses: lapses + u32::from(rating == Rating::Again && card.is_some()),
                },
            }
        };
        Ok([
            build(Rating::Again, &next.again),
            build(Rating::Hard, &next.hard),
            build(Rating::Good, &next.good),
            build(Rating::Easy, &next.easy),
        ])
    }

    pub fn review(
        &self,
        card: Option<&CardMemory>,
        rating: Rating,
        now: i64,
    ) -> Result<CardMemory, SrsError> {
        let outcomes = self.outcomes(card, now)?;
        Ok(outcomes[Rating::ALL.iter().position(|r| *r == rating).unwrap()].memory)
    }

    /// The estimated chance, from 0 to 1, that the learner recalls the card now.
    pub fn retrievability(&self, card: &CardMemory, now: i64) -> f32 {
        self.fsrs
            .current_retrievability(memory_state(card), days_between(card.last_review, now))
    }
}

fn memory_state(card: &CardMemory) -> MemoryState {
    MemoryState {
        stability: card.stability,
        difficulty: card.difficulty,
        stability_fast: card.stability_fast,
    }
}

fn days_between(from: i64, to: i64) -> f32 {
    ((to - from).max(0) as f64 / DAY_MS) as f32
}

#[cfg(test)]
mod tests {
    use super::*;

    const NOW: i64 = 1_800_000_000_000;
    const DAY: i64 = 86_400_000;

    fn scheduler() -> Scheduler {
        Scheduler::new(&[], DEFAULT_RETENTION).unwrap()
    }

    #[test]
    fn a_new_card_gets_longer_intervals_for_better_answers() {
        let o = scheduler().outcomes(None, NOW).unwrap();
        assert!(o[0].interval_days < o[1].interval_days);
        assert!(o[1].interval_days < o[2].interval_days);
        assert!(o[2].interval_days < o[3].interval_days);
        assert!(
            o[2].interval_days > 1.0,
            "a new card answered well waits more than a day"
        );
        assert_eq!(o[2].memory.reps, 1);
        assert_eq!(o[0].memory.lapses, 0);
    }

    #[test]
    fn a_missed_card_returns_within_the_session_but_not_instantly() {
        let again = scheduler().outcomes(None, NOW).unwrap()[0];
        assert_eq!(again.memory.due, NOW + MIN_INTERVAL_MS);
    }

    #[test]
    fn intervals_grow_with_successful_reviews() {
        let s = scheduler();
        let mut card = s.review(None, Rating::Good, NOW).unwrap();
        let mut last = card.due - card.last_review;
        for _ in 0..4 {
            card = s.review(Some(&card), Rating::Good, card.due).unwrap();
            let interval = card.due - card.last_review;
            assert!(interval > last, "{interval} should exceed {last}");
            last = interval;
        }
        assert_eq!(card.reps, 5);
    }

    #[test]
    fn forgetting_a_learnt_card_counts_as_a_lapse_and_shortens_the_wait() {
        let s = scheduler();
        let learnt = s.review(None, Rating::Good, NOW).unwrap();
        let later = learnt.due;
        let good = s.review(Some(&learnt), Rating::Good, later).unwrap();
        let again = s.review(Some(&learnt), Rating::Again, later).unwrap();
        assert_eq!(again.lapses, 1);
        assert!(again.due < good.due);
        assert!(again.stability < learnt.stability);
    }

    #[test]
    fn retrievability_is_the_target_at_the_due_date_and_falls_after() {
        let s = scheduler();
        let card = s.review(None, Rating::Good, NOW).unwrap();
        assert!(s.retrievability(&card, NOW) > 0.99);
        let at_due = s.retrievability(&card, card.due);
        assert!((at_due - DEFAULT_RETENTION).abs() < 0.01, "{at_due}");
        assert!(s.retrievability(&card, card.due + 30 * DAY) < at_due);
    }

    #[test]
    fn higher_retention_means_shorter_intervals() {
        let relaxed = Scheduler::new(&[], 0.8)
            .unwrap()
            .outcomes(None, NOW)
            .unwrap()[2];
        let strict = Scheduler::new(&[], 0.95)
            .unwrap()
            .outcomes(None, NOW)
            .unwrap()[2];
        assert!(strict.interval_days < relaxed.interval_days);
        assert!(Scheduler::new(&[], 0.5).is_err());
    }

    #[test]
    fn review_gives_the_memory_of_the_matching_outcome() {
        let s = scheduler();
        let card = s.review(None, Rating::Good, NOW).unwrap();
        let later = card.due + 3 * DAY;
        let outcomes = s.outcomes(Some(&card), later).unwrap();
        for (rating, outcome) in Rating::ALL.iter().zip(outcomes) {
            assert_eq!(outcome.rating, *rating);
            assert_eq!(
                s.review(Some(&card), *rating, later).unwrap(),
                outcome.memory
            );
            assert_eq!(outcome.memory.last_review, later);
            assert_eq!(outcome.memory.reps, 2);
        }
    }

    #[test]
    fn answers_order_the_next_intervals_for_a_learnt_card() {
        let s = scheduler();
        let card = s.review(None, Rating::Good, NOW).unwrap();
        let o = s.outcomes(Some(&card), card.due).unwrap();
        for pair in o.windows(2) {
            assert!(pair[0].memory.due <= pair[1].memory.due, "{pair:?}");
        }
        assert!(o[0].memory.due < o[2].memory.due && o[2].memory.due < o[3].memory.due);
        // Only forgetting counts as a lapse.
        assert_eq!(o.map(|x| x.memory.lapses), [1, 0, 0, 0]);
    }

    #[test]
    fn difficulty_stays_in_range_however_a_card_is_answered() {
        let s = scheduler();
        for rating in Rating::ALL {
            let mut card = s.review(None, rating, NOW).unwrap();
            for _ in 0..12 {
                card = s.review(Some(&card), rating, card.due).unwrap();
                assert!(
                    (1.0..=10.0).contains(&card.difficulty),
                    "{rating:?}: {}",
                    card.difficulty
                );
                assert!(card.stability > 0.0 && card.due > card.last_review);
            }
        }
    }

    #[test]
    fn intervals_never_exceed_the_cap() {
        let s = scheduler();
        let mut card = s.review(None, Rating::Easy, NOW).unwrap();
        for _ in 0..40 {
            card = s.review(Some(&card), Rating::Easy, card.due).unwrap();
        }
        let wait_days = (card.due - card.last_review) as f32 / DAY as f32;
        assert!(wait_days <= MAX_INTERVAL_DAYS + 1.0, "{wait_days}");
        let o = s.outcomes(Some(&card), card.due).unwrap();
        assert!(
            o.iter()
                .all(|x| x.interval_days <= MAX_INTERVAL_DAYS + 0.01)
        );
    }

    #[test]
    fn reviewing_early_or_late_both_work() {
        let s = scheduler();
        let card = s.review(None, Rating::Good, NOW).unwrap();
        // Same moment again (elapsed 0), and a review months overdue.
        let early = s.review(Some(&card), Rating::Good, NOW).unwrap();
        let late = s
            .review(Some(&card), Rating::Good, card.due + 120 * DAY)
            .unwrap();
        assert!(early.due > NOW);
        assert!(
            late.stability > early.stability,
            "{} {}",
            late.stability,
            early.stability
        );
        // A time before the last review counts as no time passed.
        assert!(s.retrievability(&card, NOW - DAY) > 0.99);
    }

    #[test]
    fn learner_parameters_are_checked_and_used() {
        assert!(Scheduler::new(&[1.0, 2.0], DEFAULT_RETENTION).is_err());
        assert!(Scheduler::new(&[], 0.995).is_err());
        assert!(Scheduler::new(&[], 0.7).is_ok() && Scheduler::new(&[], 0.99).is_ok());
    }

    #[test]
    fn ratings_use_lower_case_json_names() {
        assert_eq!(serde_json::to_string(&Rating::Again).unwrap(), r#""again""#);
        assert_eq!(
            serde_json::from_str::<Rating>(r#""easy""#).unwrap(),
            Rating::Easy
        );
        assert!(serde_json::from_str::<Rating>(r#""Easy""#).is_err());
    }

    #[test]
    fn card_memory_round_trips_as_camel_case_json() {
        let card = scheduler().review(None, Rating::Good, NOW).unwrap();
        let json = serde_json::to_string(&card).unwrap();
        assert!(json.contains("\"lastReview\"") && json.contains("\"stabilityFast\""));
        assert_eq!(serde_json::from_str::<CardMemory>(&json).unwrap(), card);
    }
}
