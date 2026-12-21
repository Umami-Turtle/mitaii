//! Sentence-level inference (KNOW-08, a bet).
//!
//! When the learner looks up one word of a line, the other words of that line
//! they read without help are a small sign that those were understood. The
//! words that get such evidence ([`KnowledgeEvent::Inferred`]) are the line's
//! plain words: taken as known but not confirmed (a confirmed word's estimate
//! has nothing to gain), never a new word, an ignored word or the word looked
//! up, at most [`MAX_PER_LOOKUP`] of them and each at most once in
//! [`ONCE_PER_MS`]. The evidence never moves a state; it raises the estimate a
//! little ([`super::estimate`], capped) and can be withdrawn
//! ([`KnowledgeEvent::Withdraw`]) one by one or all at once.

use super::{KnowledgeRecord, KnowledgeState};

/// Most words given evidence for one lookup (**Assumed**).
pub const MAX_PER_LOOKUP: usize = 8;
/// A word gets at most one inference in this time (**Assumed**: 20 hours, so
/// about one a day).
pub const ONCE_PER_MS: i64 = 20 * 60 * 60_000;

/// The keys, of `line` (the item keys of a line's words, in order), that get
/// an inference when `looked_up` is looked up at `at`. `record` gives the
/// learner's record of a key.
pub fn inference_targets(
    looked_up: &str,
    line: &[String],
    record: &dyn Fn(&str) -> Option<KnowledgeRecord>,
    at: i64,
) -> Vec<String> {
    let mut out: Vec<String> = Vec::new();
    for key in line {
        if out.len() >= MAX_PER_LOOKUP {
            break;
        }
        if key == looked_up || out.contains(key) {
            continue;
        }
        let Some(r) = record(key) else { continue };
        let plain = r.state == KnowledgeState::Known && !r.confirmed;
        let recent = r.inferred_at > 0 && at - r.inferred_at < ONCE_PER_MS;
        if plain && !recent {
            out.push(key.clone());
        }
    }
    out
}

#[cfg(test)]
mod tests {
    use super::super::{KnowledgeEvent, Mark, Rules, apply_event, replay};
    use super::*;
    use KnowledgeEvent::{AssumeKnown, Exposure, Inferred, Withdraw};

    fn record(key: &str, events: &[KnowledgeEvent]) -> KnowledgeRecord {
        replay("de", key, events, &Rules::default()).unwrap()
    }

    #[test]
    fn gives_evidence_to_the_lines_plain_words_only() {
        let assumed = record("ich", &[AssumeKnown { at: 0 }]);
        let confirmed = record("gehe", &[KnowledgeEvent::Mark { at: 0, state: Mark::Known }]);
        let seen = record("heute", &[Exposure { at: 0 }]);
        let line: Vec<String> = ["ich", "gehe", "heute", "Kino", "ins", "ich"].iter().map(|s| s.to_string()).collect();
        let targets = inference_targets("Kino", &line, &|k| match k {
            "ich" | "ins" => Some(assumed.clone()),
            "gehe" => Some(confirmed.clone()),
            "heute" => Some(seen.clone()),
            _ => None,
        }, 10);
        assert_eq!(targets, ["ich", "ins"]);
        // Not the word looked up.
        assert!(inference_targets("ich", &line[..1], &|_| Some(assumed.clone()), 10).is_empty());
    }

    #[test]
    fn at_most_once_a_day_and_raises_the_estimate_without_moving_the_state() {
        let before = record("ich", &[AssumeKnown { at: 0 }]);
        let after = apply_event(&before, Inferred { at: 1_000 }, &Rules::default()).unwrap();
        assert_eq!((after.state, after.inferred, after.inferred_at), (before.state, 1, 1_000));
        assert!(after.p_known > before.p_known);
        let line = vec!["ich".to_string()];
        assert!(inference_targets("x", &line, &|_| Some(after.clone()), 2_000).is_empty());
        assert_eq!(inference_targets("x", &line, &|_| Some(after.clone()), 1_000 + ONCE_PER_MS), ["ich"]);
        // Withdrawn, it is as if it never happened (the streak too).
        let withdrawn = record("ich", &[AssumeKnown { at: 0 }, Inferred { at: 1_000 }, Withdraw { at: 2_000, of: 1_000 }]);
        assert_eq!((withdrawn.inferred, withdrawn.p_known, withdrawn.streak), (0, before.p_known, before.streak));
        // The estimate's gain is capped.
        let many: Vec<KnowledgeEvent> = std::iter::once(AssumeKnown { at: 0 })
            .chain((1..20).map(|d| Inferred { at: d * ONCE_PER_MS }))
            .collect();
        assert!(record("ich", &many).p_known <= 0.97);
    }
}
