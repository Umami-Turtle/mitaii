//! Why an item is in its state, in plain words (KNOW-14).
//!
//! All the English the knowledge model shows is here, so it can be translated
//! in one place; callers that translate can key on [`Explanation::cause`] and
//! the record's counts instead.

use super::ignore::AutoIgnore;
use super::{Cause, KnowledgeRecord, KnowledgeState, Rules, decay};
use serde::Serialize;

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Explanation {
    pub state: KnowledgeState,
    pub confirmed: bool,
    /// What moved the item into this state; absent while it is new.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub cause: Option<Cause>,
    /// When that happened, in milliseconds since the epoch.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub at: Option<i64>,
    /// One or two short sentences for the learner.
    pub text: String,
    /// Set when the change was automatic and can be taken back: the time to
    /// put in an `undo` event's `of`.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub undo_of: Option<i64>,
    /// Estimated probability, from 0 to 1, that the learner knows it.
    pub p_known: f64,
    /// Set when the word is left out of comprehension figures as a name,
    /// number, interjection or junk.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub auto_ignore: Option<AutoIgnore>,
    /// With [`explain_at`]: the estimate at that moment, after forgetting (KNOW-22).
    #[serde(skip_serializing_if = "Option::is_none")]
    pub p_now: Option<f64>,
    /// With [`explain_at`]: taken as known, but not met for so long that it
    /// may be fading; the text says so.
    #[serde(skip_serializing_if = "std::ops::Not::not")]
    pub fading: bool,
    /// With [`explain_at`] and `fading`: whole days since it was last met.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub idle_days: Option<u32>,
}

/// The start of the reason for a word taken as known from being met often (KNOW-10) once a
/// quick look has restarted its quiet streak; the history follows.
pub const SEEN_OFTEN_TEXT: &str = "Taken as known from watching.";

/// The vocabulary check's reason (KNOW-24); the extension's `VOCAB_CHECK_TEXT` is the same.
pub const VOCAB_CHECK_TEXT: &str =
    "Taken as known from your vocabulary check. Look it up and it stops counting as known.";

fn times(n: u32) -> String {
    match n {
        1 => "once".to_owned(),
        2 => "twice".to_owned(),
        n => format!("{n} times"),
    }
}

fn sessions(n: u32) -> String {
    if n == 1 {
        "one session".to_owned()
    } else {
        format!("{n} sessions")
    }
}

/// "Seen 3 times, never looked up." and the like.
fn history(r: &KnowledgeRecord) -> String {
    let looked = r.lookups + r.glances;
    match (r.exposures, looked) {
        (0, 0) => String::new(),
        (0, l) => format!("Looked up {}.", times(l)),
        (e, 0) => format!("Seen {}, never looked up.", times(e)),
        (e, l) => format!("Seen {}, looked up {}.", times(e), times(l)),
    }
}

fn join(a: &str, b: &str) -> String {
    match (a.is_empty(), b.is_empty()) {
        (true, _) => b.to_owned(),
        (_, true) => a.to_owned(),
        _ => format!("{a} {b}"),
    }
}

fn mark_text(state: KnowledgeState) -> &'static str {
    match state {
        KnowledgeState::Known => "You marked it known.",
        KnowledgeState::Ignored => "You chose to ignore it.",
        _ => "You marked it as new.",
    }
}

fn lapses_text(r: &KnowledgeRecord) -> String {
    if r.lapses == 0 {
        String::new()
    } else {
        format!("You have looked it up again {} since.", times(r.lapses))
    }
}

pub fn ignore_text(kind: AutoIgnore) -> &'static str {
    match kind {
        AutoIgnore::Name => {
            "It looks like a name, so it is not counted in how much you understand."
        }
        AutoIgnore::Number => "It is a number, so it is not counted in how much you understand.",
        AutoIgnore::Interjection => {
            "It is an exclamation or a sound, so it is not counted in how much you understand."
        }
        AutoIgnore::Junk => {
            "It does not look like a word, so it is not counted in how much you understand."
        }
    }
}

/// Explains an item's state. `record` is `None` for an item with no record;
/// `auto_ignore` is the word's class from [`super::classify_line`], if any.
pub fn explain(record: Option<&KnowledgeRecord>, auto_ignore: Option<AutoIgnore>) -> Explanation {
    let Some(r) = record else {
        let mut text = "You have not met this word yet.".to_owned();
        if let Some(kind) = auto_ignore {
            text = join(&text, ignore_text(kind));
        }
        return Explanation {
            state: KnowledgeState::New,
            confirmed: false,
            cause: None,
            at: None,
            text,
            undo_of: None,
            p_known: super::estimate(&super::empty_record("", "", 0)),
            auto_ignore,
            p_now: None,
            fading: false,
            idle_days: None,
        };
    };
    let change = r.change;
    let cause = change.map(|c| c.cause);
    let from_known = change.is_some_and(|c| c.from == KnowledgeState::Known);
    let text = match cause {
        None => {
            let h = history(r);
            if h.is_empty() {
                "You have not met this word yet.".to_owned()
            } else {
                h
            }
        }
        Some(Cause::Exposure) => history(r),
        Some(Cause::Glance) if from_known => join(
            "It was taken as known, but you checked it in the quick popup.",
            &history(r),
        ),
        Some(Cause::Lookup) if from_known => {
            join("It was taken as known, but you looked it up.", &history(r))
        }
        Some(Cause::Glance | Cause::Lookup) => history(r),
        Some(Cause::AssumedKnown) => VOCAB_CHECK_TEXT.to_owned(),
        // A quick look since (a glance keeps the assumption) restarts the count of quiet
        // exposures, so the reason then rests on the whole history.
        Some(Cause::SeenOften) if r.streak < Rules::default().assume_known_exposures => {
            join(SEEN_OFTEN_TEXT, &history(r))
        }
        Some(Cause::SeenOften) => {
            let quiet = format!(
                "Seen {} in {}",
                times(r.streak),
                sessions(r.streak_sessions)
            );
            if r.lookups + r.glances == 0 {
                format!("{quiet}, never looked up.")
            } else {
                format!("{quiet} since you last looked it up.")
            }
        }
        Some(Cause::Mark) => join(mark_text(r.state), &lapses_text(r)),
        Some(Cause::CardAdded) => "You made a flashcard for it.".to_owned(),
        Some(Cause::CardMatured) => join("You know its flashcard well.", &lapses_text(r)),
        Some(Cause::CardForgotten) => "You forgot its flashcard in a review.".to_owned(),
        Some(Cause::CardRemoved) => "Its flashcard was removed before you knew it well.".to_owned(),
        Some(Cause::Undo) => match change.map(|c| c.from) {
            Some(KnowledgeState::Known) => "You said you do not know it yet.".to_owned(),
            _ => "You took back the last automatic change.".to_owned(),
        },
    };
    // The learner's own mark wins over the automatic class.
    let auto_ignore = auto_ignore.filter(|_| cause != Some(Cause::Mark));
    let text = match auto_ignore {
        Some(kind) => join(&text, ignore_text(kind)),
        None => text,
    };
    let undoable = cause.is_some_and(Cause::undoable) && r.state != KnowledgeState::Ignored;
    Explanation {
        state: r.state,
        confirmed: r.confirmed,
        cause,
        at: change.map(|c| c.at),
        text,
        undo_of: change.filter(|_| undoable).map(|c| c.at),
        p_known: r.p_known,
        auto_ignore,
        p_now: None,
        fading: false,
        idle_days: None,
    }
}

/// Months, rounded down, for the fading sentence (a month is 30 days).
pub fn idle_months(idle_days: u32) -> u32 {
    (idle_days / 30).max(1)
}

/// "You have not met it for about 7 months, so it may be fading."
pub fn fading_text(idle_days: u32) -> String {
    match idle_months(idle_days) {
        1 => "You have not met it for about a month, so it may be fading.".to_owned(),
        n => format!("You have not met it for about {n} months, so it may be fading."),
    }
}

/// [`explain`] at a moment (milliseconds since the epoch): also gives the
/// estimate after forgetting, and says when a word taken as known may be
/// fading (KNOW-22). The learner's own marks are never said to fade.
pub fn explain_at(
    record: Option<&KnowledgeRecord>,
    auto_ignore: Option<AutoIgnore>,
    now: i64,
    rules: &Rules,
) -> Explanation {
    let mut out = explain(record, auto_ignore);
    let Some(r) = record else {
        out.p_now = Some(out.p_known);
        return out;
    };
    let d = decay(r, now, rules);
    out.p_now = Some(d.p_now);
    if d.fading {
        out.fading = true;
        out.idle_days = Some(d.idle_days);
        out.text = join(&out.text, &fading_text(d.idle_days));
    }
    out
}

#[cfg(test)]
mod tests {
    use super::super::KnowledgeEvent::{self, Card, CardRemoved, Exposure, Glance, Lookup, Undo};
    use super::super::{Mark, Rules, replay};
    use super::*;

    const DAY: i64 = 86_400_000;

    fn record(events: &[KnowledgeEvent], rules: &Rules) -> KnowledgeRecord {
        replay("de", "x", events, rules).unwrap()
    }

    fn says(events: &[KnowledgeEvent]) -> Explanation {
        explain(Some(&record(events, &Rules::default())), None)
    }

    #[test]
    fn explains_each_automatic_change_with_the_evidence() {
        let seen = says(&[Exposure { at: 1 }, Exposure { at: 2 }, Exposure { at: 3 }]);
        assert_eq!(seen.text, "Seen 3 times, never looked up.");
        assert_eq!((seen.cause, seen.undo_of), (Some(Cause::Exposure), Some(1)));

        let looked = says(&[Exposure { at: 1 }, Lookup { at: 2 }]);
        assert_eq!(looked.text, "Seen once, looked up once.");
        assert_eq!(looked.undo_of, Some(2));

        let rules = Rules {
            assume_known: true,
            ..Rules::default()
        };
        let quiet: Vec<_> = (0..9)
            .map(|i| Exposure {
                at: (i / 3) * DAY + i,
            })
            .collect();
        let assumed = explain(Some(&record(&quiet, &rules)), None);
        assert_eq!(assumed.state, KnowledgeState::Known);
        assert_eq!(assumed.text, "Seen 9 times in 3 sessions, never looked up.");
        assert!(assumed.undo_of.is_some());

        // A glance leaves it known by default; with the rule that lets a glance drop it, it says so.
        let mut demoted = quiet.clone();
        demoted.push(Glance { at: 4 * DAY });
        assert_eq!(record(&demoted, &rules).state, KnowledgeState::Known);
        let dropping = Rules {
            glance_drops_assumed: true,
            ..rules
        };
        let demoted = explain(Some(&record(&demoted, &dropping)), None);
        assert_eq!(
            demoted.text,
            "It was taken as known, but you checked it in the quick popup. Seen 9 times, looked up once."
        );
    }

    #[test]
    fn explains_marks_and_cards_without_offering_undo() {
        let marked = says(&[
            KnowledgeEvent::Mark {
                at: 1,
                state: Mark::Known,
            },
            Lookup { at: 2 },
        ]);
        assert_eq!(
            marked.text,
            "You marked it known. You have looked it up again once since."
        );
        assert_eq!(marked.undo_of, None);
        let card = says(&[Card {
            at: 1,
            mature: false,
        }]);
        assert_eq!(
            (card.text.as_str(), card.undo_of),
            ("You made a flashcard for it.", None)
        );
        let removed = says(&[
            Card {
                at: 1,
                mature: false,
            },
            Card {
                at: 2,
                mature: true,
            },
            Card {
                at: 3,
                mature: false,
            },
            CardRemoved { at: 4 },
        ]);
        assert_eq!(
            removed.text,
            "Its flashcard was removed before you knew it well."
        );
    }

    #[test]
    fn the_undo_it_offers_takes_the_change_back() {
        let log = [Exposure { at: 1 }, Glance { at: 2 }];
        let before = says(&log);
        let mut undone = log.to_vec();
        undone.push(Undo {
            at: 3,
            of: before.undo_of.unwrap(),
        });
        let after = says(&undone);
        assert_eq!(after.state, KnowledgeState::Seen);
        assert_eq!(after.text, "Seen once, never looked up.");
    }

    #[test]
    fn says_where_an_assumption_came_from_and_when_it_may_be_fading() {
        let seeded = record(&[KnowledgeEvent::AssumeKnown { at: 0 }], &Rules::default());
        let now = explain_at(Some(&seeded), None, DAY, &Rules::default());
        assert_eq!(now.text, VOCAB_CHECK_TEXT);
        assert_eq!((now.fading, now.idle_days, now.p_now), (false, None, Some(0.9)));
        let later = explain_at(Some(&seeded), None, 200 * DAY, &Rules::default());
        assert!(later.fading);
        assert_eq!(later.idle_days, Some(200));
        assert_eq!(
            later.text,
            format!("{VOCAB_CHECK_TEXT} You have not met it for about 6 months, so it may be fading.")
        );
        assert!(later.p_now.unwrap() < seeded.p_known);
        // Explanation JSON leaves the new fields out unless they say something.
        let json = serde_json::to_string(&explain(Some(&seeded), None)).unwrap();
        assert!(!json.contains("fading") && !json.contains("pNow"), "{json}");
        // A word the learner marked known keeps its reason, however long ago.
        let marked = record(
            &[KnowledgeEvent::Mark {
                at: 0,
                state: Mark::Known,
            }],
            &Rules::default(),
        );
        let old = explain_at(Some(&marked), None, 3000 * DAY, &Rules::default());
        assert_eq!((old.text.as_str(), old.fading), ("You marked it known.", false));
        assert_eq!(fading_text(31), "You have not met it for about a month, so it may be fading.");
    }

    #[test]
    fn keeps_a_reason_for_a_word_seen_often_after_a_quick_look() {
        let rules = Rules {
            assume_known: true,
            ..Rules::default()
        };
        let mut events: Vec<KnowledgeEvent> = (0..8)
            .map(|i| KnowledgeEvent::Exposure { at: i * DAY })
            .collect();
        let promoted = record(&events, &rules);
        assert_eq!(promoted.change.map(|c| c.cause), Some(Cause::SeenOften));
        assert_eq!(
            explain(Some(&promoted), None).text,
            format!("Seen 8 times in {}, never looked up.", sessions(promoted.streak_sessions))
        );
        events.push(KnowledgeEvent::Glance { at: 8 * DAY });
        let glanced = record(&events, &rules);
        assert_eq!(glanced.state, KnowledgeState::Known);
        assert_eq!(
            explain(Some(&glanced), None).text,
            "Taken as known from watching. Seen 8 times, looked up once."
        );
    }

    #[test]
    fn mentions_names_and_numbers_unless_the_learner_marked_the_word() {
        let new = explain(None, Some(AutoIgnore::Name));
        assert_eq!(
            new.text,
            "You have not met this word yet. It looks like a name, so it is not counted in how much you understand."
        );
        let marked = record(
            &[KnowledgeEvent::Mark {
                at: 1,
                state: Mark::Known,
            }],
            &Rules::default(),
        );
        assert_eq!(
            explain(Some(&marked), Some(AutoIgnore::Number)).auto_ignore,
            None
        );
    }
}
