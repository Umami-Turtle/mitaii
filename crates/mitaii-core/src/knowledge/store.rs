//! The learner's knowledge data behind one set of operations (PLAT-08).
//!
//! The extension keeps learner data in IndexedDB (`lib/db.ts`,
//! `lib/knowledge-rebuild.ts`); the desktop app will keep it in SQLite. Both
//! record events and rebuild records the same way: the extension through the
//! functions this engine exports to WebAssembly, the desktop app by
//! implementing [`LearnerStore`] over its tables and calling
//! [`record_events`] and [`rebuild`]. A store only reads and writes rows; the
//! rules stay here.
//!
//! Flashcards count as knowledge evidence (DATA-02): a `card` event when a
//! word's card is made and one per answer, mature once an answer other than
//! "again" leaves the card stable for [`MATURE_DAYS`]. Live reviews write those
//! events to the log as they happen; [`missing_card_events`] finds the ones a
//! card's history implies but the log lacks (cards imported from Anki, a
//! restore of the cards alone), so a rebuild counts them too.

use super::{
    KnowledgeError, KnowledgeEvent, KnowledgeRecord, Rules, apply_event, empty_record, ms, replay,
};
use crate::srs::Rating;
use serde::{Deserialize, Serialize};
use std::collections::{BTreeMap, BTreeSet};

/// A card is mature, and its word confirmed known, once an answer leaves it
/// stable for this many days. The extension's `MATURE_DAYS` (`lib/cards.ts`)
/// is the same number.
pub const MATURE_DAYS: f64 = 21.0;

/// One answer to a flashcard, as the review log keeps it.
#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CardReview {
    #[serde(deserialize_with = "ms")]
    pub at: i64,
    pub rating: Rating,
    /// The card's stability, in days, after the answer.
    pub stability: f64,
}

/// A word card and its answers: what the knowledge model needs of it.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CardHistory {
    pub lang: String,
    /// The word's item key.
    pub key: String,
    /// When the card was made.
    #[serde(deserialize_with = "ms")]
    pub created: i64,
    #[serde(default)]
    pub reviews: Vec<CardReview>,
}

impl CardHistory {
    /// The `card` events the card stands for, as live reviews record them.
    pub fn events(&self) -> Vec<KnowledgeEvent> {
        let made = KnowledgeEvent::Card {
            at: self.created,
            mature: false,
        };
        let answers = self.reviews.iter().map(|r| KnowledgeEvent::Card {
            at: r.at,
            mature: r.rating != Rating::Again && r.stability >= MATURE_DAYS,
        });
        std::iter::once(made).chain(answers).collect()
    }
}

/// The `card` events that `cards` (one item's word cards) stand for and the
/// item's `log` lacks, in time order. A logged card event at the same time is
/// the same answer, recorded live.
pub fn missing_card_events(log: &[KnowledgeEvent], cards: &[CardHistory]) -> Vec<KnowledgeEvent> {
    let mut seen: BTreeSet<i64> = log
        .iter()
        .filter(|e| matches!(e, KnowledgeEvent::Card { .. }))
        .map(KnowledgeEvent::at)
        .collect();
    let mut missing: Vec<KnowledgeEvent> = cards
        .iter()
        .flat_map(CardHistory::events)
        .filter(|e| seen.insert(e.at()))
        .collect();
    missing.sort_by_key(KnowledgeEvent::at);
    missing
}

/// Where the learner's knowledge data lives. Implementations read and write
/// rows only; [`record_events`] and [`rebuild`] hold the logic. A SQLite
/// implementation should run each of those calls in one transaction.
pub trait LearnerStore {
    /// The stored record of an item, if any.
    fn record(&self, lang: &str, key: &str) -> Option<KnowledgeRecord>;
    fn put_record(&mut self, record: KnowledgeRecord);
    /// An item's logged events, in the order they were recorded.
    fn item_events(&self, lang: &str, key: &str) -> Vec<KnowledgeEvent>;
    /// Appends to the log. `source` says where an event came from when it was
    /// not recorded live (`"reviews"` for events a rebuild took from cards).
    fn append_event(&mut self, lang: &str, key: &str, event: KnowledgeEvent, source: Option<&str>);
    /// Items with at least one logged event, of one language or all.
    fn items(&self, lang: Option<&str>) -> Vec<(String, String)>;
    /// Word cards with their answers, of one language or all.
    fn word_cards(&self, lang: Option<&str>) -> Vec<CardHistory>;
    /// Compaction (KNOW-26): removes the item's events at positions `drop`
    /// (of [`LearnerStore::item_events`]' order) and appends `add`, in one go.
    fn replace_events(&mut self, lang: &str, key: &str, drop: &[usize], add: &[KnowledgeEvent]);
}

/// What [`compact_store`] did.
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CompactResult {
    pub items: u32,
    /// Logged events before and after.
    pub events_before: u32,
    pub events_after: u32,
    /// Exposures folded into summaries, and the summaries written.
    pub folded: u32,
    pub summaries: u32,
}

/// Folds old exposures in every item's log (KNOW-26, see
/// [`super::compact::compact`]): exposures before `before` only. Records are
/// left as they are: replaying the compacted log gives the same ones.
pub fn compact_store(
    store: &mut impl LearnerStore,
    lang: Option<&str>,
    before: i64,
    rules: &Rules,
) -> CompactResult {
    let mut out = CompactResult::default();
    for (lang, key) in store.items(lang) {
        let events = store.item_events(&lang, &key);
        out.items += 1;
        out.events_before += events.len() as u32;
        let c = super::compact::compact(&lang, &key, &events, rules, before);
        out.events_after += (events.len() - c.drop.len() + c.add.len()) as u32;
        if c.drop.is_empty() {
            continue;
        }
        out.folded += c.drop.len() as u32;
        out.summaries += c.add.len() as u32;
        store.replace_events(&lang, &key, &c.drop, &c.add);
    }
    out
}

/// Applies one event to each item, logs it, and returns the new records (the
/// extension's `recordEvents`). Most events update the stored record
/// directly; an undo or card removal cancels earlier events, so the item's
/// record is replayed from its whole log.
pub fn record_events(
    store: &mut impl LearnerStore,
    lang: &str,
    keys: &[&str],
    event: KnowledgeEvent,
    rules: &Rules,
) -> Vec<KnowledgeRecord> {
    let mut done = BTreeSet::new();
    let mut out = Vec::new();
    for &key in keys {
        if !done.insert(key) {
            continue;
        }
        let stored = store.record(lang, key);
        let current = stored
            .clone()
            .unwrap_or_else(|| empty_record(lang, key, event.at()));
        let next = match apply_event(&current, event, rules) {
            Ok(next) => next,
            // An item with no log yet has nothing to cancel: it stays as it is.
            Err(KnowledgeError::NeedsHistory) => {
                let mut history = store.item_events(lang, key);
                if history.is_empty() {
                    current
                } else {
                    history.push(event);
                    replay(lang, key, &history, rules).unwrap_or(current)
                }
            }
        };
        store.put_record(next.clone());
        store.append_event(lang, key, event, None);
        out.push(next);
    }
    out
}

#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct RebuildOptions {
    /// Only this language's items.
    pub lang: Option<String>,
    /// Count what would change without writing anything.
    pub dry_run: bool,
}

#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RebuildResult {
    /// Items with at least one event (logged or from a card).
    pub items: u32,
    /// Events replayed, including those taken from cards.
    pub events: u32,
    /// Records that differed from what the history gives (and were rewritten,
    /// unless a dry run).
    pub changed: u32,
    /// The first few changed items, as `lang:key`.
    pub examples: Vec<String>,
    /// Card events missing from the log (and added to it, unless a dry run).
    pub from_reviews: u32,
}

/// Rebuilds every record from the log and the cards (the extension's
/// `rebuildKnowledge`). Items with neither are left as they are. Card events
/// missing from the log are added to it, so later replays of the item (an
/// undo, a card removal) see them too.
pub fn rebuild(
    store: &mut impl LearnerStore,
    options: &RebuildOptions,
    rules: &Rules,
) -> RebuildResult {
    let lang = options.lang.as_deref();
    let mut cards: BTreeMap<(String, String), Vec<CardHistory>> = BTreeMap::new();
    for card in store.word_cards(lang) {
        cards
            .entry((card.lang.clone(), card.key.clone()))
            .or_default()
            .push(card);
    }
    let mut items: BTreeSet<(String, String)> = store.items(lang).into_iter().collect();
    items.extend(cards.keys().cloned());

    let mut out = RebuildResult::default();
    for (lang, key) in items {
        let mut events = store.item_events(&lang, &key);
        let item_cards = cards
            .remove(&(lang.clone(), key.clone()))
            .unwrap_or_default();
        let missing = missing_card_events(&events, &item_cards);
        events.extend(&missing);
        out.items += 1;
        out.events += events.len() as u32;
        out.from_reviews += missing.len() as u32;
        let Some(rebuilt) = replay(&lang, &key, &events, rules) else {
            continue;
        };
        if store.record(&lang, &key).as_ref() != Some(&rebuilt) {
            out.changed += 1;
            if out.examples.len() < 10 {
                out.examples.push(format!("{lang}:{key}"));
            }
            if !options.dry_run {
                store.put_record(rebuilt);
            }
        }
        if !options.dry_run {
            for event in missing {
                store.append_event(&lang, &key, event, Some("reviews"));
            }
        }
    }
    out
}

/// A [`LearnerStore`] in memory: for tests, and as the reference for other
/// implementations.
#[derive(Debug, Clone, Default)]
pub struct MemoryStore {
    pub records: BTreeMap<(String, String), KnowledgeRecord>,
    /// The log: language, item key, event and source, in recorded order.
    pub log: Vec<(String, String, KnowledgeEvent, Option<String>)>,
    pub cards: Vec<CardHistory>,
}

impl LearnerStore for MemoryStore {
    fn record(&self, lang: &str, key: &str) -> Option<KnowledgeRecord> {
        self.records
            .get(&(lang.to_owned(), key.to_owned()))
            .cloned()
    }

    fn put_record(&mut self, record: KnowledgeRecord) {
        self.records
            .insert((record.lang.clone(), record.key.clone()), record);
    }

    fn item_events(&self, lang: &str, key: &str) -> Vec<KnowledgeEvent> {
        self.log
            .iter()
            .filter(|(l, k, _, _)| l == lang && k == key)
            .map(|(_, _, e, _)| *e)
            .collect()
    }

    fn append_event(&mut self, lang: &str, key: &str, event: KnowledgeEvent, source: Option<&str>) {
        self.log.push((
            lang.to_owned(),
            key.to_owned(),
            event,
            source.map(str::to_owned),
        ));
    }

    fn items(&self, lang: Option<&str>) -> Vec<(String, String)> {
        let set: BTreeSet<(String, String)> = self
            .log
            .iter()
            .filter(|(l, _, _, _)| lang.is_none_or(|lang| l == lang))
            .map(|(l, k, _, _)| (l.clone(), k.clone()))
            .collect();
        set.into_iter().collect()
    }

    fn word_cards(&self, lang: Option<&str>) -> Vec<CardHistory> {
        self.cards
            .iter()
            .filter(|c| lang.is_none_or(|lang| c.lang == lang))
            .cloned()
            .collect()
    }

    fn replace_events(&mut self, lang: &str, key: &str, drop: &[usize], add: &[KnowledgeEvent]) {
        let mut n = 0;
        self.log.retain(|(l, k, _, _)| {
            if l != lang || k != key {
                return true;
            }
            n += 1;
            drop.binary_search(&(n - 1)).is_err()
        });
        for event in add {
            self.append_event(lang, key, *event, Some("compacted"));
        }
    }
}

#[cfg(test)]
mod tests {
    use super::super::{CardStatus, Cause, KnowledgeState};
    use super::*;
    use KnowledgeEvent::{Card, Exposure, Glance, Lookup};

    const DAY: i64 = 86_400_000;

    fn review(at: i64, rating: Rating, stability: f64) -> CardReview {
        CardReview {
            at,
            rating,
            stability,
        }
    }

    /// A card mined on day 2 and answered until it matures on day 30.
    fn haus_card() -> CardHistory {
        CardHistory {
            lang: "de".into(),
            key: "haus|noun".into(),
            created: 2 * DAY,
            reviews: vec![
                review(3 * DAY, Rating::Good, 3.0),
                review(6 * DAY, Rating::Again, 0.5),
                review(7 * DAY, Rating::Good, 8.0),
                review(30 * DAY, Rating::Good, 25.0),
            ],
        }
    }

    /// Watching and looking up, the card and its answers recorded live, the
    /// way the extension records them.
    fn live() -> MemoryStore {
        let rules = Rules::default();
        let mut store = MemoryStore::default();
        for at in [0, 1, DAY] {
            record_events(
                &mut store,
                "de",
                &["haus|noun", "und"],
                Exposure { at },
                &rules,
            );
        }
        record_events(
            &mut store,
            "de",
            &["haus|noun"],
            Lookup { at: DAY + 1 },
            &rules,
        );
        let card = haus_card();
        for event in card.events() {
            record_events(&mut store, "de", &["haus|noun"], event, &rules);
        }
        store.cards.push(card);
        store
    }

    #[test]
    fn turns_a_card_and_its_answers_into_card_events() {
        let events = haus_card().events();
        let mature: Vec<(i64, bool)> = events
            .iter()
            .map(|e| match *e {
                Card { at, mature } => (at / DAY, mature),
                _ => unreachable!(),
            })
            .collect();
        assert_eq!(
            mature,
            [(2, false), (3, false), (6, false), (7, false), (30, true)]
        );
        // An "again" never matures a card, however stable it still is.
        let card = CardHistory {
            reviews: vec![review(1, Rating::Again, 40.0)],
            ..haus_card()
        };
        assert_eq!(
            card.events()[1],
            Card {
                at: 1,
                mature: false
            }
        );
    }

    #[test]
    fn rebuilds_the_live_records_from_the_log_or_from_the_cards() {
        let rules = Rules::default();
        let mut store = live();
        let haus = store.record("de", "haus|noun").unwrap();
        assert_eq!(
            (haus.state, haus.card, haus.lookups, haus.confirmed),
            (KnowledgeState::Known, CardStatus::Mature, 1, true)
        );
        let dry = RebuildOptions {
            dry_run: true,
            ..Default::default()
        };
        let nothing = rebuild(&mut store, &dry, &rules);
        assert_eq!(
            (nothing.items, nothing.changed, nothing.from_reviews),
            (2, 0, 0)
        );

        // The card events lost from the log (a restore of the cards alone):
        // the cards bring the same record back.
        let records = store.records.clone();
        store
            .log
            .retain(|(_, _, e, _)| !matches!(e, KnowledgeEvent::Card { .. }));
        store.records.clear();
        let result = rebuild(&mut store, &RebuildOptions::default(), &rules);
        assert_eq!((result.changed, result.from_reviews), (2, 5));
        assert_eq!(store.records, records);
        let sources = store
            .log
            .iter()
            .filter(|e| e.3.as_deref() == Some("reviews"));
        assert_eq!(sources.count(), 5);
        assert_eq!(rebuild(&mut store, &dry, &rules).from_reviews, 0);
    }

    #[test]
    fn counts_cards_with_no_events_at_all_and_can_keep_to_one_language() {
        let rules = Rules::default();
        let mut store = MemoryStore {
            cards: vec![haus_card()],
            ..Default::default()
        };
        let other = RebuildOptions {
            lang: Some("ja".into()),
            dry_run: false,
        };
        assert_eq!(rebuild(&mut store, &other, &rules).items, 0);
        let dry = RebuildOptions {
            dry_run: true,
            ..Default::default()
        };
        assert_eq!(rebuild(&mut store, &dry, &rules).changed, 1);
        assert!(store.records.is_empty() && store.log.is_empty());

        rebuild(&mut store, &RebuildOptions::default(), &rules);
        let haus = store.record("de", "haus|noun").unwrap();
        assert_eq!(haus.change.unwrap().cause, Cause::CardMatured);
        assert_eq!(haus.change.unwrap().at, 30 * DAY);
        // From now on the record follows the card live, and an undo or card
        // removal replays a log that has the card in it.
        let after = record_events(
            &mut store,
            "de",
            &["haus|noun"],
            KnowledgeEvent::CardRemoved { at: 31 * DAY },
            &rules,
        )
        .remove(0);
        assert_eq!(
            (after.state, after.card),
            (KnowledgeState::Known, CardStatus::None)
        );
    }

    #[test]
    fn records_events_like_the_extension() {
        let rules = Rules::default();
        let mut store = MemoryStore::default();
        let r = record_events(&mut store, "de", &["x", "x"], Glance { at: 1 }, &rules);
        assert_eq!(r.len(), 1);
        record_events(
            &mut store,
            "de",
            &["x"],
            KnowledgeEvent::Undo { at: 2, of: 1 },
            &rules,
        );
        let x = store.record("de", "x").unwrap();
        assert_eq!((x.state, x.glances, x.undone), (KnowledgeState::New, 0, 1));
        assert_eq!(store.log.len(), 2);
    }

    #[test]
    fn missing_card_events_skips_answers_already_logged() {
        let card = haus_card();
        let log = [
            Exposure { at: 0 },
            Card {
                at: 2 * DAY,
                mature: false,
            },
            Card {
                at: 7 * DAY,
                mature: false,
            },
        ];
        let at: Vec<i64> = missing_card_events(&log, &[card])
            .iter()
            .map(|e| e.at() / DAY)
            .collect();
        assert_eq!(at, [3, 6, 30]);
    }
}
