//! W61 (DICT-23): characters easily taken for each other (末 and 未, 士 and
//! 土, 待, 持 and 特), worked out from the stroke data the pack already has:
//! two characters are alike when their strokes, in writing order, run nearly
//! the same way, with at most one stroke more or less. Nothing else is read,
//! so the credit is the stroke data's own. A few pairs that differ in how one
//! stroke leans (人 and 入) are listed by hand.

use crate::strokes::Char;
use std::collections::{BTreeMap, HashMap, HashSet};

type Point = (f64, f64);

/// Points kept per stroke.
const POINTS: usize = 12;
/// What a stroke without a partner costs, as a distance.
const EXTRA: f64 = 0.22;
/// Two strokes further apart than this are different; how far says nothing.
const FAR: f64 = 0.3;
/// Characters no further apart than this are easily confused.
const ALIKE: f64 = 0.075;
/// At most this many are kept for a character.
const MOST: usize = 6;

/// Pairs the measure misses because one stroke starts elsewhere.
const BY_HAND: &[&str] = &["人入八", "千干于", "午牛", "石右", "日目曰", "夫天", "刀力", "九丸", "名各", "间問間", "鳥烏", "乌鸟", "买卖", "体休", "找我", "今令", "处外", "候侯", "采菜", "ツシ", "ソン", "めぬ", "ねれわ", "るろ", "さきち", "クタケ", "コユ", "チテ"];

/// The points along an SVG path of moves, lines and cubic curves, which is
/// all the stroke files use.
fn points(d: &str) -> Vec<Point> {
    let mut out: Vec<Point> = Vec::new();
    let mut at = (0.0, 0.0);
    let mut control: Option<Point> = None;
    let mut rest = d;
    while let Some(letter) = rest.chars().next() {
        let body = &rest[letter.len_utf8()..];
        let end = body.find(|c: char| c.is_ascii_alphabetic()).unwrap_or(body.len());
        let numbers = numbers(&body[..end]);
        rest = &body[end..];
        let relative = letter.is_ascii_lowercase();
        let size = match letter.to_ascii_uppercase() {
            'M' | 'L' => 2,
            'C' => 6,
            'S' => 4,
            _ => continue,
        };
        for n in numbers.chunks_exact(size) {
            let from = at;
            let base = if relative { from } else { (0.0, 0.0) };
            let p = |k: usize| (base.0 + n[k], base.1 + n[k + 1]);
            at = p(size - 2);
            if size == 2 {
                out.push(at);
                control = None;
                continue;
            }
            let second = p(size - 4);
            let first = if size == 6 { p(0) } else { control.map_or(from, |c| (2.0 * from.0 - c.0, 2.0 * from.1 - c.1)) };
            for i in 1..=8 {
                let t = f64::from(i) / 8.0;
                let u = 1.0 - t;
                let mix = |a: f64, b: f64, c: f64, d: f64| u * u * u * a + 3.0 * u * u * t * b + 3.0 * u * t * t * c + t * t * t * d;
                out.push((mix(from.0, first.0, second.0, at.0), mix(from.1, first.1, second.1, at.1)));
            }
            control = Some(second);
        }
    }
    out
}

fn numbers(text: &str) -> Vec<f64> {
    let mut out = Vec::new();
    let mut current = String::new();
    for c in text.chars().chain([' ']) {
        let ends = !(c.is_ascii_digit() || c == '.') || (c == '.' && current.contains('.'));
        if ends {
            if let Ok(n) = current.parse() {
                out.push(n);
            }
            current.clear();
        }
        if c.is_ascii_digit() || c == '.' || c == '-' {
            current.push(c);
        }
    }
    out
}

fn apart(a: Point, b: Point) -> f64 {
    (a.0 - b.0).hypot(a.1 - b.1)
}

fn resample(line: &[Point]) -> Vec<Point> {
    let Some(first) = line.first() else { return Vec::new() };
    let total: f64 = line.windows(2).map(|w| apart(w[0], w[1])).sum();
    if total == 0.0 {
        return vec![*first; POINTS];
    }
    let (mut i, mut passed) = (0, 0.0);
    (0..POINTS)
        .map(|n| {
            let want = total * n as f64 / (POINTS - 1) as f64;
            while i + 2 < line.len() && passed + apart(line[i], line[i + 1]) < want {
                passed += apart(line[i], line[i + 1]);
                i += 1;
            }
            let step = apart(line[i], line[i + 1]);
            let part = if step > 0.0 { ((want - passed) / step).min(1.0) } else { 0.0 };
            (line[i].0 + (line[i + 1].0 - line[i].0) * part, line[i].1 + (line[i + 1].1 - line[i].1) * part)
        })
        .collect()
}

/// A character's strokes as evenly spaced points, in shares of its square.
fn shape(c: &Char, size: f64) -> Vec<Vec<Point>> {
    c.s.iter()
        .map(|d| resample(&points(d)).into_iter().map(|(x, y)| (x / size, y / size)).collect())
        .collect()
}

fn stroke_distance(a: &[Point], b: &[Point]) -> f64 {
    if a.len() != POINTS || b.len() != POINTS {
        return FAR;
    }
    (a.iter().zip(b).map(|(a, b)| apart(*a, *b)).sum::<f64>() / POINTS as f64).min(FAR)
}

/// How unalike two characters are, or None beyond `limit`.
fn distance(a: &[Vec<Point>], b: &[Vec<Point>], limit: f64) -> Option<f64> {
    let (n, m) = (a.len(), b.len());
    if n == 0 || m == 0 || n.abs_diff(m) > 1 {
        return None;
    }
    let most = limit * n.max(m) as f64;
    let mut row = vec![f64::INFINITY; m + 1];
    row[0] = 0.0;
    row[1] = EXTRA;
    for i in 1..=n {
        let mut next = vec![f64::INFINITY; m + 1];
        if i == 1 {
            next[0] = EXTRA;
        }
        let mut best = next[0];
        for j in i.saturating_sub(1).max(1)..=(i + 1).min(m) {
            let pair = stroke_distance(&a[i - 1], &b[j - 1]);
            next[j] = (row[j - 1] + pair).min(row[j] + EXTRA).min(next[j - 1] + EXTRA);
            best = best.min(next[j]);
        }
        if best > most {
            return None;
        }
        row = next;
    }
    (row[m] <= most).then(|| row[m] / n.max(m) as f64)
}

/// Fills in each character's look-alikes, nearest first, among the characters
/// in `common` (and for those only): a rare one would teach nothing.
pub fn fill(chars: &mut BTreeMap<String, Char>, size: f64, common: &HashSet<char>) {
    let mut by_count: BTreeMap<usize, Vec<(char, Vec<Vec<Point>>)>> = BTreeMap::new();
    for (name, c) in chars.iter() {
        let mut it = name.chars();
        if let (Some(ch), None) = (it.next(), it.next())
            && common.contains(&ch)
            && c.s.len() > 1
        {
            by_count.entry(c.s.len()).or_default().push((ch, shape(c, size)));
        }
    }
    let mut found: HashMap<char, Vec<(f64, char)>> = HashMap::new();
    let mut note = |a: char, b: char, d: f64| {
        found.entry(a).or_default().push((d, b));
        found.entry(b).or_default().push((d, a));
    };
    for (count, here) in &by_count {
        for (i, (a, sa)) in here.iter().enumerate() {
            let more = by_count.get(&(count + 1)).into_iter().flatten();
            for (b, sb) in here[i + 1..].iter().chain(more) {
                if let Some(d) = distance(sa, sb, ALIKE) {
                    note(*a, *b, d);
                }
            }
        }
    }
    for set in BY_HAND {
        let all: Vec<char> = set.chars().collect();
        for (i, a) in all.iter().enumerate() {
            for b in &all[i + 1..] {
                note(*a, *b, 0.0);
            }
        }
    }
    let known: HashSet<String> = chars.keys().cloned().collect();
    for (ch, mut all) in found {
        let Some(c) = chars.get_mut(&ch.to_string()) else { continue };
        all.sort_by(|a, b| a.0.total_cmp(&b.0).then(a.1.cmp(&b.1)));
        for (_, other) in all {
            let other = other.to_string();
            if c.l.len() < MOST && !c.l.contains(&other) && known.contains(&other) {
                c.l.push(other);
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn char_of(strokes: &[&str]) -> Char {
        Char { s: strokes.iter().map(|s| s.to_string()).collect(), ..Default::default() }
    }

    #[test]
    fn reads_the_points_of_a_path() {
        assert_eq!(points("M1,2L3,4"), [(1.0, 2.0), (3.0, 4.0)]);
        assert_eq!(points("M0,0c0,0,10,0,10,0").last(), Some(&(10.0, 0.0)));
        assert_eq!(numbers("1.5.5-2,3"), [1.5, 0.5, -2.0, 3.0]);
        let r = resample(&[(0.0, 0.0), (11.0, 0.0)]);
        assert_eq!((r.len(), r[1].0.round()), (POINTS, 1.0));
    }

    #[test]
    fn finds_characters_with_nearly_the_same_strokes() {
        // 士 and 土 differ in which of the two lines is longer; 川 is nothing like them.
        let mut chars: BTreeMap<String, Char> = [
            ("士".to_owned(), char_of(&["M10,45L98,45", "M54,14L54,92", "M25,92L83,92"])),
            ("土".to_owned(), char_of(&["M25,45L83,45", "M54,14L54,92", "M10,92L98,92"])),
            ("川".to_owned(), char_of(&["M20,15L15,95", "M54,15L54,85", "M90,15L90,95"])),
        ]
        .into();
        fill(&mut chars, 109.0, &"士土川".chars().collect());
        assert_eq!(chars["士"].l, ["土"]);
        assert_eq!(chars["土"].l, ["士"]);
        assert!(chars["川"].l.is_empty());
        // Only common characters.
        chars.values_mut().for_each(|c| c.l.clear());
        fill(&mut chars, 109.0, &"士川".chars().collect());
        assert!(chars["士"].l.is_empty());
    }
}
