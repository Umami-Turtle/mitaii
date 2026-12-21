//! What the learner knows about one item (a lemma, expression or pattern).
//!
//! Each item has an append-only log of evidence: exposures, glances, lookups,
//! the learner's own marks, flashcards, and corrections (undo, card removed).
//! The record is derived from that log: [`replay`] rebuilds it from the
//! events alone, and [`apply_event`] is the same fold one event at a time. So
//! the rules ([`Rules`], and the code in [`step`]) can change and every record
//! can be rebuilt without losing history.
//!
//! Besides the visible state, a record carries one estimated probability that
//! the learner knows the item ([`estimate`]), and what caused its current
//! state ([`Change`]), which [`explain`] turns into plain words.

pub mod compact;
pub mod decay;
pub mod explain;
pub mod family;
pub mod ignore;
pub mod infer;
pub mod listening;
pub mod store;
pub mod sweep;

use serde::{Deserialize, Deserializer, Serialize};

pub use decay::{Decay, decay};
pub use explain::{Explanation, explain, explain_at};
pub use sweep::{SweepItem, SweepReason, sweep_answer, sweep_candidates};
pub use ignore::{AutoIgnore, classify_line, comprehension_of_lines};

/// Reads a time in milliseconds. JavaScript callers may pass a fractional
/// number (from a high-resolution clock); the fraction is dropped.
fn ms<'de, D: Deserializer<'de>>(deserializer: D) -> Result<i64, D::Error> {
    Ok(f64::deserialize(deserializer)? as i64)
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum KnowledgeState {
    New,
    Seen,
    LookedUp,
    Learning,
    Known,
    Ignored,
}

/// Whether the item has a flashcard, and how far along it is.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum CardStatus {
    #[default]
    None,
    Learning,
    Mature,
}

/// What moved an item into its current state.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum Cause {
    /// It was on screen (New → Seen).
    Exposure,
    /// The quick popup was read.
    Glance,
    /// The full entry was opened.
    Lookup,
    /// Taken as known by the vocabulary check ([`KnowledgeEvent::AssumeKnown`]).
    AssumedKnown,
    /// Seen often enough, with no lookup, to be taken as known (KNOW-10, see
    /// [`Rules::assume_known`]). Such words are offered in the weekly sweep
    /// (KNOW-11) until the learner confirms or rejects them.
    SeenOften,
    /// The learner set the state by hand.
    Mark,
    /// A flashcard was made for it.
    CardAdded,
    /// Its flashcard matured.
    CardMatured,
    /// Its mature flashcard was forgotten in a review.
    CardForgotten,
    /// Its flashcard was deleted after it had been studied.
    CardRemoved,
    /// The learner took back an automatic change.
    Undo,
}

impl Cause {
    /// True for changes the app made on its own from what the learner did,
    /// which the learner can take back with an [`KnowledgeEvent::Undo`].
    /// Marks are changed by marking again, cards by removing the card.
    pub fn undoable(self) -> bool {
        matches!(
            self,
            Cause::Exposure
                | Cause::Glance
                | Cause::Lookup
                | Cause::AssumedKnown
                | Cause::SeenOften
        )
    }
}

/// The last change of state: what caused it, when, and the state before it.
#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Change {
    pub cause: Cause,
    #[serde(deserialize_with = "ms")]
    pub at: i64,
    pub from: KnowledgeState,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct KnowledgeRecord {
    pub lang: String,
    pub key: String,
    pub state: KnowledgeState,
    /// True when the learner (or a mature flashcard) confirmed it, false when
    /// it is only assumed.
    pub confirmed: bool,
    pub exposures: u32,
    pub glances: u32,
    pub lookups: u32,
    /// Times a confirmed-known item was looked up again.
    pub lapses: u32,
    #[serde(deserialize_with = "ms")]
    pub first_seen: i64,
    #[serde(deserialize_with = "ms")]
    pub last_seen: i64,
    #[serde(deserialize_with = "ms")]
    pub updated: i64,
    // Fields below were added with the evidence model; records stored before
    // it read them as defaults until they are rebuilt from the log.
    /// Viewing sessions the item was seen in (a gap of [`Rules::session_gap_ms`]
    /// starts a new one).
    #[serde(default)]
    pub sessions: u32,
    /// Exposures since the item was last looked up (or marked new, or an
    /// automatic change was undone).
    #[serde(default)]
    pub streak: u32,
    /// Sessions those exposures fell in.
    #[serde(default)]
    pub streak_sessions: u32,
    #[serde(default)]
    pub card: CardStatus,
    /// Estimated probability, from 0 to 1, that the learner knows the item.
    #[serde(default)]
    pub p_known: f64,
    /// What moved the item into its current state; absent while it is new.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub change: Option<Change>,
    /// Automatic changes the learner took back.
    #[serde(default)]
    pub undone: u32,
    /// Times a line with the item in it was not caught by ear ("Didn't catch
    /// that", SUB-16). Counted only: it moves neither the state nor the
    /// estimate, as the miss does not say which word of the line was missed.
    #[serde(default, skip_serializing_if = "is_zero")]
    pub listen_misses: u32,
    // W54 (KNOW-19, KNOW-08): listening evidence and inference, counted apart
    // from the reading evidence above. Absent while zero, so records without
    // them are stored as before.
    /// Lines with the item heard before their text was shown (listen-first,
    /// SUB-08) or read aloud: listening exposures.
    #[serde(default, skip_serializing_if = "is_zero")]
    pub heard: u32,
    /// Reviews asked by ear (SRS-05/06) answered right.
    #[serde(default, skip_serializing_if = "is_zero")]
    pub ear_passes: u32,
    /// Reviews asked by ear answered "again".
    #[serde(default, skip_serializing_if = "is_zero")]
    pub ear_fails: u32,
    /// Times another word of a line it was plain in was looked up, and not
    /// this one (KNOW-08): a small sign it was understood.
    #[serde(default, skip_serializing_if = "is_zero")]
    pub inferred: u32,
    /// When the last of those was, to count at most one a day (KNOW-08).
    #[serde(default, skip_serializing_if = "is_zero_ms")]
    pub inferred_at: i64,
}

fn is_zero_ms(n: &i64) -> bool {
    *n == 0
}

fn is_zero(n: &u32) -> bool {
    *n == 0
}

fn one() -> u32 {
    1
}

fn is_one(n: &u32) -> bool {
    *n == 1
}

/// The times a folded run of exposures replays at (see
/// [`KnowledgeEvent::Exposures`]).
fn spread(at: i64, last: i64, count: u32, sessions: u32) -> impl Iterator<Item = i64> {
    let n = i64::from(count.max(1));
    let s = i64::from(sessions.clamp(1, count.max(1)));
    (0..n).map(move |i| {
        if s == 1 {
            if n == 1 { at } else { at + (last - at) * i / (n - 1) }
        } else if i < s {
            at + (last - at) * i / (s - 1)
        } else {
            last
        }
    })
}

/// A state the learner can set by hand.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum Mark {
    Known,
    Ignored,
    New,
}

#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize)]
#[serde(tag = "type", rename_all = "camelCase")]
pub enum KnowledgeEvent {
    /// The item was on screen while the learner was watching or reading.
    Exposure {
        #[serde(deserialize_with = "ms")]
        at: i64,
    },
    /// The quick popup stayed open long enough to be read.
    Glance {
        #[serde(deserialize_with = "ms")]
        at: i64,
    },
    /// The learner opened the full entry.
    Lookup {
        #[serde(deserialize_with = "ms")]
        at: i64,
    },
    /// The learner set the state by hand.
    Mark {
        #[serde(deserialize_with = "ms")]
        at: i64,
        state: Mark,
    },
    /// A flashcard for the item was created or reviewed; `mature` once it is
    /// well learnt.
    Card {
        #[serde(deserialize_with = "ms")]
        at: i64,
        mature: bool,
    },
    /// The learner took back the automatic change made at time `of` (see
    /// [`Change::at`]). A glance or lookup made by mistake stops counting as
    /// evidence; a word wrongly taken as seen or known goes back to the state
    /// before, and needs fresh evidence to be assumed known again.
    Undo {
        #[serde(deserialize_with = "ms")]
        at: i64,
        #[serde(deserialize_with = "ms")]
        of: i64,
    },
    /// The item's flashcard was deleted. A card that never matured is taken
    /// back entirely, as if it had not been made (undoing a mined card); one
    /// that matured leaves what its reviews showed.
    CardRemoved {
        #[serde(deserialize_with = "ms")]
        at: i64,
    },
    /// The learner's vocabulary check put the item below their level, so it is
    /// taken as known (unconfirmed) until any glance or lookup says otherwise
    /// (KNOW-24). Only items with no real evidence (new or seen, no card) move.
    AssumeKnown {
        #[serde(deserialize_with = "ms")]
        at: i64,
    },
    /// The learner did not catch a line the item was in, by ear, and asked to
    /// hear it again (SUB-16). Only counted in [`KnowledgeRecord::listen_misses`].
    ListenMiss {
        #[serde(deserialize_with = "ms")]
        at: i64,
    },
    /// Exposures folded together by [`compact`] (KNOW-26): `count` exposures
    /// over `sessions` viewing sessions, the first at `at` and the last at
    /// `last`, none of which changed the item's state. Replays through the same
    /// fold as `count` exposures: in one session spread evenly from `at` to
    /// `last`; over several, one at the start of each session (spread evenly,
    /// so each starts a new one) and the rest at `last`. That gives the same
    /// record.
    Exposures {
        #[serde(deserialize_with = "ms")]
        at: i64,
        #[serde(deserialize_with = "ms")]
        last: i64,
        count: u32,
        #[serde(default = "one", skip_serializing_if = "is_one")]
        sessions: u32,
    },
    /// The item was in a line heard before its text was shown (listen-first,
    /// SUB-08), or read aloud (KNOW-19): a listening exposure. Counted in
    /// [`KnowledgeRecord::heard`]; the reading evidence is left as it is.
    Heard {
        #[serde(deserialize_with = "ms")]
        at: i64,
    },
    /// A review asked by ear (SRS-05 audio-first, SRS-06 audio cloze) was
    /// answered: `passed` unless "again" (KNOW-19).
    EarReview {
        #[serde(deserialize_with = "ms")]
        at: i64,
        passed: bool,
    },
    /// Another word of a line the item was plain in was looked up, and not
    /// this one (KNOW-08, a bet): a small positive sign. Never moves the state.
    Inferred {
        #[serde(deserialize_with = "ms")]
        at: i64,
    },
    /// Takes back the evidence event at `of` (an inference, a listening
    /// exposure) and nothing else: unlike [`KnowledgeEvent::Undo`] it leaves
    /// the quiet streak alone, as no conclusion was drawn from that evidence.
    Withdraw {
        #[serde(deserialize_with = "ms")]
        at: i64,
        #[serde(deserialize_with = "ms")]
        of: i64,
    },
}

impl KnowledgeEvent {
    pub fn at(&self) -> i64 {
        match *self {
            Self::Exposure { at }
            | Self::Glance { at }
            | Self::Lookup { at }
            | Self::Mark { at, .. }
            | Self::Card { at, .. }
            | Self::Undo { at, .. }
            | Self::CardRemoved { at }
            | Self::AssumeKnown { at }
            | Self::ListenMiss { at }
            | Self::Exposures { at, .. }
            | Self::Heard { at }
            | Self::EarReview { at, .. }
            | Self::Inferred { at }
            | Self::Withdraw { at, .. } => at,
        }
    }

    /// Events that cancel earlier ones, so they can only be applied by
    /// replaying the item's whole log. A lookup can also take the place of a
    /// glance just before it (see [`Rules::visit_ms`]); [`needs_history`]
    /// says, for a given record, whether this one might.
    pub fn needs_history(&self) -> bool {
        matches!(
            self,
            Self::Undo { .. } | Self::CardRemoved { .. } | Self::Withdraw { .. }
        )
    }

    /// Evidence an undo cancels outright: a popup opened by mistake.
    fn cancellable(&self) -> bool {
        matches!(self, Self::Glance { .. } | Self::Lookup { .. })
    }

    /// Evidence a [`KnowledgeEvent::Withdraw`] takes back.
    fn withdrawable(&self) -> bool {
        matches!(self, Self::Inferred { .. } | Self::Heard { .. })
    }

    /// Passive evidence: it neither starts nor ends a visit (see [`Rules::visit_ms`]).
    fn passive(&self) -> bool {
        matches!(
            self,
            Self::Exposure { .. } | Self::Exposures { .. } | Self::Heard { .. } | Self::Inferred { .. }
        )
    }
}

/// The knowledge rules that are a choice rather than a fact. Records are
/// derived with one set of rules; rebuilding with another reinterprets the
/// same history.
#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct Rules {
    /// Take an item as known (unconfirmed) after enough exposures with no
    /// lookup (KNOW-10), with the cause [`Cause::SeenOften`]. Off by default;
    /// an app turns it on once it shows the learner when it happens (the
    /// extension does: the weekly sweep, KNOW-11, and the post-watch summary).
    pub assume_known: bool,
    pub assume_known_exposures: u32,
    pub assume_known_sessions: u32,
    /// A pause this long between exposures starts a new viewing session.
    pub session_gap_ms: i64,
    /// A glance (the quick popup) at an assumed-known item drops the
    /// assumption. Off by default, by the owner's decision (2026-12-14): with
    /// thousands of words seeded by the vocabulary check, hovering a known word
    /// to double-check it must not bring its underline back. The glance still
    /// counts in the record; a full lookup drops the assumption either way.
    pub glance_drops_assumed: bool,
    /// A glance followed by a lookup of the same item within this time, with
    /// no other look, mark, card or undo between them, is one look: the
    /// lookup takes the glance's place (the owner's decision, 2026-12-15).
    /// Hovering a word long enough for the quick popup and then clicking it is
    /// one visit, so it counts once, as a lookup, and one Undo takes it back.
    /// Exposures in between do not break the visit. 0 counts both.
    pub visit_ms: i64,
    /// Forgetting (KNOW-22, see [`decay`]): how many days an item taken as
    /// known with no exposure behind it (the vocabulary check) keeps 90% of
    /// its estimate. Each session it was seen in adds half as much again.
    pub stability_days: f64,
    /// An unconfirmed known item whose estimate has fallen below this share
    /// of what it was is "fading": drawn with a faint underline and offered in
    /// the sweep. 0 turns fading off; the estimate still decays.
    pub fade_below: f64,
}

impl Default for Rules {
    fn default() -> Self {
        Rules {
            assume_known: false,
            assume_known_exposures: 8,
            assume_known_sessions: 3,
            session_gap_ms: 30 * 60_000,
            glance_drops_assumed: false,
            visit_ms: 60_000,
            stability_days: 90.0,
            fade_below: 0.85,
        }
    }
}

/// How long a popup must stay open before it counts as a glance.
pub const GLANCE_MS: u32 = 400;

#[derive(Debug, Clone, PartialEq)]
pub enum KnowledgeError {
    /// An undo or card removal cancels earlier events: replay the item's log.
    NeedsHistory,
}

impl std::fmt::Display for KnowledgeError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str("this event cancels earlier ones: replay the item's history with it instead")
    }
}

impl std::error::Error for KnowledgeError {}

pub fn empty_record(lang: &str, key: &str, at: i64) -> KnowledgeRecord {
    let mut record = KnowledgeRecord {
        lang: lang.to_owned(),
        key: key.to_owned(),
        state: KnowledgeState::New,
        confirmed: false,
        exposures: 0,
        glances: 0,
        lookups: 0,
        lapses: 0,
        first_seen: at,
        last_seen: at,
        updated: at,
        sessions: 0,
        streak: 0,
        streak_sessions: 0,
        card: CardStatus::None,
        p_known: 0.0,
        change: None,
        undone: 0,
        listen_misses: 0,
        heard: 0,
        ear_passes: 0,
        ear_fails: 0,
        inferred: 0,
        inferred_at: 0,
    };
    record.p_known = estimate(&record);
    record
}

/// The record after one event. Undo and card removal cancel earlier events,
/// so they return [`KnowledgeError::NeedsHistory`]: use [`replay`] for them.
/// For every other event, `apply_event(replay(log), e) == replay(log + e)`.
pub fn apply_event(
    record: &KnowledgeRecord,
    event: KnowledgeEvent,
    rules: &Rules,
) -> Result<KnowledgeRecord, KnowledgeError> {
    if needs_history(record, event, rules) {
        return Err(KnowledgeError::NeedsHistory);
    }
    Ok(step(record, event, rules))
}

/// True when `event` cannot be applied to `record` alone and the item's log
/// must be replayed with it: an undo or card removal, or a lookup that may
/// take the place of a glance moments before it ([`Rules::visit_ms`]). The
/// test for the lookup is cautious: any glance on record and any event of
/// the item within the visit time.
pub fn needs_history(record: &KnowledgeRecord, event: KnowledgeEvent, rules: &Rules) -> bool {
    event.needs_history()
        || matches!(event, KnowledgeEvent::Lookup { .. })
            && rules.visit_ms > 0
            && record.glances > 0
            && event.at() - record.updated <= rules.visit_ms
}

/// Rebuilds an item's record from its whole log, or `None` for an empty log.
/// Events are taken in time order (ties keep their order in the log), and the
/// events an undo or card removal cancels are left out.
pub fn replay(
    lang: &str,
    key: &str,
    events: &[KnowledgeEvent],
    rules: &Rules,
) -> Option<KnowledgeRecord> {
    let mut events = events.to_vec();
    events.sort_by_key(KnowledgeEvent::at);
    let cancelled = cancelled(&events, rules);
    let first = events.first()?;
    let start = empty_record(lang, key, first.at());
    Some(
        events
            .iter()
            .zip(cancelled)
            .filter(|(_, cancelled)| !cancelled)
            .fold(start, |record, (event, _)| step(&record, *event, rules)),
    )
}

/// Which events (sorted by time) are cancelled by a later undo or card
/// removal, or taken over by the lookup that followed them in the same visit.
fn cancelled(events: &[KnowledgeEvent], rules: &Rules) -> Vec<bool> {
    let mut cancelled = vec![false; events.len()];
    // The current card's events, and whether it ever matured.
    let mut card: Vec<usize> = Vec::new();
    let mut matured = false;
    // The latest glance a lookup could still take the place of.
    let mut visit: Option<usize> = None;
    for (i, event) in events.iter().enumerate() {
        match *event {
            e if e.passive() => {}
            KnowledgeEvent::Glance { .. } => visit = Some(i),
            KnowledgeEvent::Lookup { at } => {
                if let Some(j) = visit.take()
                    && rules.visit_ms > 0
                    && at - events[j].at() <= rules.visit_ms
                {
                    cancelled[j] = true;
                }
            }
            _ => visit = None,
        }
        match *event {
            KnowledgeEvent::Undo { of, .. } => {
                let target = (0..i)
                    .rev()
                    .find(|&j| !cancelled[j] && events[j].cancellable() && events[j].at() == of);
                if let Some(j) = target {
                    cancelled[j] = true;
                }
            }
            KnowledgeEvent::Withdraw { of, .. } => {
                let target = (0..i)
                    .rev()
                    .find(|&j| !cancelled[j] && events[j].withdrawable() && events[j].at() == of);
                if let Some(j) = target {
                    cancelled[j] = true;
                }
            }
            KnowledgeEvent::Card { mature, .. } => {
                card.push(i);
                matured |= mature;
            }
            KnowledgeEvent::CardRemoved { .. } => {
                if !matured {
                    for &j in &card {
                        cancelled[j] = true;
                    }
                }
                card.clear();
                matured = false;
            }
            _ => {}
        }
    }
    cancelled
}

/// The knowledge rules: one event's effect on a record.
fn step(record: &KnowledgeRecord, event: KnowledgeEvent, rules: &Rules) -> KnowledgeRecord {
    use KnowledgeState::*;
    let mut r = record.clone();
    let at = event.at();
    let before = (r.state, r.confirmed);
    let mut cause = None;
    r.updated = at;
    match event {
        KnowledgeEvent::Exposure { at } => {
            if let Some(c) = expose(&mut r, at, rules) {
                cause = Some(c);
            }
        }
        KnowledgeEvent::Exposures {
            at,
            last,
            count,
            sessions,
        } => {
            // Folded exposures (KNOW-26): the same fold, one exposure at a time.
            // The change, if any, is dated by the exposure that made it.
            let mut changed: Option<(Cause, i64, (KnowledgeState, bool))> = None;
            for t in spread(at, last, count, sessions) {
                let was = (r.state, r.confirmed);
                if let Some(c) = expose(&mut r, t, rules)
                    && was != (r.state, r.confirmed)
                {
                    changed = Some((c, t, was));
                }
            }
            r.updated = last.max(at);
            if let Some((c, t, from)) = changed {
                r.change = Some(Change {
                    cause: c,
                    at: t,
                    from: from.0,
                });
            }
        }
        KnowledgeEvent::Heard { .. } => r.heard += 1,
        KnowledgeEvent::EarReview { passed, .. } => {
            if passed {
                r.ear_passes += 1;
            } else {
                r.ear_fails += 1;
            }
        }
        KnowledgeEvent::Inferred { at } => {
            r.inferred += 1;
            r.inferred_at = at;
        }
        KnowledgeEvent::Withdraw { .. } => {
            // The evidence it names is already gone from the replay.
        }
        KnowledgeEvent::Glance { at } | KnowledgeEvent::Lookup { at } => {
            let lookup = matches!(event, KnowledgeEvent::Lookup { .. });
            // A glance leaves an assumption standing unless the rules say otherwise.
            let keep = !lookup && !rules.glance_drops_assumed;
            if lookup {
                r.lookups += 1;
            } else {
                r.glances += 1;
            }
            r.last_seen = at;
            r.streak = 0;
            r.streak_sessions = 0;
            let this = if lookup { Cause::Lookup } else { Cause::Glance };
            match r.state {
                New | Seen => {
                    r.state = LookedUp;
                    cause = Some(this);
                }
                // An assumption that turns out wrong is simply dropped; a
                // confirmed word that needed a full lookup has lapsed. A
                // glance at a confirmed word is only a reminder.
                Known if !r.confirmed && keep => {}
                Known if !r.confirmed => {
                    r.state = LookedUp;
                    cause = Some(this);
                }
                Known if lookup => r.lapses += 1,
                _ => {}
            }
        }
        KnowledgeEvent::Mark { state, .. } => {
            r.state = match state {
                Mark::Known => Known,
                Mark::Ignored => Ignored,
                Mark::New => New,
            };
            r.confirmed = state != Mark::New;
            if state == Mark::New {
                r.streak = 0;
                r.streak_sessions = 0;
            }
            cause = Some(Cause::Mark);
        }
        KnowledgeEvent::Card { mature, .. } => {
            let previous = r.card;
            r.card = if mature {
                CardStatus::Mature
            } else {
                CardStatus::Learning
            };
            r.state = if mature { Known } else { Learning };
            r.confirmed = mature;
            cause = Some(match (previous, mature) {
                (_, true) => Cause::CardMatured,
                (CardStatus::Mature, false) => Cause::CardForgotten,
                _ => Cause::CardAdded,
            });
        }
        KnowledgeEvent::Undo { of, .. } => {
            // A cancelled glance or lookup is already gone from the replay.
            // Exposures did happen: what is taken back is the conclusion
            // drawn from them, and the count towards it starts again.
            r.undone += 1;
            r.streak = 0;
            r.streak_sessions = 0;
            if let Some(change) = r.change
                && change.at == of
                && matches!(
                    change.cause,
                    Cause::Exposure | Cause::AssumedKnown | Cause::SeenOften
                )
            {
                r.state = change.from;
                r.confirmed = false;
                cause = Some(Cause::Undo);
            }
        }
        KnowledgeEvent::AssumeKnown { .. } => {
            if matches!(r.state, New | Seen) && !r.confirmed && r.card == CardStatus::None {
                r.state = Known;
                cause = Some(Cause::AssumedKnown);
            }
        }
        KnowledgeEvent::ListenMiss { .. } => r.listen_misses += 1,
        KnowledgeEvent::CardRemoved { .. } => {
            // Only a card that matured gets here with its events intact: its
            // reviews still count, but a word no longer on a card is not
            // "learning" any more.
            r.card = CardStatus::None;
            if r.state == Learning {
                r.state = LookedUp;
                r.confirmed = false;
                cause = Some(Cause::CardRemoved);
            }
        }
    }
    // Marks always count as the latest word on the item; other events only
    // when they changed it.
    if let Some(cause) = cause
        && (cause == Cause::Mark || before != (r.state, r.confirmed))
    {
        r.change = Some(Change {
            cause,
            at,
            from: before.0,
        });
    }
    r.p_known = estimate(&r);
    r
}

/// One exposure's effect (KNOW-09/10), shared by single and folded exposures.
/// Returns the cause when the exposure moved the item's state.
fn expose(r: &mut KnowledgeRecord, at: i64, rules: &Rules) -> Option<Cause> {
    use KnowledgeState::*;
    let mut cause = None;
    let new_session = r.exposures == 0 || at - r.last_seen > rules.session_gap_ms;
    r.exposures += 1;
    r.sessions += u32::from(new_session);
    r.streak += 1;
    if new_session || r.streak == 1 {
        r.streak_sessions += 1;
    }
    r.last_seen = at;
    if r.state == New {
        r.state = Seen;
        cause = Some(Cause::Exposure);
    }
    if rules.assume_known
        && matches!(r.state, Seen | LookedUp)
        && !r.confirmed
        && r.card == CardStatus::None
        && r.streak >= rules.assume_known_exposures
        && r.streak_sessions >= rules.assume_known_sessions
    {
        r.state = Known;
        cause = Some(Cause::SeenOften);
    }
    cause
}

/// The estimated probability, from 0 to 1, that the learner knows the item.
///
/// A small logistic model with hand-set weights (**Assumed**, to be fitted to
/// real review outcomes later): a word starts unlikely to be known; each
/// exposure since the last lookup raises the odds, more so when spread over
/// several sessions; lookups and glances lower them. Confirmation (a mark or
/// a mature card) makes it likely, less so after lapses. A learning card adds
/// a little. Ignored items keep the estimate from their evidence.
pub fn estimate(r: &KnowledgeRecord) -> f64 {
    let logit = if r.state == KnowledgeState::Known && r.confirmed {
        3.0 - 0.8 * f64::from(r.lapses.min(4))
    } else {
        let mut logit = -2.0
            + 0.3 * f64::from(r.streak.min(12))
            + 0.4 * f64::from(r.streak_sessions.saturating_sub(1).min(4))
            - 0.9 * f64::from(r.lookups.min(3))
            - 0.4 * f64::from(r.glances.min(3));
        if r.card == CardStatus::Learning {
            logit += 1.0;
        }
        // The vocabulary check measured the word's band directly: as likely
        // as the extension's seeding has always written (0.9).
        if r.state == KnowledgeState::Known
            && r.change.is_some_and(|c| c.cause == Cause::AssumedKnown)
        {
            logit = logit.max(2.2);
        }
        // KNOW-08 (a bet): understood in context while another word of the
        // line was looked up. Small and capped (**Assumed** weights).
        logit + 0.25 * f64::from(r.inferred.min(4))
    };
    let p = 1.0 / (1.0 + (-logit).exp());
    // Two decimals are plenty, and keep stored records readable.
    (p * 100.0).round() / 100.0
}

/// Reads stored log entries (any JSON objects with a `type` and `at`; other
/// fields such as `lang` and `key` are ignored). Entries of a kind this
/// version does not know are skipped, and counted, so an older engine can
/// still rebuild from a newer log.
pub fn parse_events(values: &[serde_json::Value]) -> (Vec<KnowledgeEvent>, usize) {
    let mut skipped = 0;
    let events = values
        .iter()
        .filter_map(|v| {
            let event = KnowledgeEvent::deserialize(v).ok();
            skipped += usize::from(event.is_none());
            event
        })
        .collect();
    (events, skipped)
}

#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Comprehension {
    pub known: u32,
    pub total: u32,
    pub ratio: f64,
    /// Words left out of the count: ignored by the learner, or names,
    /// numbers, interjections and junk (see [`AutoIgnore`]).
    #[serde(default)]
    pub excluded: u32,
}

impl Comprehension {
    fn new(known: u32, total: u32, excluded: u32) -> Self {
        Comprehension {
            known,
            total,
            ratio: if total > 0 {
                f64::from(known) / f64::from(total)
            } else {
                0.0
            },
            excluded,
        }
    }
}

/// Share of word tokens the learner is taken to know; ignored items do not
/// count either way. `None` stands for a word with no record yet. See
/// [`comprehension_of_lines`] for analysed lines, which also leaves out
/// names, numbers and the like.
pub fn comprehension(states: &[Option<KnowledgeState>]) -> Comprehension {
    let mut known = 0;
    let mut total = 0;
    let mut excluded = 0;
    for state in states {
        if *state == Some(KnowledgeState::Ignored) {
            excluded += 1;
            continue;
        }
        total += 1;
        if *state == Some(KnowledgeState::Known) {
            known += 1;
        }
    }
    Comprehension::new(known, total, excluded)
}

#[cfg(test)]
mod tests {
    use super::KnowledgeEvent::{Card, CardRemoved, Exposure, Glance, Lookup, Undo};
    use super::*;

    const MIN: i64 = 60_000;
    const HOUR: i64 = 60 * MIN;

    fn rules() -> Rules {
        Rules::default()
    }

    fn assuming() -> Rules {
        Rules {
            assume_known: true,
            ..Rules::default()
        }
    }

    fn run(events: &[KnowledgeEvent]) -> KnowledgeRecord {
        run_with(events, &rules())
    }

    fn run_with(events: &[KnowledgeEvent], rules: &Rules) -> KnowledgeRecord {
        replay("de", "gehen|verb", events, rules).unwrap()
    }

    /// Applies events one at a time, the way the app records them, replaying
    /// the whole log only for the events that need it.
    fn incremental(events: &[KnowledgeEvent], rules: &Rules) -> KnowledgeRecord {
        let mut record: Option<KnowledgeRecord> = None;
        for (i, event) in events.iter().enumerate() {
            let current = record.unwrap_or_else(|| empty_record("de", "gehen|verb", event.at()));
            record = Some(match apply_event(&current, *event, rules) {
                Ok(next) => next,
                Err(KnowledgeError::NeedsHistory) => {
                    replay("de", "gehen|verb", &events[..=i], rules).unwrap()
                }
            });
        }
        record.unwrap()
    }

    fn mark(at: i64, state: Mark) -> KnowledgeEvent {
        KnowledgeEvent::Mark { at, state }
    }

    /// Exposures `per` minutes apart in `sessions` sessions a day apart.
    fn watching(sessions: i64, per: i64) -> Vec<KnowledgeEvent> {
        (0..sessions)
            .flat_map(|s| {
                (0..per).map(move |i| Exposure {
                    at: s * 24 * HOUR + i * MIN,
                })
            })
            .collect()
    }

    #[test]
    fn moves_new_to_seen_to_looked_up() {
        assert_eq!(run(&[Exposure { at: 1 }]).state, KnowledgeState::Seen);
        assert_eq!(
            run(&[Exposure { at: 1 }, Glance { at: 2 }]).state,
            KnowledgeState::LookedUp
        );
        let r = run(&[Lookup { at: 1 }]);
        assert_eq!((r.state, r.lookups), (KnowledgeState::LookedUp, 1));
    }

    #[test]
    fn a_glance_keeps_an_assumption_and_a_lookup_drops_it() {
        use KnowledgeState::{Known, LookedUp};
        let check = KnowledgeEvent::AssumeKnown { at: 0 };
        let events = [
            check,
            Exposure { at: HOUR },
            Glance { at: HOUR + MIN },
            Glance { at: 30 * HOUR },
        ];
        // By default glances are counted but the word stays known (assumed).
        let kept = run_with(&events, &rules());
        assert_eq!((kept.state, kept.confirmed, kept.glances), (Known, false, 2));
        assert_eq!(kept.change.unwrap().cause, Cause::AssumedKnown);
        // A lookup drops it at once.
        let r = run_with(&[&events[..], &[Lookup { at: 31 * HOUR }]].concat(), &rules());
        assert_eq!((r.state, r.change.unwrap().cause), (LookedUp, Cause::Lookup));
        // With the old rule a glance drops it.
        let dropping = Rules {
            glance_drops_assumed: true,
            ..rules()
        };
        assert_eq!(run_with(&events, &dropping).state, LookedUp);
        assert_eq!(incremental(&events, &rules()), run_with(&events, &rules()));
    }

    #[test]
    fn drops_an_assumed_known_word_on_any_lookup() {
        let assumed = KnowledgeRecord {
            state: KnowledgeState::Known,
            confirmed: false,
            ..empty_record("de", "x", 0)
        };
        let after = apply_event(&assumed, Lookup { at: 1 }, &rules()).unwrap();
        assert_eq!(after.state, KnowledgeState::LookedUp);
        assert_eq!(
            after.change,
            Some(Change {
                cause: Cause::Lookup,
                at: 1,
                from: KnowledgeState::Known
            })
        );
    }

    #[test]
    fn records_a_lapse_not_a_demotion_when_a_confirmed_word_is_looked_up() {
        // The glance and the lookup in separate visits (see visit_ms).
        let r = run(&[mark(1, Mark::Known), Glance { at: 2 }, Lookup { at: HOUR }]);
        assert_eq!(
            (r.state, r.confirmed, r.lapses, r.glances, r.lookups),
            (KnowledgeState::Known, true, 1, 1, 1)
        );
        assert_eq!(r.updated, HOUR);
        assert_eq!(r.change.unwrap().cause, Cause::Mark);
    }

    #[test]
    fn follows_flashcards_and_manual_marks() {
        let learning = run(&[Card {
            at: 1,
            mature: false,
        }]);
        assert_eq!(
            (learning.state, learning.card),
            (KnowledgeState::Learning, CardStatus::Learning)
        );
        let mature = run(&[Card {
            at: 1,
            mature: true,
        }]);
        assert_eq!(
            (mature.state, mature.confirmed),
            (KnowledgeState::Known, true)
        );
        assert_eq!(
            run(&[mark(1, Mark::Ignored)]).state,
            KnowledgeState::Ignored
        );
        let reset = run(&[mark(1, Mark::Known), mark(2, Mark::New)]);
        assert_eq!((reset.state, reset.confirmed), (KnowledgeState::New, false));
    }

    #[test]
    fn names_the_cause_of_each_card_change() {
        let causes = |events: &[KnowledgeEvent]| run(events).change.unwrap().cause;
        assert_eq!(
            causes(&[Card {
                at: 1,
                mature: false
            }]),
            Cause::CardAdded
        );
        assert_eq!(
            causes(&[
                Card {
                    at: 1,
                    mature: false
                },
                Card {
                    at: 2,
                    mature: true
                }
            ]),
            Cause::CardMatured
        );
        assert_eq!(
            causes(&[
                Card {
                    at: 1,
                    mature: false
                },
                Card {
                    at: 2,
                    mature: true
                },
                Card {
                    at: 3,
                    mature: false
                }
            ]),
            Cause::CardForgotten
        );
    }

    #[test]
    fn replaying_the_log_matches_recording_it_event_by_event() {
        let mut log = watching(4, 3);
        log.extend([
            Glance { at: 5 * 24 * HOUR },
            Card {
                at: 5 * 24 * HOUR + 1,
                mature: false,
            },
            Card {
                at: 9 * 24 * HOUR,
                mature: true,
            },
            Lookup { at: 20 * 24 * HOUR },
            mark(21 * 24 * HOUR, Mark::Ignored),
            Exposure { at: 22 * 24 * HOUR },
            Undo {
                at: 22 * 24 * HOUR + 5,
                of: 22 * 24 * HOUR,
            },
            CardRemoved { at: 23 * 24 * HOUR },
        ]);
        for rules in [rules(), assuming()] {
            assert_eq!(incremental(&log, &rules), run_with(&log, &rules));
        }
    }

    #[test]
    fn replay_orders_events_by_time_and_returns_none_for_no_events() {
        let a = run(&[Exposure { at: 1 }, Lookup { at: 2 }]);
        let b = run(&[Lookup { at: 2 }, Exposure { at: 1 }]);
        assert_eq!(a, b);
        assert_eq!(replay("de", "x", &[], &rules()), None);
    }

    #[test]
    fn taking_back_a_mined_card_restores_the_word_as_it_was() {
        let before = [Exposure { at: 1 }, Glance { at: 2 }];
        let mut log = before.to_vec();
        log.extend([
            Card {
                at: 3,
                mature: false,
            },
            Card {
                at: 4,
                mature: false,
            },
            CardRemoved { at: 5 },
        ]);
        let r = run(&log);
        let expected = run(&before);
        assert_eq!(
            (r.state, r.confirmed, r.card, r.change, r.p_known),
            (
                expected.state,
                expected.confirmed,
                CardStatus::None,
                expected.change,
                expected.p_known
            )
        );
        assert_eq!(r.updated, 5);
        // A word with no other history goes back to new.
        let only = run(&[
            Card {
                at: 1,
                mature: false,
            },
            CardRemoved { at: 2 },
        ]);
        assert_eq!((only.state, only.change), (KnowledgeState::New, None));
        // Mining again after taking it back works as the first time did.
        let again = run(&[
            Card {
                at: 1,
                mature: false,
            },
            CardRemoved { at: 2 },
            Card {
                at: 3,
                mature: false,
            },
        ]);
        assert_eq!(again.state, KnowledgeState::Learning);
    }

    #[test]
    fn removing_a_card_that_matured_keeps_what_its_reviews_showed() {
        let known = run(&[
            Card {
                at: 1,
                mature: false,
            },
            Card {
                at: 2,
                mature: true,
            },
            CardRemoved { at: 3 },
        ]);
        assert_eq!(
            (known.state, known.confirmed, known.card),
            (KnowledgeState::Known, true, CardStatus::None)
        );
        let forgotten = run(&[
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
        assert_eq!(forgotten.state, KnowledgeState::LookedUp);
        assert_eq!(forgotten.change.unwrap().cause, Cause::CardRemoved);
    }

    #[test]
    fn an_undo_cancels_the_change_it_names() {
        let glanced = [Exposure { at: 1 }, Glance { at: 2 }];
        assert_eq!(run(&glanced).change.unwrap().at, 2);
        let mut log = glanced.to_vec();
        log.push(Undo { at: 3, of: 2 });
        let r = run(&log);
        assert_eq!((r.state, r.glances, r.undone), (KnowledgeState::Seen, 0, 1));
        assert_eq!(r.change.unwrap().cause, Cause::Exposure);
        // An undo naming nothing that can be undone changes nothing but the count.
        let stray = run(&[Exposure { at: 1 }, Undo { at: 2, of: 99 }]);
        assert_eq!((stray.state, stray.exposures), (KnowledgeState::Seen, 1));
        // Marks and cards are not undone this way.
        let marked = run(&[mark(1, Mark::Known), Undo { at: 2, of: 1 }]);
        assert_eq!(marked.state, KnowledgeState::Known);
    }

    #[test]
    fn undoing_a_lookup_keeps_an_assumed_known_word_known() {
        let mut log = watching(3, 3);
        log.push(Lookup { at: 3 * 24 * HOUR });
        let demoted = run_with(&log, &assuming());
        assert_eq!(demoted.state, KnowledgeState::LookedUp);
        log.push(Undo {
            at: 3 * 24 * HOUR + 1,
            of: 3 * 24 * HOUR,
        });
        let restored = run_with(&log, &assuming());
        assert_eq!(
            (restored.state, restored.confirmed),
            (KnowledgeState::Known, false)
        );
        assert_eq!(restored.lookups, 0);
    }

    #[test]
    fn assumes_a_word_known_after_enough_quiet_exposures_across_sessions() {
        // Eight exposures in one session are not enough...
        assert_eq!(
            run_with(&watching(1, 8), &assuming()).state,
            KnowledgeState::Seen
        );
        // ...over three sessions they are, and the cause says so.
        let r = run_with(&watching(3, 3), &assuming());
        assert_eq!((r.state, r.confirmed), (KnowledgeState::Known, false));
        assert_eq!((r.sessions, r.streak, r.streak_sessions), (3, 9, 3));
        let change = r.change.unwrap();
        assert_eq!(change.cause, Cause::SeenOften);
        assert_eq!(change.from, KnowledgeState::Seen);
        // With the rule off (the default) the word stays seen.
        assert_eq!(run(&watching(3, 3)).state, KnowledgeState::Seen);
    }

    #[test]
    fn the_vocabulary_check_assumes_words_known_until_evidence_says_otherwise() {
        let check = KnowledgeEvent::AssumeKnown { at: 10 };
        // A seen word becomes known (unconfirmed), and the cause is undoable.
        let r = run(&[Exposure { at: 1 }, check]);
        assert_eq!((r.state, r.confirmed), (KnowledgeState::Known, false));
        let change = r.change.unwrap();
        assert_eq!(
            (change.cause, change.from),
            (Cause::AssumedKnown, KnowledgeState::Seen)
        );
        // A lookup drops the assumption.
        assert_eq!(
            run(&[check, Lookup { at: 20 }]).state,
            KnowledgeState::LookedUp
        );
        // Undo takes it back to where it was.
        let undone = run(&[Exposure { at: 1 }, check, Undo { at: 30, of: 10 }]);
        assert_eq!(undone.state, KnowledgeState::Seen);
        // Words with real evidence are left alone.
        assert_eq!(
            run(&[Lookup { at: 1 }, check]).state,
            KnowledgeState::LookedUp
        );
        assert_eq!(
            run(&[
                Card {
                    at: 1,
                    mature: false
                },
                check
            ])
            .state,
            KnowledgeState::Learning
        );
        // The JSON the extension logs (with its extra `source`) parses.
        let parsed: KnowledgeEvent = serde_json::from_str(
            r#"{"type":"assumeKnown","at":10,"source":"onboarding:vocab-check"}"#,
        )
        .unwrap();
        assert_eq!(parsed, check);
    }

    #[test]
    fn a_lookup_restarts_the_count_towards_assumed_known() {
        let mut log = watching(2, 4);
        log.push(Lookup { at: 2 * 24 * HOUR });
        log.extend(watching(2, 4).iter().map(|e| Exposure {
            at: e.at() + 3 * 24 * HOUR,
        }));
        let r = run_with(&log, &assuming());
        assert_eq!(
            (r.state, r.streak, r.streak_sessions),
            (KnowledgeState::LookedUp, 8, 2)
        );
    }

    #[test]
    fn undoing_an_assumption_needs_fresh_evidence_before_it_is_made_again() {
        let mut log = watching(3, 3);
        let promoted_at = log.last().unwrap().at();
        // Promotion happened on the 8th exposure: undo that one.
        let eighth = log[7].at();
        assert_eq!(
            run_with(&log[..8], &assuming()).change.unwrap(),
            Change {
                cause: Cause::SeenOften,
                at: eighth,
                from: KnowledgeState::Seen
            }
        );
        log.push(Undo {
            at: promoted_at + 1,
            of: eighth,
        });
        let r = run_with(&log, &assuming());
        assert_eq!((r.state, r.streak), (KnowledgeState::Seen, 0));
        // The next exposure does not promote it straight back.
        log.push(Exposure {
            at: promoted_at + 2,
        });
        assert_eq!(run_with(&log, &assuming()).state, KnowledgeState::Seen);
    }

    #[test]
    fn the_estimate_rises_with_quiet_exposure_and_falls_with_lookups() {
        let p = |events: &[KnowledgeEvent]| run(events).p_known;
        let once = p(&[Exposure { at: 1 }]);
        let often = p(&watching(3, 4));
        let looked_up = p(&[Exposure { at: 1 }, Lookup { at: 2 }]);
        assert!(
            looked_up < once && once < often,
            "{looked_up} {once} {often}"
        );
        assert!(p(&[mark(1, Mark::Known)]) > 0.9);
        let lapsed = p(&[mark(1, Mark::Known), Lookup { at: 2 }, Lookup { at: 3 }]);
        assert!(lapsed < 0.9 && lapsed > 0.5, "{lapsed}");
        assert!(
            p(&[Card {
                at: 1,
                mature: false
            }]) > p(&[Exposure { at: 1 }]) - 0.01
        );
        for events in [watching(10, 10), vec![Lookup { at: 1 }; 20]] {
            let v = p(&events);
            assert!((0.0..=1.0).contains(&v));
        }
    }

    #[test]
    fn counts_sessions_by_gaps_between_exposures() {
        let r = run(&[
            Exposure { at: 0 },
            Exposure { at: 10 * MIN },
            Exposure { at: 2 * HOUR },
            Exposure { at: 2 * HOUR + MIN },
        ]);
        assert_eq!((r.exposures, r.sessions), (4, 2));
    }

    #[test]
    fn a_glance_then_a_click_in_one_visit_counts_once_as_a_lookup() {
        use KnowledgeState::{LookedUp, Seen};
        let sec = 1_000;
        let visit = [
            Exposure { at: 0 },
            Glance { at: 10 * sec },
            Lookup { at: 12 * sec },
        ];
        let r = run(&visit);
        assert_eq!((r.state, r.glances, r.lookups), (LookedUp, 0, 1));
        let change = r.change.unwrap();
        assert_eq!((change.cause, change.at, change.from), (Cause::Lookup, 12 * sec, Seen));
        assert_eq!(explain(Some(&r), None).text, "Seen once, looked up once.");
        // One Undo takes the whole visit back.
        let undone = run(&[&visit[..], &[Undo { at: 20 * sec, of: 12 * sec }]].concat());
        assert_eq!((undone.state, undone.glances, undone.lookups), (Seen, 0, 0));
        // Exposures in between do not break the visit.
        let r = run(&[Glance { at: 0 }, Exposure { at: 3 * sec }, Lookup { at: 5 * sec }]);
        assert_eq!((r.glances, r.lookups, r.exposures), (0, 1, 1));
        // Only the latest glance is taken over; an earlier one was its own visit.
        let r = run(&[Glance { at: 0 }, Glance { at: 20 * sec }, Lookup { at: 21 * sec }]);
        assert_eq!((r.glances, r.lookups), (1, 1));
    }

    #[test]
    fn a_glance_and_a_lookup_in_different_visits_both_count() {
        let sec = 1_000;
        // Too far apart.
        let r = run(&[Glance { at: 0 }, Lookup { at: 2 * MIN }]);
        assert_eq!((r.glances, r.lookups), (1, 1));
        // A mark, card or undo in between ends the visit.
        let r = run(&[Glance { at: 0 }, mark(sec, Mark::New), Lookup { at: 2 * sec }]);
        assert_eq!((r.glances, r.lookups), (1, 1));
        let r = run(&[
            Lookup { at: 0 },
            Glance { at: 10 * sec },
            Undo { at: 11 * sec, of: 0 },
            Lookup { at: 12 * sec },
        ]);
        assert_eq!((r.glances, r.lookups), (1, 1));
        // A lookup before the glance is not merged with it.
        let r = run(&[Lookup { at: 0 }, Glance { at: sec }]);
        assert_eq!((r.glances, r.lookups), (1, 1));
        // With the rule off, both count, as before.
        let both = Rules {
            visit_ms: 0,
            ..Rules::default()
        };
        let r = run_with(&[Glance { at: 0 }, Lookup { at: sec }], &both);
        assert_eq!((r.glances, r.lookups), (1, 1));
        assert_eq!(apply_event(&r, Lookup { at: 2 * sec }, &both).map(|r| r.lookups), Ok(2));
    }

    #[test]
    fn a_click_after_a_glance_on_an_assumed_word_drops_the_assumption_once() {
        use KnowledgeState::{Known, LookedUp};
        let r = run(&[
            KnowledgeEvent::AssumeKnown { at: 0 },
            Glance { at: HOUR },
            Lookup { at: HOUR + 2_000 },
        ]);
        assert_eq!((r.state, r.glances, r.lookups), (LookedUp, 0, 1));
        let change = r.change.unwrap();
        assert_eq!((change.cause, change.from), (Cause::Lookup, Known));
    }

    #[test]
    fn a_lookup_that_may_take_a_glances_place_needs_the_log() {
        let sec = 1_000;
        let glanced = run(&[Exposure { at: 0 }, Glance { at: 10 * sec }]);
        assert_eq!(
            apply_event(&glanced, Lookup { at: 12 * sec }, &rules()),
            Err(KnowledgeError::NeedsHistory)
        );
        // A glance applies directly, and so does a lookup long after any event.
        assert!(apply_event(&glanced, Glance { at: 12 * sec }, &rules()).is_ok());
        assert!(apply_event(&glanced, Lookup { at: 10 * sec + 2 * MIN }, &rules()).is_ok());
        // Never glanced: nothing to take the place of.
        let seen = run(&[Exposure { at: 0 }]);
        assert!(apply_event(&seen, Lookup { at: sec }, &rules()).is_ok());
        // Recording one event at a time, as the app does, matches the replay.
        let mut log = watching(2, 3);
        log.extend([
            Glance { at: 3 * 24 * HOUR },
            Exposure { at: 3 * 24 * HOUR + 2 * sec },
            Lookup { at: 3 * 24 * HOUR + 4 * sec },
            Glance { at: 4 * 24 * HOUR },
            Lookup { at: 4 * 24 * HOUR + 2 * MIN },
            Glance { at: 5 * 24 * HOUR },
            Lookup { at: 5 * 24 * HOUR + sec },
            Undo {
                at: 5 * 24 * HOUR + 2 * sec,
                of: 5 * 24 * HOUR + sec,
            },
        ]);
        for rules in [rules(), assuming()] {
            assert_eq!(incremental(&log, &rules), run_with(&log, &rules));
        }
        let r = run(&log);
        assert_eq!((r.glances, r.lookups), (1, 2));
    }

    #[test]
    fn rejects_events_that_need_the_log() {
        let r = empty_record("de", "x", 0);
        assert_eq!(
            apply_event(&r, Undo { at: 1, of: 0 }, &rules()),
            Err(KnowledgeError::NeedsHistory)
        );
        assert_eq!(
            apply_event(&r, CardRemoved { at: 1 }, &rules()),
            Err(KnowledgeError::NeedsHistory)
        );
    }

    #[test]
    fn leaves_ignored_items_out_of_comprehension() {
        use KnowledgeState::*;
        let c = comprehension(&[Some(Known), Some(Known), Some(Seen), Some(Ignored), None]);
        assert_eq!(
            c,
            Comprehension {
                known: 2,
                total: 4,
                ratio: 0.5,
                excluded: 1
            }
        );
    }

    #[test]
    fn reads_stored_log_entries_and_skips_unknown_kinds() {
        let values: Vec<serde_json::Value> = serde_json::from_str(
            r#"[{"lang":"de","key":"x","type":"exposure","at":1},
                {"lang":"de","key":"x","type":"cardRemoved","at":2},
                {"lang":"de","key":"x","type":"somethingNew","at":3},
                {"type":"undo","at":4,"of":1.5}]"#,
        )
        .unwrap();
        let (events, skipped) = parse_events(&values);
        assert_eq!(
            events,
            vec![
                Exposure { at: 1 },
                CardRemoved { at: 2 },
                Undo { at: 4, of: 1 }
            ]
        );
        assert_eq!(skipped, 1);
    }

    #[test]
    fn uses_the_json_names_the_app_stores() {
        let event: KnowledgeEvent =
            serde_json::from_str(r#"{"type":"mark","at":5,"state":"ignored"}"#).unwrap();
        assert_eq!(event, mark(5, Mark::Ignored));
        let fractional: KnowledgeEvent =
            serde_json::from_str(r#"{"type":"glance","at":1765500000123.75}"#).unwrap();
        assert_eq!(
            fractional,
            Glance {
                at: 1_765_500_000_123
            }
        );
        let record = apply_event(&empty_record("de", "x", 0), Lookup { at: 9 }, &rules()).unwrap();
        assert_eq!(
            serde_json::to_string(&record).unwrap(),
            r#"{"lang":"de","key":"x","state":"lookedUp","confirmed":false,"exposures":0,"glances":0,"lookups":1,"lapses":0,"firstSeen":0,"lastSeen":9,"updated":9,"sessions":0,"streak":0,"streakSessions":0,"card":"none","pKnown":0.05,"change":{"cause":"lookup","at":9,"from":"new"},"undone":0}"#
        );
    }

    #[test]
    fn counts_a_listening_miss_without_moving_the_word() {
        // SUB-16: a line not caught by ear says nothing about which of its
        // words was missed, so the miss is counted and nothing else changes.
        let before = run(&watching(1, 3));
        let mut events = watching(1, 3);
        events.push(KnowledgeEvent::ListenMiss { at: 5 * MIN });
        let after = run(&events);
        assert_eq!(after.listen_misses, 1);
        assert_eq!(
            (after.state, after.streak, after.p_known, after.change),
            (before.state, before.streak, before.p_known, before.change)
        );
        assert_eq!(incremental(&events, &rules()), after);
        let parsed: KnowledgeEvent =
            serde_json::from_str(r#"{"type":"listenMiss","at":7}"#).unwrap();
        assert_eq!(parsed, KnowledgeEvent::ListenMiss { at: 7 });
        // Records without a miss are stored as before.
        assert!(!serde_json::to_string(&before).unwrap().contains("listenMisses"));
        assert!(serde_json::to_string(&after).unwrap().contains(r#""listenMisses":1"#));
    }

    #[test]
    fn reads_records_stored_before_the_evidence_model() {
        let old: KnowledgeRecord = serde_json::from_str(
            r#"{"lang":"de","key":"x","state":"seen","confirmed":false,"exposures":3,"glances":0,"lookups":0,"lapses":0,"firstSeen":0,"lastSeen":9,"updated":9}"#,
        )
        .unwrap();
        assert_eq!(
            (old.card, old.change, old.sessions),
            (CardStatus::None, None, 0)
        );
        let next = apply_event(&old, Exposure { at: 10 }, &rules()).unwrap();
        assert_eq!((next.exposures, next.state), (4, KnowledgeState::Seen));
    }
}
