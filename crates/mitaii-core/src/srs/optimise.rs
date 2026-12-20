//! SRS-02: fitting FSRS's parameters to the learner's own reviews.
//!
//! FSRS describes how memory fades with a set of parameters fitted on many
//! people's reviews. Fitted on one learner's own review log they predict that
//! learner's answers better, so intervals match how fast *they* forget. The
//! fitting is the `fsrs` crate's own optimiser (`compute_parameters`, FSRS-7);
//! this module turns mitaii's review log into its input and measures how well
//! the parameters before and after predict the same log.
//!
//! The crate trains only from 64 reviews that have a review of the same card
//! before them; with fewer it hands the defaults back. Anki, which runs the
//! same optimiser, needed 1,000 reviews before 24.06.3 and has no minimum
//! since, but its manual lists "less than a few hundred" reviews as a reason
//! FSRS may fit poorly; mitaii offers it from [`MIN_REVIEWS`] reviews (see
//! `docs/architecture.md`).

use super::{Rating, SrsError};
use fsrs::{ComputeParametersInput, FSRS, FSRSItem, FSRSReview};
use serde::{Deserialize, Serialize};

const DAY_MS: f64 = 86_400_000.0;

/// Reviews with an earlier review of the same card (the ones the model can
/// learn from) needed before mitaii offers the learner their own parameters.
/// The crate needs 64 to train at all; Anki's manual warns below "a few
/// hundred". 400 keeps the fit steady without a long wait.
pub const MIN_REVIEWS: usize = 400;

/// One card's answers, oldest first, from its very first answer.
#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct History {
    pub reviews: Vec<LoggedAnswer>,
}

#[derive(Debug, Clone, Copy, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LoggedAnswer {
    /// When the card was answered, in milliseconds since the Unix epoch.
    pub at: i64,
    pub rating: Rating,
}

/// How well a set of parameters predicts the learner's answers: the lower the
/// better for both.
#[derive(Debug, Clone, Copy, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Evaluation {
    /// Average surprise at each answer (binary cross-entropy).
    pub log_loss: f32,
    /// Gap between predicted and actual recall, over groups of similar reviews.
    pub rmse: f32,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Fitted {
    /// The learner's parameters; the ones passed in when nothing better was found.
    pub parameters: Vec<f32>,
    /// Reviews the fit learnt from (answers with an earlier answer of the same card).
    pub reviews: usize,
    /// Cards those reviews belong to.
    pub cards: usize,
    /// True when there were at least [`MIN_REVIEWS`] reviews.
    pub enough: bool,
    /// The parameters passed in (the defaults when none), measured on the log.
    pub before: Option<Evaluation>,
    /// The fitted parameters, measured on the same log.
    pub after: Option<Evaluation>,
    /// True when the fitted parameters predict the log better than the ones
    /// passed in; otherwise `parameters` are the ones passed in.
    pub better: bool,
}

const fn grade(rating: Rating) -> u32 {
    match rating {
        Rating::Again => 1,
        Rating::Hard => 2,
        Rating::Good => 3,
        Rating::Easy => 4,
    }
}

/// The optimiser's items: one per answer that has an earlier answer of the
/// same card, holding the card's answers up to it, ordered by when it was
/// given (the optimiser weighs recent ones more). Also the card of each item.
pub fn items(histories: &[History]) -> (Vec<FSRSItem>, Vec<i64>) {
    let mut out: Vec<(i64, i64, FSRSItem)> = Vec::new();
    for (card, history) in histories.iter().enumerate() {
        let mut answers = history.reviews.clone();
        answers.sort_by_key(|a| a.at);
        let mut reviews: Vec<FSRSReview> = Vec::with_capacity(answers.len());
        let mut last = None;
        for answer in &answers {
            let delta_t = last.map_or(0.0, |at: i64| ((answer.at - at).max(0) as f64 / DAY_MS) as f32);
            reviews.push(FSRSReview {
                rating: grade(answer.rating),
                delta_t,
            });
            last = Some(answer.at);
            if reviews.len() > 1 {
                out.push((
                    answer.at,
                    card as i64,
                    FSRSItem {
                        reviews: reviews.clone(),
                    },
                ));
            }
        }
    }
    out.sort_by_key(|(at, card, _)| (*at, *card));
    let cards = out.iter().map(|(_, card, _)| *card).collect();
    (out.into_iter().map(|(_, _, item)| item).collect(), cards)
}

fn evaluate(parameters: &[f32], items: &[FSRSItem], cards: &[i64]) -> Option<Evaluation> {
    let model = FSRS::new(parameters).ok()?;
    let e = model
        .evaluate_with_card_ids(items.to_vec(), cards.to_vec(), |_| true)
        .ok()?;
    Some(Evaluation {
        log_loss: e.log_loss,
        rmse: e.rmse_bins,
    })
}

/// Fits parameters to `histories`. `current` are the parameters in use (empty
/// for the defaults); they are kept when the fit does not predict the log
/// better, or when there are fewer than [`MIN_REVIEWS`] reviews.
pub fn optimise(histories: &[History], current: &[f32]) -> Result<Fitted, SrsError> {
    let current: Vec<f32> = if current.is_empty() {
        fsrs::DEFAULT_PARAMETERS.to_vec()
    } else {
        FSRS::new(current).map_err(|e| SrsError(e.to_string()))?;
        current.to_vec()
    };
    let (items, cards) = items(histories);
    let card_count = {
        let mut ids = cards.clone();
        ids.sort_unstable();
        ids.dedup();
        ids.len()
    };
    let mut fitted = Fitted {
        parameters: current.clone(),
        reviews: items.len(),
        cards: card_count,
        enough: items.len() >= MIN_REVIEWS,
        before: None,
        after: None,
        better: false,
    };
    if items.is_empty() {
        return Ok(fitted);
    }
    fitted.before = evaluate(&current, &items, &cards);
    if !fitted.enough {
        return Ok(fitted);
    }
    let parameters = fsrs::compute_parameters(ComputeParametersInput {
        train_set: items.clone(),
        card_ids: Some(cards.clone()),
        ..Default::default()
    })
    .map_err(|e| SrsError(format!("the optimiser failed: {e}")))?;
    fitted.after = evaluate(&parameters, &items, &cards);
    fitted.better = match (fitted.before, fitted.after) {
        (Some(before), Some(after)) => after.log_loss < before.log_loss,
        (None, Some(_)) => true,
        _ => false,
    };
    if fitted.better {
        fitted.parameters = parameters;
    }
    Ok(fitted)
}

#[cfg(test)]
mod tests {
    use super::super::{DEFAULT_RETENTION, Scheduler};
    use super::*;

    const START: i64 = 1_800_000_000_000;
    const DAY: i64 = 86_400_000;

    /// A learner who forgets much faster than the defaults expect: each card
    /// is reviewed on the default schedule and remembered with the chance a
    /// much faster-fading memory gives.
    fn forgetful_log(cards: usize, seed: u64) -> Vec<History> {
        let s = Scheduler::new(&[], DEFAULT_RETENTION).unwrap();
        let mut random = seed | 1;
        let mut next = || {
            random ^= random << 13;
            random ^= random >> 7;
            random ^= random << 17;
            (random >> 11) as f64 / (1u64 << 53) as f64
        };
        (0..cards)
            .map(|c| {
                let mut at = START + c as i64 * 3_600_000;
                let mut memory = s.review(None, Rating::Good, at).unwrap();
                let mut reviews = vec![LoggedAnswer {
                    at,
                    rating: Rating::Good,
                }];
                for _ in 0..6 {
                    at = memory.due;
                    let days = (at - memory.last_review) as f64 / DAY as f64;
                    // Real memory: half life a quarter of what the schedule assumes.
                    let recall = 0.9f64.powf(days / (memory.stability as f64 / 4.0));
                    let rating = if next() < recall {
                        Rating::Good
                    } else {
                        Rating::Again
                    };
                    reviews.push(LoggedAnswer { at, rating });
                    memory = s.review(Some(&memory), rating, at).unwrap();
                }
                History { reviews }
            })
            .collect()
    }

    #[test]
    fn items_hold_each_answer_after_the_first_with_its_history_in_time_order() {
        let histories = vec![
            History {
                reviews: vec![
                    LoggedAnswer { at: START + 2 * DAY, rating: Rating::Good },
                    LoggedAnswer { at: START, rating: Rating::Again },
                    LoggedAnswer { at: START + DAY / 2, rating: Rating::Good },
                ],
            },
            History {
                reviews: vec![LoggedAnswer { at: START + DAY, rating: Rating::Easy }],
            },
        ];
        let (items, cards) = items(&histories);
        assert_eq!(items.len(), 2, "the single answer teaches nothing");
        assert_eq!(cards, vec![0, 0]);
        assert_eq!(items[0].reviews.len(), 2);
        assert_eq!(items[0].reviews[0], FSRSReview { rating: 1, delta_t: 0.0 });
        assert!((items[0].reviews[1].delta_t - 0.5).abs() < 1e-6);
        assert_eq!(items[1].reviews.len(), 3);
        assert!((items[1].reviews[2].delta_t - 1.5).abs() < 1e-6);
        assert_eq!(items[1].reviews[2].rating, 3);
    }

    #[test]
    fn too_few_reviews_keep_the_parameters_in_use_and_say_so() {
        let fitted = optimise(&forgetful_log(10, 3), &[]).unwrap();
        assert!(!fitted.enough);
        assert_eq!(fitted.reviews, 60);
        assert_eq!(fitted.cards, 10);
        assert_eq!(fitted.parameters, fsrs::DEFAULT_PARAMETERS.to_vec());
        assert!(fitted.before.is_some() && fitted.after.is_none());
        let empty = optimise(&[], &[]).unwrap();
        assert_eq!(empty.reviews, 0);
        assert!(empty.before.is_none());
    }

    #[test]
    fn a_forgetful_learner_gets_parameters_that_predict_them_better_and_plan_sooner_reviews() {
        let log = forgetful_log(150, 11);
        let fitted = optimise(&log, &[]).unwrap();
        assert!(fitted.enough, "{} reviews", fitted.reviews);
        assert!(fitted.better);
        let (before, after) = (fitted.before.unwrap(), fitted.after.unwrap());
        assert!(after.log_loss < before.log_loss, "{before:?} → {after:?}");
        assert_eq!(fitted.parameters.len(), fsrs::DEFAULT_PARAMETERS.len());
        assert_ne!(fitted.parameters, fsrs::DEFAULT_PARAMETERS.to_vec());
        // Forgetting faster than the defaults assume means shorter intervals.
        let own = Scheduler::new(&fitted.parameters, DEFAULT_RETENTION).unwrap();
        let default = Scheduler::new(&[], DEFAULT_RETENTION).unwrap();
        let card = default.review(None, Rating::Good, START).unwrap();
        let next = |s: &Scheduler| s.outcomes(Some(&card), card.due).unwrap()[2].interval_days;
        assert!(next(&own) < next(&default), "{} vs {}", next(&own), next(&default));
    }

    #[test]
    fn the_same_log_gives_the_same_parameters() {
        let log = forgetful_log(80, 5);
        assert_eq!(optimise(&log, &[]).unwrap(), optimise(&log, &[]).unwrap());
    }

    #[test]
    fn parameters_in_use_are_checked() {
        assert!(optimise(&forgetful_log(2, 1), &[1.0, 2.0]).is_err());
    }

    #[test]
    fn histories_read_from_camel_case_json() {
        let h: Vec<History> =
            serde_json::from_str(r#"[{"reviews":[{"at":1,"rating":"good"},{"at":2,"rating":"again"}]}]"#)
                .unwrap();
        assert_eq!(h[0].reviews[1].rating, Rating::Again);
        let json = serde_json::to_string(&Evaluation { log_loss: 0.5, rmse: 0.1 }).unwrap();
        assert_eq!(json, r#"{"logLoss":0.5,"rmse":0.1}"#);
    }
}
