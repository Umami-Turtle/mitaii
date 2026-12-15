//! The weekly known-word sweep (KNOW-11): the words the app took as known on
//! its own, for the learner to confirm or reject one key at a time.
//!
//! Two kinds of word are offered: those seen often with no lookup
//! ([`super::Cause::SeenOften`], KNOW-10), so that taking a word as known is
//! never silent, and words taken as known that are fading because the learner
//! has not met them for months ([`super::decay`], KNOW-22). Words the learner
//! confirmed (a mark or a mature card) are never offered.
//!
//! An answer is an ordinary event, so it replays like any other: "I know it"
//! is a `mark` known (confirmed), "not yet" an `undo` of the change that took
//! the word as known (it goes back to where it was and needs fresh evidence
//! before it is taken as known again).

use super::{Cause, KnowledgeEvent, KnowledgeRecord, KnowledgeState, Mark, Rules, decay};
use serde::{Deserialize, Serialize};

/// Why a word is in the sweep.
#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum SweepReason {
    /// Seen often enough with no lookup to be taken as known.
    SeenOften,
    /// Taken as known, but not met for so long that it may be forgotten.
    Fading,
}

/// A word offered in the sweep, with what the learner needs to answer.
#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SweepItem {
    pub lang: String,
    pub key: String,
    pub reason: SweepReason,
    /// Exposures since the word was last looked up, and the sessions they fell in.
    pub streak: u32,
    pub streak_sessions: u32,
    pub exposures: u32,
    pub sessions: u32,
    /// When it was taken as known (the change an answer of "not yet" undoes).
    pub since: i64,
    /// Days since it was last met.
    pub idle_days: u32,
    /// The estimate now, with forgetting.
    pub p_now: f64,
}

/// Why `record` belongs in the sweep at `now`, if it does.
pub fn sweep_reason(record: &KnowledgeRecord, now: i64, rules: &Rules) -> Option<SweepReason> {
    if record.state != KnowledgeState::Known || record.confirmed {
        return None;
    }
    let change = record.change?;
    if !matches!(change.cause, Cause::SeenOften | Cause::AssumedKnown) {
        return None;
    }
    if decay(record, now, rules).fading {
        Some(SweepReason::Fading)
    } else if change.cause == Cause::SeenOften {
        Some(SweepReason::SeenOften)
    } else {
        None
    }
}

/// The words to offer, at most `limit`: those seen often first (most recently
/// taken as known first), then fading ones (the longest unseen first). Keys
/// break ties, so the order is stable.
pub fn sweep_candidates(
    records: &[KnowledgeRecord],
    now: i64,
    rules: &Rules,
    limit: usize,
) -> Vec<SweepItem> {
    let mut items: Vec<SweepItem> = records
        .iter()
        .filter_map(|r| {
            let reason = sweep_reason(r, now, rules)?;
            let d = decay(r, now, rules);
            Some(SweepItem {
                lang: r.lang.clone(),
                key: r.key.clone(),
                reason,
                streak: r.streak,
                streak_sessions: r.streak_sessions,
                exposures: r.exposures,
                sessions: r.sessions,
                since: r.change.map_or(r.updated, |c| c.at),
                idle_days: d.idle_days,
                p_now: d.p_now,
            })
        })
        .collect();
    items.sort_by(|a, b| {
        a.reason
            .cmp(&b.reason)
            .then_with(|| match a.reason {
                SweepReason::SeenOften => b.since.cmp(&a.since),
                SweepReason::Fading => b.idle_days.cmp(&a.idle_days),
            })
            .then_with(|| a.key.cmp(&b.key))
    });
    items.truncate(limit);
    items
}

/// The event that records the learner's answer about `record`: confirmed
/// known, or not known yet (the automatic change undone). `None` when the
/// record is no longer an assumption (it changed since the sweep was drawn).
pub fn sweep_answer(record: &KnowledgeRecord, known: bool, at: i64) -> Option<KnowledgeEvent> {
    if record.state != KnowledgeState::Known || record.confirmed {
        return None;
    }
    let change = record.change?;
    if !change.cause.undoable() {
        return None;
    }
    Some(if known {
        KnowledgeEvent::Mark {
            at,
            state: Mark::Known,
        }
    } else {
        KnowledgeEvent::Undo { at, of: change.at }
    })
}

#[cfg(test)]
mod tests {
    use super::super::KnowledgeEvent::{AssumeKnown, Exposure, Lookup};
    use super::super::{explain, replay};
    use super::*;

    const DAY: i64 = 86_400_000;
    const MIN: i64 = 60_000;

    fn rules() -> Rules {
        Rules {
            assume_known: true,
            ..Rules::default()
        }
    }

    fn seen_often(start: i64) -> Vec<KnowledgeEvent> {
        (0..9)
            .map(|i| Exposure {
                at: start + (i / 3) * DAY + (i % 3) * MIN,
            })
            .collect()
    }

    fn record(key: &str, events: &[KnowledgeEvent]) -> KnowledgeRecord {
        replay("de", key, events, &rules()).unwrap()
    }

    #[test]
    fn offers_words_seen_often_and_fading_words_but_not_confirmed_ones() {
        let now = 400 * DAY;
        let recent = record("recent", &seen_often(300 * DAY));
        let older = record("older", &seen_often(200 * DAY));
        let seeded_long_ago = record("seeded", &[AssumeKnown { at: 0 }]);
        let seeded_lately = record("fresh-seed", &[AssumeKnown { at: 390 * DAY }]);
        let mut marked_log = seen_often(0);
        marked_log.push(KnowledgeEvent::Mark {
            at: 3 * DAY,
            state: Mark::Known,
        });
        let marked = record("marked", &marked_log);
        let mut looked_log = seen_often(0);
        looked_log.push(Lookup { at: 5 * DAY });
        let looked = record("looked", &looked_log);
        let all = [seeded_long_ago, marked, older, looked, recent, seeded_lately];
        let items = sweep_candidates(&all, now, &rules(), 10);
        let keys: Vec<_> = items.iter().map(|i| (i.key.as_str(), i.reason)).collect();
        assert_eq!(
            keys,
            [
                ("recent", SweepReason::SeenOften),
                ("older", SweepReason::SeenOften),
                ("seeded", SweepReason::Fading),
            ]
        );
        assert_eq!((items[0].streak, items[0].streak_sessions), (9, 3));
        assert_eq!(sweep_candidates(&all, now, &rules(), 1).len(), 1);
    }

    #[test]
    fn an_answer_is_an_event_that_replays() {
        let log = seen_often(0);
        let r = record("x", &log);
        let at = 10 * DAY;
        // "I know it": confirmed, out of the sweep for good.
        let yes = sweep_answer(&r, true, at).unwrap();
        let confirmed = record("x", &[&log[..], &[yes]].concat());
        assert_eq!(
            (confirmed.state, confirmed.confirmed),
            (KnowledgeState::Known, true)
        );
        assert_eq!(sweep_reason(&confirmed, at, &rules()), None);
        assert_eq!(sweep_answer(&confirmed, true, at), None);
        // "Not yet": back to where it was, and the count starts again.
        let no = sweep_answer(&r, false, at).unwrap();
        let rejected = record("x", &[&log[..], &[no]].concat());
        assert_eq!(
            (rejected.state, rejected.streak),
            (KnowledgeState::Seen, 0)
        );
        assert_eq!(
            explain(Some(&rejected), None).text,
            "You said you do not know it yet."
        );
        assert_eq!(sweep_reason(&rejected, at, &rules()), None);
    }

    #[test]
    fn a_fading_word_from_the_vocabulary_check_can_be_rejected() {
        let r = record("x", &[Exposure { at: 0 }, AssumeKnown { at: 1 }]);
        let no = sweep_answer(&r, false, 200 * DAY).unwrap();
        let after = record("x", &[Exposure { at: 0 }, AssumeKnown { at: 1 }, no]);
        assert_eq!(after.state, KnowledgeState::Seen);
    }
}
