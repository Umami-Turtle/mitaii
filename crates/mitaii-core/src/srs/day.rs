//! SRS-29: the review day.
//!
//! Reviews are counted by the learner's own day, which turns over at a
//! chosen hour ("a new day starts at 4:00"), so a late-night session belongs
//! to the day before. The day is worked out from the time and the clock's
//! offset from UTC *now*, and remembered: travelling changes the offset, and
//! a day must neither end twice (flying west back into an earlier date would
//! give the same day's new cards and time again) nor be lost to answers given
//! before the flight.
//!
//! - The day number never goes back: a learner who flies west into an earlier
//!   date stays on the day they were on, which then lasts until the next
//!   turn-over where they are now.
//! - A day keeps the moment it began, so its answers are the ones given since,
//!   whatever the clock says later.
//! - A new day begins at its turn-over in the current zone, but never before
//!   the last moment the previous day was seen, so answers given late on the
//!   previous day (before a flight east) stay with it.

use serde::{Deserialize, Serialize};

const DAY_MS: i64 = 86_400_000;
const HOUR_MS: i64 = 3_600_000;
const MINUTE_MS: i64 = 60_000;
pub const DEFAULT_CUTOFF_HOUR: u32 = 4;

/// The review day the learner is on.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ReviewDay {
    /// The local date the day is named after, as days since 1970-01-01.
    pub day: i64,
    /// When the day began, in milliseconds since the Unix epoch.
    pub start: i64,
    /// When the next day begins where the learner is now.
    pub end: i64,
    /// The last time the day was looked at (an answer, a plan).
    pub seen: i64,
}

/// The local date (as days since 1970-01-01) whose review day holds `now`,
/// for a clock `offset_minutes` ahead of UTC and a day turning over at
/// `cutoff_hour`.
pub fn local_day(now: i64, offset_minutes: i32, cutoff_hour: u32) -> i64 {
    (now + offset_minutes as i64 * MINUTE_MS - cutoff(cutoff_hour)).div_euclid(DAY_MS)
}

/// When the review day of local date `day` begins, for that clock.
pub fn day_begins(day: i64, offset_minutes: i32, cutoff_hour: u32) -> i64 {
    day * DAY_MS + cutoff(cutoff_hour) - offset_minutes as i64 * MINUTE_MS
}

fn cutoff(hour: u32) -> i64 {
    hour.min(23) as i64 * HOUR_MS
}

/// The review day at `now`, given the one remembered from before (`last`).
pub fn review_day(
    now: i64,
    offset_minutes: i32,
    cutoff_hour: u32,
    last: Option<&ReviewDay>,
) -> ReviewDay {
    let today = local_day(now, offset_minutes, cutoff_hour);
    let begins = |day: i64| day_begins(day, offset_minutes, cutoff_hour);
    match last {
        // A day already under way (or one we flew back into): it keeps its
        // start, and ends at the next turn-over after its date here.
        Some(last) if today <= last.day && last.start <= now => ReviewDay {
            day: last.day,
            start: last.start,
            end: begins(last.day + 1).max(begins(today + 1)),
            seen: now.max(last.seen),
        },
        // A new day: from its turn-over here, but not before the last moment
        // the day before was seen.
        Some(last) if today > last.day => {
            let start = begins(today).max(last.seen.saturating_add(1)).min(now);
            ReviewDay {
                day: today,
                start,
                end: begins(today + 1),
                seen: now,
            }
        }
        // Nothing remembered, or a clock set back before the day began.
        _ => ReviewDay {
            day: today,
            start: begins(today),
            end: begins(today + 1),
            seen: now,
        },
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    /// 2026-12-20 00:00 UTC.
    const DEC_20: i64 = 1_797_724_800_000;
    const BERLIN: i32 = 60;
    const TOKYO: i32 = 9 * 60;
    const NEW_YORK: i32 = -5 * 60;
    const HONOLULU: i32 = -10 * 60;

    /// A UTC moment from the date (December 2026) and the local time in a zone.
    fn at(day: i64, hour: i64, minute: i64, offset: i32) -> i64 {
        DEC_20 + (day - 20) * DAY_MS + hour * HOUR_MS + minute * MINUTE_MS - offset as i64 * MINUTE_MS
    }

    fn date(day: i64) -> i64 {
        DEC_20 / DAY_MS + (day - 20)
    }

    #[test]
    fn the_day_turns_over_at_the_chosen_hour_in_local_time() {
        assert_eq!(local_day(at(20, 3, 59, BERLIN), BERLIN, 4), date(19));
        assert_eq!(local_day(at(20, 4, 0, BERLIN), BERLIN, 4), date(20));
        assert_eq!(local_day(at(20, 23, 30, BERLIN), BERLIN, 4), date(20));
        assert_eq!(local_day(at(21, 1, 0, BERLIN), BERLIN, 4), date(20));
        // Midnight as the turn-over, and a later one.
        assert_eq!(local_day(at(21, 0, 30, BERLIN), BERLIN, 0), date(21));
        assert_eq!(local_day(at(20, 7, 0, BERLIN), BERLIN, 8), date(19));
        assert_eq!(day_begins(date(20), BERLIN, 4), at(20, 4, 0, BERLIN));
        // Before 1970 the division still rounds down.
        assert_eq!(local_day(-1, 0, 0), -1);
    }

    #[test]
    fn a_day_keeps_its_start_and_ends_at_the_next_turn_over() {
        let first = review_day(at(20, 9, 0, BERLIN), BERLIN, 4, None);
        assert_eq!(first.day, date(20));
        assert_eq!(first.start, at(20, 4, 0, BERLIN));
        assert_eq!(first.end, at(21, 4, 0, BERLIN));
        let later = review_day(at(20, 22, 0, BERLIN), BERLIN, 4, Some(&first));
        assert_eq!((later.day, later.start, later.end), (first.day, first.start, first.end));
        assert_eq!(later.seen, at(20, 22, 0, BERLIN));
        let next = review_day(at(21, 4, 0, BERLIN), BERLIN, 4, Some(&later));
        assert_eq!(next.day, date(21));
        assert_eq!(next.start, at(21, 4, 0, BERLIN));
    }

    #[test]
    fn flying_west_into_an_earlier_date_does_not_start_the_day_again() {
        // Reviews done in Tokyo on the morning of the 21st...
        let tokyo = review_day(at(21, 9, 0, TOKYO), TOKYO, 4, None);
        assert_eq!(tokyo.day, date(21));
        // ...then a flight to Honolulu, landing on the 20th, local time.
        let landed = at(20, 18, 0, HONOLULU);
        assert!(landed > tokyo.seen);
        assert_eq!(local_day(landed, HONOLULU, 4), date(20));
        let hawaii = review_day(landed, HONOLULU, 4, Some(&tokyo));
        assert_eq!(hawaii.day, date(21), "still the day already reviewed");
        assert_eq!(hawaii.start, tokyo.start, "so the morning's answers still count");
        // It lasts until the 22nd begins in Honolulu: a long day, not a second one.
        assert_eq!(hawaii.end, at(22, 4, 0, HONOLULU));
        let morning = review_day(at(21, 8, 0, HONOLULU), HONOLULU, 4, Some(&hawaii));
        assert_eq!(morning.day, date(21));
        let after = review_day(at(22, 4, 0, HONOLULU), HONOLULU, 4, Some(&morning));
        assert_eq!(after.day, date(22));
    }

    #[test]
    fn flying_west_within_a_date_lengthens_the_day() {
        let berlin = review_day(at(20, 10, 0, BERLIN), BERLIN, 4, None);
        let ny = review_day(at(20, 20, 0, NEW_YORK), NEW_YORK, 4, Some(&berlin));
        assert_eq!(ny.day, berlin.day);
        assert_eq!(ny.start, berlin.start);
        assert_eq!(ny.end, at(21, 4, 0, NEW_YORK));
        assert!(ny.end > berlin.end);
    }

    #[test]
    fn flying_east_starts_the_next_day_after_the_last_answers_of_the_one_before() {
        // Answers in Berlin at 21:00 on the 20th (20:00 UTC)...
        let berlin = review_day(at(20, 21, 0, BERLIN), BERLIN, 4, None);
        // ...landing in Tokyo an hour later, when it is 06:00 on the 21st.
        let landed = at(21, 6, 0, TOKYO);
        assert_eq!(landed, berlin.seen + HOUR_MS);
        let tokyo = review_day(landed, TOKYO, 4, Some(&berlin));
        assert_eq!(tokyo.day, date(21));
        // Tokyo's 04:00 was before the Berlin answers: the day starts after them.
        assert!(day_begins(date(21), TOKYO, 4) < berlin.seen);
        assert_eq!(tokyo.start, berlin.seen + 1);
        assert_eq!(tokyo.end, at(22, 4, 0, TOKYO));
    }

    #[test]
    fn crossing_the_date_line_east_moves_on_one_day_and_skips_none_of_its_cards() {
        let hawaii = review_day(at(20, 10, 0, HONOLULU), HONOLULU, 4, None);
        let tokyo = review_day(at(22, 8, 0, TOKYO), TOKYO, 4, Some(&hawaii));
        assert_eq!(tokyo.day, date(22));
        // Cards due on the skipped 21st are due before this day began: overdue, still shown.
        assert!(tokyo.start <= at(22, 8, 0, TOKYO));
    }

    #[test]
    fn changing_the_turn_over_hour_never_ends_the_day_twice() {
        let day = review_day(at(20, 5, 0, BERLIN), BERLIN, 4, None);
        assert_eq!(day.day, date(20));
        // Now the day turns over at 6: 5:00 would belong to the 19th; the 20th goes on.
        let moved = review_day(at(20, 5, 30, BERLIN), BERLIN, 6, Some(&day));
        assert_eq!(moved.day, date(20));
        assert_eq!(moved.start, day.start);
        assert_eq!(moved.end, at(21, 6, 0, BERLIN));
    }

    #[test]
    fn a_clock_set_back_before_the_day_began_starts_afresh() {
        let day = review_day(at(20, 9, 0, BERLIN), BERLIN, 4, None);
        let back = review_day(at(19, 12, 0, BERLIN), BERLIN, 4, Some(&day));
        assert_eq!(back.day, date(19));
        assert!(back.start <= at(19, 12, 0, BERLIN) && at(19, 12, 0, BERLIN) < back.end);
    }

    #[test]
    fn now_is_always_inside_the_day() {
        let zones = [BERLIN, TOKYO, NEW_YORK, HONOLULU, 330, -210, 840, -720];
        let mut last: Option<ReviewDay> = None;
        let mut now = at(20, 0, 0, 0);
        for step in 0..500 {
            let zone = zones[(step * 7) % zones.len()];
            now += ((step * 37) % 11 + 1) as i64 * HOUR_MS;
            let day = review_day(now, zone, (step % 24) as u32, last.as_ref());
            assert!(day.start <= now && now < day.end, "{step}: {day:?} at {now}");
            if let Some(last) = last {
                assert!(day.day >= last.day, "{step}: the day went back");
                if day.day == last.day {
                    assert_eq!(day.start, last.start);
                } else {
                    assert!(day.start > last.seen);
                }
            }
            last = Some(day);
        }
    }

    #[test]
    fn days_round_trip_as_camel_case_json() {
        let day = review_day(at(20, 9, 0, BERLIN), BERLIN, 4, None);
        let json = serde_json::to_string(&day).unwrap();
        assert!(json.contains("\"start\"") && json.contains("\"seen\""));
        assert_eq!(serde_json::from_str::<ReviewDay>(&json).unwrap(), day);
    }
}
