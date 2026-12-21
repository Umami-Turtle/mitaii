//! Compacting the event log (KNOW-26).
//!
//! Since wave 7 every word of every watched line is an exposure event, a few
//! thousand an episode. The rules only need, per item, the exposures' count per
//! viewing session and the times at which something changed, so old runs of
//! exposures fold into one [`KnowledgeEvent::Exposures`] summary each:
//!
//! - a run is a stretch of an item's exposures, in time order, with no other
//!   event of the item between them, all older than the cut-off; it may span
//!   several viewing sessions, and the summary says how many (a gap longer
//!   than [`Rules::session_gap_ms`] starts one);
//! - an exposure that changed the item's state (new → seen, or taken as known,
//!   KNOW-10) is never folded, so every change keeps its exact time, and an
//!   `undo` naming it still finds it;
//! - runs must be strictly apart in time from the events around them, so the
//!   summary (which is logged after everything else) replays in the same place;
//! - lookups, glances, marks, cards, undos and every other event stay as they
//!   are, and so does the review log.
//!
//! A summary replays as its exposures, one at a time through the same fold, at
//! times spread so that the same number of sessions start (see
//! [`KnowledgeEvent::Exposures`]). With the rules it was compacted
//! with, the records rebuilt from a compacted log equal those rebuilt from the
//! full one, field for field (tested below on a generated history of 300
//! episodes). With other rules (a different session gap or threshold) the
//! counts are still exact but a change that would now fall inside a run is
//! dated at the spread time.

use super::{KnowledgeEvent, Rules, cancelled, empty_record, step};
use serde::{Deserialize, Serialize};

/// What compacting one item's log does to it.
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Compaction {
    /// Positions, in the order the events were given, of those folded away.
    pub drop: Vec<usize>,
    /// The summaries that replace them, in time order.
    pub add: Vec<KnowledgeEvent>,
}

/// Folds `events` (one item's log, in recorded order) as described in the
/// module notes: exposures before `before` (ms since the epoch) only.
pub fn compact(
    lang: &str,
    key: &str,
    events: &[KnowledgeEvent],
    rules: &Rules,
    before: i64,
) -> Compaction {
    let mut out = Compaction::default();
    let mut order: Vec<usize> = (0..events.len()).collect();
    order.sort_by_key(|&i| events[i].at());
    let sorted: Vec<KnowledgeEvent> = order.iter().map(|&i| events[i]).collect();
    let Some(first) = sorted.first() else {
        return out;
    };
    let cancel = cancelled(&sorted, rules);

    // Exposures that changed nothing visible: neither the state nor its cause.
    let mut quiet = vec![false; sorted.len()];
    let mut record = empty_record(lang, key, first.at());
    for (i, event) in sorted.iter().enumerate() {
        if cancel[i] {
            continue;
        }
        let next = step(&record, *event, rules);
        if matches!(event, KnowledgeEvent::Exposure { .. }) {
            quiet[i] = (next.state, next.confirmed, next.change)
                == (record.state, record.confirmed, record.change);
        }
        record = next;
    }

    let at = |i: usize| sorted[i].at();
    let foldable = |i: usize| quiet[i] && at(i) < before;
    let mut i = 0;
    while i < sorted.len() {
        // A run starts strictly after the event before it.
        if !foldable(i) || (i > 0 && at(i - 1) >= at(i)) {
            i += 1;
            continue;
        }
        let mut j = i + 1;
        while j < sorted.len() && foldable(j) {
            j += 1;
        }
        // ...and ends strictly before the event after it.
        let mut end = j;
        if j < sorted.len() {
            while end > i && at(end - 1) >= at(j) {
                end -= 1;
            }
        }
        if end - i >= 2 {
            let sessions = 1 + (i + 1..end)
                .filter(|&k| at(k) - at(k - 1) > rules.session_gap_ms)
                .count() as u32;
            out.drop.extend(order[i..end].iter().copied());
            out.add.push(KnowledgeEvent::Exposures {
                at: at(i),
                last: at(end - 1),
                count: (end - i) as u32,
                sessions,
            });
        }
        i = j.max(i + 1);
    }
    out.drop.sort_unstable();
    out
}

#[cfg(test)]
mod tests {
    use super::super::store::{CardHistory, LearnerStore, RebuildOptions, compact_store, rebuild};
    use super::super::{KnowledgeRecord, Mark, replay};
    use super::*;
    use KnowledgeEvent::{Card, CardRemoved, Exposure, Glance, Lookup, Undo};
    use std::collections::BTreeMap;

    type Id = (String, String);

    /// A store that keeps each item's log apart, so a long history stays quick
    /// (the reference `MemoryStore` scans one shared log).
    #[derive(Default)]
    struct ItemStore {
        records: BTreeMap<Id, KnowledgeRecord>,
        log: BTreeMap<Id, Vec<KnowledgeEvent>>,
    }

    impl ItemStore {
        fn rows(&self) -> usize {
            self.log.values().map(Vec::len).sum()
        }
    }

    impl LearnerStore for ItemStore {
        fn record(&self, lang: &str, key: &str) -> Option<KnowledgeRecord> {
            self.records.get(&(lang.to_owned(), key.to_owned())).cloned()
        }
        fn put_record(&mut self, record: KnowledgeRecord) {
            self.records.insert((record.lang.clone(), record.key.clone()), record);
        }
        fn item_events(&self, lang: &str, key: &str) -> Vec<KnowledgeEvent> {
            self.log.get(&(lang.to_owned(), key.to_owned())).cloned().unwrap_or_default()
        }
        fn append_event(&mut self, lang: &str, key: &str, event: KnowledgeEvent, _source: Option<&str>) {
            self.log.entry((lang.to_owned(), key.to_owned())).or_default().push(event);
        }
        fn items(&self, lang: Option<&str>) -> Vec<(String, String)> {
            self.log.keys().filter(|(l, _)| lang.is_none_or(|lang| l == lang)).cloned().collect()
        }
        fn word_cards(&self, _lang: Option<&str>) -> Vec<CardHistory> {
            Vec::new()
        }
        fn replace_events(&mut self, lang: &str, key: &str, drop: &[usize], add: &[KnowledgeEvent]) {
            let log = self.log.entry((lang.to_owned(), key.to_owned())).or_default();
            let mut i = 0;
            log.retain(|_| {
                i += 1;
                drop.binary_search(&(i - 1)).is_err()
            });
            log.extend_from_slice(add);
        }
    }

    const SEC: i64 = 1_000;
    const MIN: i64 = 60 * SEC;
    const HOUR: i64 = 60 * MIN;
    const DAY: i64 = 24 * HOUR;

    fn assuming() -> Rules {
        Rules {
            assume_known: true,
            ..Rules::default()
        }
    }

    /// Applies a compaction to a log.
    fn apply(events: &[KnowledgeEvent], c: &Compaction) -> Vec<KnowledgeEvent> {
        let mut out: Vec<KnowledgeEvent> = events
            .iter()
            .enumerate()
            .filter(|(i, _)| c.drop.binary_search(i).is_err())
            .map(|(_, e)| *e)
            .collect();
        out.extend(&c.add);
        out
    }

    fn same(events: &[KnowledgeEvent], rules: &Rules, before: i64) -> (KnowledgeRecord, usize) {
        let c = compact("de", "x", events, rules, before);
        let after = apply(events, &c);
        let a = replay("de", "x", events, rules).unwrap();
        let b = replay("de", "x", &after, rules).unwrap();
        assert_eq!(a, b, "compaction changed the record");
        (b, after.len())
    }

    #[test]
    fn folds_a_session_of_exposures_into_one_summary() {
        // Ten exposures a minute apart, then a lookup the next day.
        let mut log: Vec<KnowledgeEvent> = (0..10).map(|i| Exposure { at: i * MIN }).collect();
        log.push(Lookup { at: DAY });
        let c = compact("de", "x", &log, &Rules::default(), 2 * DAY);
        // The first exposure made it "seen", so it stays; the other nine fold.
        assert_eq!(c.drop, (1..10).collect::<Vec<_>>());
        assert_eq!(
            c.add,
            [KnowledgeEvent::Exposures {
                at: MIN,
                last: 9 * MIN,
                count: 9,
                sessions: 1
            }]
        );
        let (r, len) = same(&log, &Rules::default(), 2 * DAY);
        assert_eq!((r.exposures, r.sessions, len), (10, 1, 3));
        // Nothing newer than the cut-off is touched.
        assert!(compact("de", "x", &log, &Rules::default(), 0).drop.is_empty());
    }

    #[test]
    fn keeps_the_exposure_that_took_a_word_as_known_and_its_undo() {
        // Three sessions of three: the 8th exposure takes it as known.
        let mut log: Vec<KnowledgeEvent> = (0..3)
            .flat_map(|s| (0..3).map(move |i| Exposure { at: s * DAY + i * MIN }))
            .collect();
        let eighth = log[7].at();
        let (r, _) = same(&log, &assuming(), 10 * DAY);
        assert_eq!(r.change.unwrap().at, eighth);
        let c = compact("de", "x", &log, &assuming(), 10 * DAY);
        assert!(c.drop.binary_search(&7).is_err(), "the 8th exposure stays");
        log.push(Undo {
            at: 5 * DAY,
            of: eighth,
        });
        log.extend((0..5).map(|i| Exposure { at: 6 * DAY + i * MIN }));
        same(&log, &assuming(), 10 * DAY);
    }

    #[test]
    fn never_folds_across_another_event_and_counts_the_sessions_it_spans() {
        let log = [
            Exposure { at: 0 },
            Exposure { at: MIN },
            Exposure { at: 2 * MIN },
            Glance { at: 3 * MIN },
            Exposure { at: 4 * MIN },
            Exposure { at: 5 * MIN },
            Exposure { at: 2 * HOUR },
            Exposure { at: 2 * HOUR + MIN },
        ];
        let c = compact("de", "x", &log, &Rules::default(), DAY);
        assert_eq!(
            c.add,
            [
                KnowledgeEvent::Exposures {
                    at: MIN,
                    last: 2 * MIN,
                    count: 2,
                    sessions: 1
                },
                KnowledgeEvent::Exposures {
                    at: 4 * MIN,
                    last: 2 * HOUR + MIN,
                    count: 4,
                    sessions: 2
                },
            ]
        );
        same(&log, &Rules::default(), DAY);
    }

    #[test]
    fn leaves_runs_that_tie_with_the_next_event() {
        // The lookup has the same time as the last two exposures: those stay.
        let log = [
            Exposure { at: 0 },
            Exposure { at: SEC },
            Exposure { at: 2 * SEC },
            Exposure { at: 3 * SEC },
            Exposure { at: 4 * SEC },
            Lookup { at: 4 * SEC },
        ];
        let c = compact("de", "x", &log, &Rules::default(), DAY);
        assert_eq!(c.drop, [1, 2, 3]);
        same(&log, &Rules::default(), DAY);
    }

    #[test]
    fn a_summary_replays_and_applies_like_its_exposures() {
        let run = KnowledgeEvent::Exposures {
            at: 0,
            last: 10 * MIN,
            count: 11,
            sessions: 1,
        };
        let single: Vec<KnowledgeEvent> = (0..11).map(|i| Exposure { at: i * MIN }).collect();
        let a = replay("de", "x", &[run], &Rules::default()).unwrap();
        let b = replay("de", "x", &single, &Rules::default()).unwrap();
        assert_eq!(a, b);
        // As stored by the extension.
        let parsed: KnowledgeEvent = serde_json::from_str(
            r#"{"lang":"de","key":"x","type":"exposures","at":0,"last":600000,"count":11,"compacted":1}"#,
        )
        .unwrap();
        assert_eq!(parsed, run);
        // Over several sessions: as many sessions start.
        let days: Vec<KnowledgeEvent> = (0..5)
            .flat_map(|d| (0..3).map(move |i| Exposure { at: d * DAY + i * MIN }))
            .collect();
        let folded = KnowledgeEvent::Exposures {
            at: 0,
            last: 4 * DAY + 2 * MIN,
            count: 15,
            sessions: 5,
        };
        let a = replay("de", "x", &days, &Rules::default()).unwrap();
        let b = replay("de", "x", &[folded], &Rules::default()).unwrap();
        assert_eq!((a, b.sessions), (b.clone(), 5));
        assert!(serde_json::to_string(&run).unwrap().find("sessions").is_none());
    }

    /// A small deterministic generator (xorshift), so the test needs no crate.
    struct Rng(u64);
    impl Rng {
        fn next(&mut self) -> u64 {
            self.0 ^= self.0 << 13;
            self.0 ^= self.0 >> 7;
            self.0 ^= self.0 << 17;
            self.0
        }
        fn below(&mut self, n: u64) -> u64 {
            self.next() % n
        }
        fn chance(&mut self, per_thousand: u64) -> bool {
            self.below(1000) < per_thousand
        }
        /// A word rank, most often a common word (roughly Zipf).
        fn word(&mut self, vocabulary: u64) -> u64 {
            let u = (self.below(1_000_000) as f64 + 1.0) / 1_000_001.0;
            ((vocabulary as f64).powf(u) as u64).min(vocabulary - 1)
        }
    }

    /// A year of watching: `episodes` episodes of 350 lines of 6 words, one or
    /// two a day, with lookups, glances, undos, marks, cards and their
    /// answers, cards taken back, misses by ear, listening and inferences, the
    /// way the extension records them (one event at a time).
    fn history(episodes: i64, rules: &Rules) -> ItemStore {
        use super::super::store::record_events;
        let mut store = ItemStore::default();
        let mut rng = Rng(0x9E37_79B9_7F4A_7C15);
        let vocabulary = 8_000;
        let key = |rank: u64| format!("w{rank}");
        // The vocabulary check took the 400 commonest words as known.
        for rank in 0..400 {
            record_events(&mut store, "de", &[&key(rank)], KnowledgeEvent::AssumeKnown { at: 1 }, rules);
        }
        let mut carded: Vec<(String, i64)> = Vec::new();
        for episode in 0..episodes {
            let start = DAY + episode * DAY * 365 / episodes + rng.below(6) as i64 * HOUR;
            for line in 0..350 {
                let at = start + line * 4 * SEC + rng.below(900) as i64;
                let words: Vec<String> = (0..6).map(|_| key(rng.word(vocabulary))).collect();
                let refs: Vec<&str> = words.iter().map(String::as_str).collect();
                // Recorded in time order, as the extension records them.
                record_events(&mut store, "de", &refs, Exposure { at }, rules);
                if rng.chance(30) {
                    record_events(&mut store, "de", &refs, KnowledgeEvent::Heard { at: at + 100 }, rules);
                }
                if rng.chance(20) {
                    let w = &words[rng.below(6) as usize];
                    if rng.chance(500) {
                        record_events(&mut store, "de", &[w], Glance { at: at + 300 }, rules);
                    }
                    record_events(&mut store, "de", &[w], Lookup { at: at + 900 }, rules);
                    // Sentence inference for two other words of the line.
                    for other in words.iter().filter(|o| *o != w).take(2) {
                        record_events(&mut store, "de", &[other], KnowledgeEvent::Inferred { at: at + 901 }, rules);
                    }
                    if rng.chance(100) {
                        record_events(&mut store, "de", &[w], Undo { at: at + 2_000, of: at + 900 }, rules);
                    } else if rng.chance(150) {
                        record_events(&mut store, "de", &[w], Card { at: at + 2_500, mature: false }, rules);
                        carded.push((w.clone(), at + 2_500));
                    }
                }
                if rng.chance(8) {
                    record_events(&mut store, "de", &refs, KnowledgeEvent::ListenMiss { at: at + 2_700 }, rules);
                }
                if rng.chance(3) {
                    let w = &words[0];
                    record_events(&mut store, "de", &[w], KnowledgeEvent::Mark { at: at + 3_000, state: Mark::Known }, rules);
                }
            }
            // The day's reviews of cards made earlier.
            let review_at = start + 20 * HOUR;
            for (i, (w, made)) in carded.iter().enumerate() {
                if (episode as usize + i) % 5 == 0 && *made < review_at - DAY {
                    let mature = review_at - made > 30 * DAY && rng.chance(800);
                    record_events(&mut store, "de", &[w], Card { at: review_at + i as i64, mature }, rules);
                    if rng.chance(50) {
                        record_events(&mut store, "de", &[w], KnowledgeEvent::EarReview { at: review_at + i as i64 + 1, passed: mature }, rules);
                    }
                }
            }
            if episode % 40 == 39
                && let Some((w, _)) = carded.pop()
            {
                record_events(&mut store, "de", &[&w], CardRemoved { at: start + 23 * HOUR }, rules);
            }
        }
        store
    }

    /// The bytes the extension's log keeps for these events (as JSON rows).
    fn bytes(store: &ItemStore) -> usize {
        store
            .log
            .iter()
            .flat_map(|((lang, key), events)| events.iter().map(move |e| (lang, key, e)))
            .map(|(lang, key, event)| {
                let mut row = serde_json::to_value(event).unwrap();
                row["lang"] = lang.clone().into();
                row["key"] = key.clone().into();
                row.to_string().len()
            })
            .sum()
    }

    #[test]
    fn a_compacted_year_of_watching_rebuilds_to_the_same_records() {
        for rules in [assuming(), Rules::default()] {
            let mut store = history(300, &rules);
            // The live records are what the full log gives.
            let live = store.records.clone();
            let dry = RebuildOptions {
                dry_run: true,
                ..Default::default()
            };
            assert_eq!(rebuild(&mut store, &dry, &rules).changed, 0);

            let rows_before = store.rows();
            let bytes_before = bytes(&store);
            let started = std::time::Instant::now();
            let result = compact_store(&mut store, None, 400 * DAY, &rules);
            let compact_ms = started.elapsed().as_millis();
            assert_eq!(result.events_before as usize, rows_before);
            assert_eq!(result.events_after as usize, store.rows());
            eprintln!("rows {} of {rows_before}, folded {}, summaries {}", store.rows(), result.folded, result.summaries);

            // Every record rebuilt from the compacted log, state and estimate
            // and every other field, is the one the full log gave.
            store.records.clear();
            let started = std::time::Instant::now();
            rebuild(&mut store, &RebuildOptions::default(), &rules);
            let rebuild_ms = started.elapsed().as_millis();
            assert_eq!(store.records.len(), live.len());
            for (id, record) in &live {
                assert_eq!(store.records.get(id), Some(record), "{id:?}");
            }
            // Compacting again changes nothing.
            assert_eq!(compact_store(&mut store, None, 400 * DAY, &rules).folded, 0);
            eprintln!(
                "KNOW-26 (assume known: {}): {} items, log rows {rows_before} → {}, JSON {:.1} MB → {:.1} MB, compacted in {compact_ms} ms, rebuilt in {rebuild_ms} ms (debug build)",
                rules.assume_known,
                live.len(),
                store.rows(),
                bytes_before as f64 / 1e6,
                bytes(&store) as f64 / 1e6,
            );
            // Later events record on top of the compacted log as before.
            let key = store.items(None)[0].1.clone();
            let mut full = store.item_events("de", &key);
            let next = Lookup { at: 500 * DAY };
            full.push(next);
            let expected = replay("de", &key, &full, &rules).unwrap();
            let got = super::super::store::record_events(&mut store, "de", &[&key], next, &rules).remove(0);
            assert_eq!(got, expected);
        }
    }
}
