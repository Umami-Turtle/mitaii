//! Part of speech and reading from context (LANG-27, LANG-61, LANG-37).
//!
//! The analysers rank a word's dictionary entries by the word alone. Some
//! words need the words around them:
//!
//! - German: "das" is an article before a noun ("das Buch") and a pronoun
//!   otherwise ("Das stimmt", "das Buch, das ich lese"); "sein" is a
//!   possessive before a noun ("sein Auto") and the verb otherwise ("Das kann
//!   sein"); "ihr", "der", "die", "den", "dem" alike. A bare word that is
//!   both adjective and adverb is the adverb before another adjective ("ganz
//!   gut") and the adjective after a linking verb at the end of its clause
//!   ("Das Fleisch ist gar").
//! - Japanese: a written form with several readings (生: なま, せい; 何: なに,
//!   なん; 一日: いちにち, ついたち; 人気: にんき, ひとけ), where the tokeniser's
//!   reading is a guess. Furigana in the source decides first
//!   ([`apply_readings`]).
//! - Chinese: a character with several readings (得: de, dé, děi; 地: de,
//!   dì; 还: hái, huán; 长: cháng, zhǎng; 了: le, liǎo; 着: zhe, zháo; 只:
//!   zhǐ, zhī; 种: zhǒng, zhòng; 干: gān, gàn), from the words around it.
//!
//! Rules only, written from grammar, each with a test; measured on the
//! hand-checked lines in `tests/tagger/` (see `tests/tagger.rs`, which prints
//! the table before and after). They run in microseconds per line.

use super::{Token, apply_entries, item_key, ja::to_hiragana};
use crate::dict::{Entry, Found};
use std::cell::Cell;
use std::rc::Rc;

thread_local! {
    static OFF: Cell<bool> = const { Cell::new(false) };
}

/// Runs `f` with the context rules switched off, to measure what they change.
pub fn without_tagger<R>(f: impl FnOnce() -> R) -> R {
    OFF.with(|off| off.set(true));
    let out = f();
    OFF.with(|off| off.set(false));
    out
}

pub(crate) fn enabled() -> bool {
    !OFF.with(Cell::get)
}

/// Moves the first entry `want` accepts to the front; true when it moved.
pub(super) fn promote(ranked: &mut [Rc<Entry>], want: impl Fn(&Entry) -> bool) -> bool {
    match ranked.iter().position(|e| want(e)) {
        Some(0) | None => false,
        Some(at) => {
            ranked[..=at].rotate_right(1);
            true
        }
    }
}

/// `promote`, preferring an entry spelled as the word itself: "Das" before a
/// noun is the article *das*, not the form of *der* the pack also lists.
fn promote_spelled(ranked: &mut [Rc<Entry>], word: &str, want: impl Fn(&Entry) -> bool) -> bool {
    match ranked.iter().position(|e| want(e) && e.headword.to_lowercase() == word) {
        Some(0) => false,
        Some(at) => {
            ranked[..=at].rotate_right(1);
            true
        }
        None => promote(ranked, want),
    }
}

// ------------------------------------------------------------------ German

const CLAUSE_BREAK: &str = ",.;:!?…–—()«»„“”\"";
const DETERMINER: &[&str] = &["article", "det"];
const ADJECTIVE_LIKE: &[&str] = &["adj", "num", "det", "article"];
const COPULA: &[&str] = &[
    "ist", "sind", "bin", "bist", "seid", "war", "waren", "warst", "wart", "wäre", "wären", "sei",
    "wird", "werden", "wurde", "wurden", "wirst", "werde", "bleibt", "bleiben", "blieb", "bleibe",
    "scheint", "scheinen", "schien", "wirkt", "wirken", "wirkte",
];

fn is_capitalized(s: &str) -> bool {
    s.chars().next().is_some_and(char::is_uppercase)
}

/// Punctuation that ends a clause; not the mark inside "14.30 Uhr" or "2,5".
fn breaks_clause(tokens: &[Token], i: usize) -> bool {
    let text = &tokens[i].text;
    let number = text.starts_with(|c: char| c.is_ascii_digit()) && text.ends_with(|c: char| c.is_ascii_digit());
    !number && text.chars().any(|c| CLAUSE_BREAK.contains(c))
}

/// The next word in the same clause.
pub(super) fn next_in_clause(tokens: &[Token], i: usize) -> Option<usize> {
    for (j, t) in tokens.iter().enumerate().skip(i + 1) {
        if t.is_word {
            return Some(j);
        }
        if breaks_clause(tokens, j) {
            return None;
        }
    }
    None
}

/// The words of the clause before `i`, nearest first.
pub(super) fn before_in_clause(tokens: &[Token], i: usize) -> Vec<usize> {
    let mut out = Vec::new();
    for j in (0..i).rev() {
        let t = &tokens[j];
        if t.is_word {
            out.push(j);
        } else if breaks_clause(tokens, j) {
            break;
        }
    }
    out
}

fn first_pos(ranked: &[Rc<Entry>]) -> &str {
    ranked.first().map_or("", |e| e.first_pos())
}

fn has_pos(ranked: &[Rc<Entry>], pos: &[&str]) -> bool {
    ranked.iter().any(|e| pos.contains(&e.first_pos()))
}

/// A noun comes next: a capitalised word (German nouns always are; a
/// sentence start ends the clause first), or up to two adjectives or
/// numbers and then one ("das schöne alte Haus").
fn noun_follows(tokens: &[Token], ranked: &[Vec<Rc<Entry>>], i: usize) -> bool {
    let mut at = i;
    for _ in 0..3 {
        let Some(j) = next_in_clause(tokens, at) else {
            return false;
        };
        if is_capitalized(&tokens[j].text) {
            // Formal "Sie" and "Ihr" are capitalised but not nouns.
            return !matches!(tokens[j].text.as_str(), "Sie" | "Ihnen" | "Ihr" | "Ihre" | "Ich");
        }
        if !ADJECTIVE_LIKE.contains(&first_pos(&ranked[j])) && !tokens[j].text.chars().all(|c| c.is_ascii_digit()) {
            return false;
        }
        at = j;
    }
    false
}

/// Re-ranks German words by their neighbours. `ranked` holds each token's
/// entries, best first, as the word-by-word ranking left them; the tokens
/// whose choice changed are given their new best entry and returned.
pub(crate) fn german(tokens: &mut [Token], ranked: &mut [Vec<Rc<Entry>>]) -> Vec<usize> {
    let mut changed = Vec::new();
    if !enabled() {
        return changed;
    }
    for i in 0..tokens.len() {
        if !tokens[i].is_word || ranked[i].len() < 2 || tokens[i].part_of.is_some() {
            continue;
        }
        let r = &ranked[i];
        let det = has_pos(r, DETERMINER);
        let pron = has_pos(r, &["pron"]);
        let verb = has_pos(r, &["verb"]);
        let adj = has_pos(r, &["adj"]);
        let adv = has_pos(r, &["adv"]);
        let lower = tokens[i].text.to_lowercase();
        let moved = if det && (pron || verb) {
            if noun_follows(tokens, ranked, i) {
                promote_spelled(&mut ranked[i], &lower, |e| DETERMINER.contains(&e.first_pos()))
            } else if verb && next_in_clause(tokens, i).is_none() {
                // German puts the infinitive last: "Das kann sein.", "Wir müssen pünktlich sein."
                promote_spelled(&mut ranked[i], &lower, |e| e.first_pos() == "verb")
            } else if pron {
                promote_spelled(&mut ranked[i], &lower, |e| e.first_pos() == "pron")
            } else {
                promote_spelled(&mut ranked[i], &lower, |e| e.first_pos() == "verb")
            }
        } else if adj && adv && tokens[i].text == lower {
            let next = next_in_clause(tokens, i);
            let before_adjective = next.is_some_and(|j| {
                first_pos(&ranked[j]) == "adj" && tokens[j].text.chars().next().is_some_and(char::is_lowercase)
            });
            let after_copula = before_in_clause(tokens, i)
                .first()
                .is_some_and(|j| COPULA.contains(&tokens[*j].text.to_lowercase().as_str()));
            if before_adjective {
                promote_spelled(&mut ranked[i], &lower, |e| e.first_pos() == "adv")
            } else if after_copula && next.is_none() && punctuation_follows(tokens, i) {
                promote_spelled(&mut ranked[i], &lower, |e| e.first_pos() == "adj")
            } else {
                false
            }
        } else {
            false
        };
        if moved {
            apply_entries(&mut tokens[i], &ranked[i]);
            changed.push(i);
        }
    }
    changed
}

/// Punctuation closes the clause right after token `i`. A caption that stops
/// mid-sentence ("und das ist gar") has none, and is not taken as ended.
fn punctuation_follows(tokens: &[Token], i: usize) -> bool {
    tokens[i + 1..]
        .iter()
        .find(|t| !t.text.trim().is_empty())
        .is_some_and(|t| !t.is_word && t.text.chars().any(|c| ".!?;:,…".contains(c)))
}

// ---------------------------------------------------------------- Japanese

/// The text of the word tokens after `i` in the line, up to `chars` characters.
fn following_text(tokens: &[Token], i: usize, chars: usize) -> String {
    tokens[i + 1..]
        .iter()
        .flat_map(|t| t.text.chars())
        .take(chars)
        .collect()
}

fn preceding_text(tokens: &[Token], i: usize, chars: usize) -> String {
    let before: Vec<char> = tokens[..i].iter().flat_map(|t| t.text.chars()).collect();
    before[before.len().saturating_sub(chars)..].iter().collect()
}

fn is_katakana(c: char) -> bool {
    matches!(c, 'ァ'..='ヺ' | 'ー')
}

/// The reading a Japanese homograph has in this line, from the words around
/// it; None to keep the tokeniser's.
pub(crate) fn japanese_reading(tokens: &[Token], i: usize) -> Option<&'static str> {
    let after = following_text(tokens, i, 4);
    let before = preceding_text(tokens, i, 4);
    let next = after.chars().next();
    match tokens[i].text.as_str() {
        "何" => {
            // なん before d-, n- and t- sounds and counters: 何だ, 何で, 何の, 何と, 何人, 何回.
            const NAN: &[&str] = &["だ", "で", "の", "な", "と", "て", "人", "回", "時", "日", "年", "個", "本", "枚", "歳", "度", "分", "週", "月", "番", "倍", "冊", "匹", "杯"];
            Some(if NAN.iter().any(|p| after.starts_with(p)) && !after.starts_with("でも") { "なん" } else { "なに" })
        }
        "生" => {
            // せい: life, as against death; なま: raw, live, draft (生ビール, 生の声).
            if after.starts_with("と死") || after.starts_with("を受") || after.starts_with("を全") || before.ends_with("死と") || before.ends_with("人") || before.ends_with("一") || after.starts_with("きる") {
                Some("せい")
            } else if after.starts_with('の') || after.starts_with("で") || after.starts_with("ビ") || next.is_some_and(is_katakana) || after.starts_with("卵") || after.starts_with("肉") || after.starts_with("魚") || after.starts_with("野菜") || after.starts_with("放送") || after.starts_with("中継") || after.starts_with("演奏") {
                Some("なま")
            } else {
                None
            }
        }
        "一日" => {
            if after.starts_with('中') || after.starts_with("じゅう") {
                Some("いちにち")
            } else if before.ends_with('月') {
                Some("ついたち")
            } else {
                Some("いちにち")
            }
        }
        "人気" => {
            if after.starts_with("のない") || after.starts_with("がない") || after.starts_with("もない") || after.starts_with("のな") || after.starts_with("がな") || after.starts_with("のな") || after.starts_with("がし") || after.starts_with("のし") {
                Some("ひとけ")
            } else {
                Some("にんき")
            }
        }
        "市場" => {
            if ["株", "株式", "金融", "経済", "国際", "国内", "市場経済", "証券", "為替", "労働"].iter().any(|w| before.ends_with(w)) || after.starts_with("経済") || after.starts_with("価格") || after.starts_with("規模") {
                Some("しじょう")
            } else if ["で", "へ", "に行", "に寄", "まで", "から帰"].iter().any(|w| after.starts_with(w)) || before.ends_with("魚") || before.ends_with("朝") {
                // A place one goes to and buys at: the market hall.
                Some("いちば")
            } else {
                None
            }
        }
        // もなか, the sweet, when it is bought, eaten or given; さいちゅう "in the middle of" otherwise.
        "最中" => Some(
            if before.ends_with("菓子の") || ["を買", "を食", "をも", "を贈", "をあ", "が好", "が美味", "がおいし", "を一"].iter().any(|w| after.starts_with(w)) {
                "もなか"
            } else if before.ends_with('の') || after.starts_with('に') || after.starts_with('だ') || after.starts_with('で') {
                "さいちゅう"
            } else {
                "もなか"
            },
        ),
        "大人" => Some("おとな"),
        "今日" => Some("きょう"),
        "明日" => Some("あした"),
        "上手" => Some("じょうず"),
        "下手" => Some("へた"),
        _ => None,
    }
}

/// Re-ranks Japanese homographs by the words around them, and gives the
/// token the reading chosen. Returns the tokens that changed.
pub(crate) fn japanese(tokens: &mut [Token], found: &Found) -> Vec<usize> {
    let mut changed = Vec::new();
    if !enabled() {
        return changed;
    }
    for i in 0..tokens.len() {
        let t = &tokens[i];
        if !t.is_word || t.lemma.as_deref() != Some(t.text.as_str()) {
            continue;
        }
        let Some(reading) = japanese_reading(tokens, i) else { continue };
        if choose_reading(&mut tokens[i], found, |r| r == reading) {
            changed.push(i);
        }
    }
    changed
}

/// Puts first the entry for the token's lemma whose reading `fits`, and
/// shows that reading. False when no entry fits or it was first already.
fn choose_reading(token: &mut Token, found: &Found, fits: impl Fn(&str) -> bool) -> bool {
    let Some(lemma) = token.lemma.clone() else { return false };
    let reading_of = |e: &Entry| e.reading.as_deref().map(to_hiragana).unwrap_or_default();
    // The order the analyser gave, then any other entries of the lemma.
    let mut ranked: Vec<Rc<Entry>> = Vec::new();
    let all = found.get(&lemma);
    for id in token.entry_ids.iter().flatten() {
        if let Some(e) = all.iter().find(|e| e.id == *id) {
            ranked.push(e.clone());
        }
    }
    for e in all.iter() {
        if !ranked.iter().any(|x| x.id == e.id) {
            ranked.push(e.clone());
        }
    }
    let Some(at) = ranked.iter().position(|e| fits(&reading_of(e))) else {
        return false;
    };
    let reading = reading_of(&ranked[at]);
    let same = at == 0 && token.reading.as_deref().map(to_hiragana).as_deref() == Some(reading.as_str());
    if same {
        return false;
    }
    ranked[..=at].rotate_right(1);
    apply_entries(token, &ranked);
    token.lemma = Some(lemma.clone());
    if reading != token.text {
        token.reading = Some(reading.clone());
    }
    token.item_key = Some(item_key(&lemma, ranked[0].reading.as_deref()));
    true
}

/// A reading the source gives for part of a line (furigana: ruby text over
/// its base), in UTF-16 offsets of the line, in hiragana or katakana.
#[derive(Debug, Clone, PartialEq, serde::Serialize, serde::Deserialize)]
pub struct ReadingHint {
    pub start: u32,
    pub end: u32,
    pub reading: String,
}

/// Furigana in the source decides a word's reading (LANG-37): each word
/// starting under a hint takes the entry whose reading begins with the
/// hinted kana, and shows it. Returns the tokens that changed.
pub(crate) fn apply_readings(tokens: &mut [Token], hints: &[ReadingHint], found: &Found) -> Vec<usize> {
    let mut changed = Vec::new();
    for i in 0..tokens.len() {
        let (start, end) = (tokens[i].start, tokens[i].end);
        if !tokens[i].is_word {
            continue;
        }
        // The hints inside this word, in order; the word's reading begins with
        // the first one when the hint starts where the word does.
        let mut inside: Vec<&ReadingHint> = hints.iter().filter(|h| h.start >= start && h.end <= end && h.start < h.end).collect();
        inside.sort_by_key(|h| h.start);
        let Some(first) = inside.first() else { continue };
        if first.start != start {
            continue;
        }
        // Kana between hints is read as written: 食[た]べ物[もの] reads たべもの.
        let units: Vec<u16> = tokens[i].text.encode_utf16().collect();
        let mut prefix = String::new();
        let mut at = start;
        for h in &inside {
            if h.start < at {
                break;
            }
            let gap = &units[(at - start) as usize..(h.start - start) as usize];
            prefix.push_str(&to_hiragana(&String::from_utf16_lossy(gap)));
            prefix.push_str(&to_hiragana(&h.reading));
            at = h.end;
        }
        // A whole uninflected word under its furigana must match exactly;
        // otherwise the reading begins with what the furigana gives.
        let exact = at == end && tokens[i].lemma.as_deref() == Some(tokens[i].text.as_str());
        let fits = |r: &str| if exact { r == prefix } else { r.starts_with(&prefix) };
        if choose_reading(&mut tokens[i], found, fits) {
            changed.push(i);
        } else if at == end && !prefix.is_empty() && tokens[i].reading.as_deref() != Some(prefix.as_str()) && prefix != tokens[i].text {
            // W61 (LANG-64): a name or a reading the dictionary does not
            // have, 美咲 (みさき): the source still says how it is read.
            tokens[i].reading = Some(prefix);
            changed.push(i);
        }
    }
    changed
}

// ----------------------------------------------------------------- Chinese

/// CC-CEDICT readings are numbered pinyin ("de5", "dei3"), lower case.
fn chinese_reading(tokens: &[Token], i: usize) -> Option<&'static str> {
    let prev = tokens[..i].iter().rev().find(|t| t.is_word);
    let prev_text = prev.map_or("", |t| t.text.as_str());
    let prev_pos = prev.and_then(|t| t.pos.as_deref()).unwrap_or("");
    let next = tokens[i + 1..].iter().find(|t| t.is_word || !t.text.trim().is_empty());
    let next_text = next.filter(|t| t.is_word).map_or("", |t| t.text.as_str());
    let ends_clause = next.is_none_or(|t| !t.is_word);
    let numeral = |s: &str| s.chars().last().is_some_and(|c| "一二两三四五六七八九十几每这那哪半0123456789".contains(c));
    match tokens[i].text.as_str() {
        // 得: děi "must" before a verb with nothing before it but a subject; de after a verb or adjective.
        "得" => {
            let subject = prev.is_none() || matches!(prev_text, "我" | "你" | "他" | "她" | "我们" | "你们" | "他们" | "咱们" | "就" | "还" | "也" | "都" | "可" | "又");
            if subject && !next_text.is_empty() && !ends_clause {
                Some("dei3")
            } else {
                Some("de5")
            }
        }
        // 地: de after an adjective or adverb (慢慢地, 认真地); dì as "ground, place" otherwise.
        "地" => {
            let manner = prev_pos == "adj" || prev_pos == "adv" || prev_text.chars().count() >= 2 && prev_text.chars().rev().nth(0) == prev_text.chars().rev().nth(1);
            if manner && !next_text.is_empty() { Some("de5") } else { Some("di4") }
        }
        // 还: huán "give back" before what is returned; hái "still, also" otherwise.
        "还" | "還" => {
            if ["钱", "錢", "书", "書", "给", "給", "回", "清", "债", "債", "我", "你", "他", "她"].iter().any(|w| next_text.starts_with(w)) && !matches!(next_text, "是" | "有" | "要" | "在" | "没") {
                Some("huan2")
            } else {
                Some("hai2")
            }
        }
        // 长: zhǎng "grow" before 大, 高, 得, 了; cháng "long" otherwise.
        "长" | "長" => {
            if ["大", "高", "得", "了", "出", "成", "胖", "满", "滿"].iter().any(|w| next_text.starts_with(w)) {
                Some("zhang3")
            } else {
                Some("chang2")
            }
        }
        // 了: liǎo after 不 or 得 at the end of a clause ("I can't"), le otherwise.
        "了" => {
            let verb_before = tokens[..i].iter().rev().filter(|t| t.is_word).nth(1).is_some();
            if (prev_text.ends_with('不') || prev_text.ends_with('得')) && ends_clause && (prev_text.chars().count() > 1 || verb_before) {
                Some("liao3")
            } else {
                Some("le5")
            }
        }
        // 着: zháo after 睡, 找, 见 (reaching), zhe otherwise.
        "着" | "著" => {
            if ["睡", "找", "见", "見", "猜", "着", "够", "夠"].iter().any(|w| prev_text.ends_with(w)) || next_text.starts_with('急') || next_text.starts_with('火') || next_text.starts_with('凉') {
                Some("zhao2")
            } else {
                Some("zhe5")
            }
        }
        // 只: zhī as a measure word after a number (一只猫), zhǐ "only" otherwise.
        "只" | "隻" => Some(if numeral(prev_text) && !next_text.is_empty() { "zhi1" } else { "zhi3" }),
        // 种: zhòng "plant" before what is planted, zhǒng "kind" otherwise.
        "种" | "種" => Some(if ["地", "花", "树", "樹", "菜", "田", "草"].iter().any(|w| next_text.starts_with(w)) { "zhong4" } else { "zhong3" }),
        // 干: gàn "do" before 什么, 嘛, 活, 吗; gān "dry" otherwise.
        "干" | "幹" if next_text.starts_with('了') && ["已经", "已經", "快", "都", "晒", "曬", "吹", "早就", "还没", "還沒", "没", "沒"].iter().any(|w| prev_text.ends_with(w)) => Some("gan1"),
        "干" | "幹" => Some(if ["什么", "什麼", "嘛", "活", "吗", "嗎", "啥", "完", "得", "了", "过", "過"].iter().any(|w| next_text.starts_with(w)) || ends_clause && !prev_pos.is_empty() && prev_pos != "adv" { "gan4" } else { "gan1" }),
        // 好: hào "be fond of" takes an object; before 起来 or 了 and at the end of a clause it is hǎo.
        "好" if ends_clause || ["起来", "起來", "了", "的", "吗", "嗎", "吧", "不好", "多"].contains(&next_text) => Some("hao3"),
        // 啊 after a sentence is a light sound; alone it is a cry.
        "啊" if ends_clause && prev.is_some() && i > 0 && tokens[i - 1].is_word => Some("a5"),
        // 行: háng as a measure word for lines after a number, xíng otherwise.
        "行" => Some(if numeral(prev_text) { "hang2" } else { "xing2" }),
        // 数: shǔ "count" before 一 or a verb ending, shù "number" otherwise.
        "数" | "數" => Some(if next_text.starts_with('一') || next_text.starts_with('到') || next_text.starts_with('着') || next_text.starts_with('了') { "shu3" } else { "shu4" }),
        _ => None,
    }
}

/// The line's characters as the pack's tables know them: Simplified where the
/// word was found under its Traditional form.
fn chinese_context(tokens: &[Token]) -> Vec<char> {
    let mut out = Vec::new();
    for t in tokens {
        let text: Vec<char> = t.text.chars().collect();
        let lemma: Vec<char> = t.lemma.as_deref().unwrap_or("").chars().collect();
        out.extend(if t.is_word && lemma.len() == text.len() { lemma } else { text });
    }
    out
}

/// W61 (LANG-59): the reading the pack's tables choose for the word at `i`
/// among `readings` (numbered pinyin), or None when the pack has no table for
/// a character the readings differ in. `at` is the word's place in `line`, in
/// characters.
fn reading_by_tables(line: &[char], at: usize, readings: &[String], beside: &[String], found: &Found) -> Option<String> {
    let split: Vec<Vec<&str>> = readings.iter().map(|r| r.split_whitespace().collect()).collect();
    let len = split.first()?.len();
    if split.iter().any(|s| s.len() != len) || at + len > line.len() {
        return None;
    }
    let mut total = vec![0i32; readings.len()];
    for k in 0..len {
        if split.iter().all(|s| s[k] == split[0][k]) {
            continue;
        }
        let table = super::zh_poly::table(line[at + k], found)?;
        let scores = table.scores(line, at + k, if len == 1 { beside } else { &[] });
        let known = |r: &str| table.readings.iter().position(|x| x == r).map(|n| scores[n]);
        // A reading the sentences never showed loses to every one they did.
        let unseen = scores.iter().copied().min().unwrap_or(0) - 64;
        for (t, s) in total.iter_mut().zip(&split) {
            *t += known(s[k]).unwrap_or(unseen);
        }
    }
    let best = (0..total.len()).max_by_key(|n| (total[*n], std::cmp::Reverse(*n)))?;
    Some(readings[best].clone())
}

/// Re-ranks Chinese words with several readings by the words around them:
/// the rules above where they name what stands beside it, otherwise the pack's
/// tables (LANG-59).
/// Returns the tokens that changed.
pub(crate) fn chinese(tokens: &mut [Token], found: &Found) -> Vec<usize> {
    let mut changed = Vec::new();
    if !enabled() {
        return changed;
    }
    let line = chinese_context(tokens);
    let mut at = 0;
    for i in 0..tokens.len() {
        let here = at;
        let text = tokens[i].text.clone();
        let chars = text.chars().count();
        at += chars;
        if !tokens[i].is_word {
            continue;
        }
        let mut ranked: Vec<Rc<Entry>> = Vec::new();
        let all = found.get(&text);
        for id in tokens[i].entry_ids.iter().flatten() {
            if let Some(e) = all.iter().find(|e| e.id == *id) {
                ranked.push(e.clone());
            }
        }
        // Surnames and other names (capitalised) are not readings to choose.
        let mut readings: Vec<String> = Vec::new();
        for e in &ranked {
            if let Some(r) = e.reading.as_deref()
                && !r.starts_with(|c: char| c.is_ascii_uppercase())
                && !readings.iter().any(|x| x == r)
            {
                readings.push(r.to_owned());
            }
        }
        if readings.len() < 2 {
            continue;
        }
        let word = |j: Option<usize>| {
            let t = tokens.get(j?)?;
            Some((t.text.as_str(), t.is_word && super::zh_poly::is_verb(found.get(&t.text).iter().map(|e| &**e))))
        };
        let beside = super::zh_poly::beside([word(i.checked_sub(2)), word(i.checked_sub(1)), word(Some(i + 1)), word(Some(i + 2))]);
        let rule = || (chars == 1).then(|| chinese_reading(tokens, i)).flatten().map(str::to_owned);
        // The particles 得, 地, 了 and 着 follow from the grammar around them. Of the other rules, the
        // half that names its neighbours (还 before 钱, 种 before 树) is surer than the tables; the
        // other half only says what is usual, which the tables know better.
        let after_verb = i > 0 && word(Some(i - 1)).is_some_and(|(_, verb)| verb);
        let ruled = match text.as_str() {
            "过" | "過" if after_verb => Some("guo5".to_owned()),
            _ => rule(),
        };
        let sure = match text.as_str() {
            "得" | "地" | "了" | "着" | "著" => true,
            "干" | "幹" => ruled.as_deref() == Some("gan1") && tokens.get(i + 1).is_some_and(|t| t.text.starts_with('了')),
            "好" | "啊" => ruled.is_some(),
            // 说过, 看过: "have ever", light after its verb.
            "过" | "過" => ruled.is_some(),
            _ => ruled.as_deref().is_some_and(|r| matches!(r, "huan2" | "zhang3" | "zhi1" | "zhong4" | "hang2" | "shu3")),
        };
        let want = if sure {
            ruled
        } else {
            reading_by_tables(&line, here, &readings, &beside, found).or(ruled)
        };
        let Some(want) = want else { continue };
        if promote(&mut ranked, |e| e.reading.as_deref().is_some_and(|r| r == want)) {
            let key = tokens[i].item_key.clone();
            apply_entries(&mut tokens[i], &ranked);
            if let Some(r) = ranked[0].reading.as_deref() {
                tokens[i].reading = Some(super::zh::pinyin_marks(r));
            }
            tokens[i].item_key = key;
            changed.push(i);
        }
    }
    changed
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::dict::{MemoryDictionary, Sense};

    fn entry(id: u32, headword: &str, reading: Option<&str>, pos: &str, gloss: &str) -> Entry {
        Entry {
            id,
            headword: headword.into(),
            reading: reading.map(str::to_owned),
            pos: vec![pos.into()],
            senses: vec![Sense { glosses: vec![gloss.into()], tags: None }],
            keys: vec![headword.into()],
            ..Default::default()
        }
    }

    fn words(line: &str) -> Vec<Token> {
        // Words and the spaces and punctuation between them.
        let mut out = Vec::new();
        let mut start = 0u32;
        let mut word = String::new();
        let flush = |word: &mut String, out: &mut Vec<Token>, start: &mut u32| {
            if !word.is_empty() {
                let t = Token::new(word, *start, true);
                *start = t.end;
                out.push(t);
                word.clear();
            }
        };
        for c in line.chars() {
            if c.is_alphanumeric() {
                word.push(c);
            } else {
                flush(&mut word, &mut out, &mut start);
                let t = Token::new(&c.to_string(), start, false);
                start = t.end;
                out.push(t);
            }
        }
        flush(&mut word, &mut out, &mut start);
        out
    }

    /// German: each word's entries as given, the article or determiner first
    /// as the word-by-word ranking leaves "das" and "sein".
    fn german_line(line: &str, dict: &[(&str, Vec<Entry>)]) -> Vec<Token> {
        let mut tokens = words(line);
        let mut ranked: Vec<Vec<Rc<Entry>>> = tokens
            .iter()
            .map(|t| {
                dict.iter()
                    .find(|(w, _)| *w == t.text.to_lowercase() || *w == t.text)
                    .map(|(_, e)| e.iter().cloned().map(Rc::new).collect())
                    .unwrap_or_default()
            })
            .collect();
        for (t, r) in tokens.iter_mut().zip(&ranked) {
            apply_entries(t, r);
        }
        german(&mut tokens, &mut ranked);
        tokens
    }

    fn german_dict() -> Vec<(&'static str, Vec<Entry>)> {
        vec![
            ("das", vec![entry(1, "das", None, "article", "the"), entry(2, "das", None, "pron", "that")]),
            // As in the German pack: the possessive is listed both as determiner and as pronoun.
            ("sein", vec![entry(3, "sein", None, "det", "his"), entry(12, "sein", None, "pron", "his (one)"), entry(4, "sein", None, "verb", "to be")]),
            ("ganz", vec![entry(5, "ganz", None, "adj", "whole"), entry(6, "ganz", None, "adv", "quite")]),
            ("gar", vec![entry(7, "gar", None, "adv", "at all"), entry(8, "gar", None, "adj", "cooked")]),
            ("gut", vec![entry(9, "gut", None, "adj", "good")]),
            ("schöne", vec![entry(10, "schön", None, "adj", "beautiful")]),
            ("ist", vec![entry(11, "sein", None, "verb", "to be")]),
        ]
    }

    fn pos_of<'a>(tokens: &'a [Token], word: &str, nth: usize) -> &'a str {
        tokens.iter().filter(|t| t.text == word).nth(nth).and_then(|t| t.pos.as_deref()).unwrap_or("")
    }

    #[test]
    fn das_is_an_article_before_a_noun_and_a_pronoun_otherwise() {
        let d = german_dict();
        assert_eq!(pos_of(&german_line("Das stimmt.", &d), "Das", 0), "pron");
        assert_eq!(pos_of(&german_line("Ich habe das Buch.", &d), "das", 0), "article");
        assert_eq!(pos_of(&german_line("Ich habe das schöne Buch.", &d), "das", 0), "article");
        let line = german_line("Das Buch, das ich lese.", &d);
        assert_eq!(pos_of(&line, "Das", 0), "article");
        assert_eq!(pos_of(&line, "das", 0), "pron");
        assert_eq!(pos_of(&german_line("Ich weiß das.", &d), "das", 0), "pron");
    }

    #[test]
    fn the_article_keeps_its_own_spelling() {
        // The pack lists "das" also as a form of "der"; the article read is "das" itself.
        let d = vec![("das", vec![entry(13, "der", None, "article", "the"), entry(2, "das", None, "pron", "that"), entry(1, "das", None, "article", "the")])];
        let line = german_line("Das Wetter", &d);
        let t = line.iter().find(|t| t.text == "Das").unwrap();
        assert_eq!((t.pos.as_deref(), t.lemma.as_deref()), (Some("article"), Some("das")));
    }

    #[test]
    fn sein_is_a_possessive_before_a_noun_and_the_verb_otherwise() {
        let d = german_dict();
        assert_eq!(pos_of(&german_line("Er sucht sein Auto.", &d), "sein", 0), "det");
        assert_eq!(pos_of(&german_line("Das kann sein.", &d), "sein", 0), "verb");
        assert_eq!(pos_of(&german_line("Es muss sein, sagt er.", &d), "sein", 0), "verb");
        assert_eq!(pos_of(&german_line("Wir müssen pünktlich sein.", &d), "sein", 0), "verb");
        // Formal "Sie" is no noun.
        assert_eq!(pos_of(&german_line("Wird das Sie stören?", &d), "das", 0), "pron");
    }

    #[test]
    fn a_bare_adjective_or_adverb_is_read_by_its_neighbours() {
        let d = german_dict();
        assert_eq!(pos_of(&german_line("Das ist ganz gut.", &d), "ganz", 0), "adv");
        assert_eq!(pos_of(&german_line("Das Fleisch ist gar.", &d), "gar", 0), "adj");
        assert_eq!(pos_of(&german_line("Das weiß ich gar nicht.", &d), "gar", 0), "adv");
    }

    #[test]
    fn switched_off_it_changes_nothing() {
        let d = german_dict();
        let line = without_tagger(|| german_line("Das stimmt.", &d));
        assert_eq!(pos_of(&line, "Das", 0), "article");
    }

    fn ja_tokens(parts: &[(&str, bool)]) -> Vec<Token> {
        let mut out = Vec::new();
        let mut start = 0;
        for (text, word) in parts {
            let mut t = Token::new(text, start, *word);
            if *word {
                t.lemma = Some(text.to_string());
            }
            start = t.end;
            out.push(t);
        }
        out
    }

    #[test]
    fn japanese_homographs_take_their_reading_from_context() {
        let reading = |parts: &[(&str, bool)], i| japanese_reading(&ja_tokens(parts), i);
        assert_eq!(reading(&[("生", true), ("ビール", true), ("を", true), ("飲む", true)], 0), Some("なま"));
        assert_eq!(reading(&[("生", true), ("の", true), ("声", true)], 0), Some("なま"));
        assert_eq!(reading(&[("生", true), ("と", true), ("死", true)], 0), Some("せい"));
        assert_eq!(reading(&[("生", true), ("を", true), ("受け", true), ("た", true)], 0), Some("せい"));
        assert_eq!(reading(&[("生", true)], 0), None);
        assert_eq!(reading(&[("何", true), ("だ", true)], 0), Some("なん"));
        assert_eq!(reading(&[("何", true), ("人", true)], 0), Some("なん"));
        assert_eq!(reading(&[("何", true), ("を", true)], 0), Some("なに"));
        assert_eq!(reading(&[("何", true), ("でも", true)], 0), Some("なに"));
        assert_eq!(reading(&[("四月", true), ("一日", true)], 1), Some("ついたち"));
        assert_eq!(reading(&[("一日", true), ("中", true)], 0), Some("いちにち"));
        assert_eq!(reading(&[("人気", true), ("の", true), ("ない", true), ("道", true)], 0), Some("ひとけ"));
        assert_eq!(reading(&[("人気", true), ("が", true), ("ある", true)], 0), Some("にんき"));
        assert_eq!(reading(&[("朝", true), ("、", false), ("市場", true), ("で", true), ("魚", true)], 2), Some("いちば"));
        assert_eq!(reading(&[("株式", true), ("市場", true), ("が", true)], 1), Some("しじょう"));
        assert_eq!(reading(&[("和菓子", true), ("の", true), ("最中", true), ("を", true), ("買っ", true)], 2), Some("もなか"));
        assert_eq!(reading(&[("会議", true), ("の", true), ("最中", true), ("に", true)], 2), Some("さいちゅう"));
    }

    fn ja_dict() -> MemoryDictionary {
        MemoryDictionary::new(vec![
            entry(1, "生", Some("なま"), "noun", "raw"),
            entry(2, "生", Some("せい"), "noun", "life"),
            entry(3, "生", Some("き"), "noun", "pure"),
        ])
    }

    #[test]
    fn a_rule_or_furigana_puts_the_entry_with_that_reading_first() {
        let dict = ja_dict();
        let found = Found::new(&dict);
        let mut tokens = ja_tokens(&[("生", true), ("と", true), ("死", true)]);
        tokens[0].entry_ids = Some(vec![1, 2, 3]);
        tokens[0].reading = Some("なま".into());
        assert_eq!(japanese(&mut tokens, &found), vec![0]);
        assert_eq!(tokens[0].reading.as_deref(), Some("せい"));
        assert_eq!(tokens[0].entry_ids.as_deref(), Some(&[2, 1, 3][..]));
        assert_eq!(tokens[0].item_key.as_deref(), Some("生|せい"));

        // Furigana: 生 read き.
        let mut tokens = ja_tokens(&[("生", true), ("の", true), ("まま", true)]);
        tokens[0].entry_ids = Some(vec![1, 2, 3]);
        let hints = [ReadingHint { start: 0, end: 1, reading: "キ".into() }];
        assert_eq!(apply_readings(&mut tokens, &hints, &found), vec![0]);
        assert_eq!(tokens[0].reading.as_deref(), Some("き"));
        assert_eq!(tokens[0].entry_ids.as_deref(), Some(&[3, 1, 2][..]));
        // A hint that does not start at the word leaves it alone.
        let mut tokens = ja_tokens(&[("生", true), ("の", true)]);
        tokens[0].entry_ids = Some(vec![1, 2, 3]);
        assert!(apply_readings(&mut tokens, &[ReadingHint { start: 1, end: 2, reading: "の".into() }], &found).is_empty());
    }

    #[test]
    fn chinese_characters_with_several_readings_follow_their_neighbours() {
        let zh = |parts: &[(&str, bool)], i| {
            let mut tokens = ja_tokens(parts);
            for t in &mut tokens {
                t.lemma = None;
            }
            chinese_reading(&tokens, i)
        };
        assert_eq!(zh(&[("他", true), ("跑", true), ("得", true), ("很", true), ("快", true)], 2), Some("de5"));
        assert_eq!(zh(&[("我", true), ("得", true), ("走", true), ("了", true)], 1), Some("dei3"));
        assert_eq!(zh(&[("我", true), ("得", true), ("走", true), ("了", true)], 3), Some("le5"));
        assert_eq!(zh(&[("我", true), ("受不", true), ("了", true), ("。", false)], 2), Some("liao3"));
        assert_eq!(zh(&[("慢慢", true), ("地", true), ("走", true)], 1), Some("de5"));
        assert_eq!(zh(&[("地", true), ("上", true)], 0), Some("di4"));
        assert_eq!(zh(&[("我", true), ("还", true), ("是", true)], 1), Some("hai2"));
        assert_eq!(zh(&[("还", true), ("钱", true)], 0), Some("huan2"));
        assert_eq!(zh(&[("孩子", true), ("长", true), ("大", true), ("了", true)], 1), Some("zhang3"));
        assert_eq!(zh(&[("很", true), ("长", true)], 1), Some("chang2"));
        assert_eq!(zh(&[("睡", true), ("着", true), ("了", true)], 1), Some("zhao2"));
        assert_eq!(zh(&[("看", true), ("着", true), ("我", true)], 1), Some("zhe5"));
        assert_eq!(zh(&[("一", true), ("只", true), ("猫", true)], 1), Some("zhi1"));
        assert_eq!(zh(&[("只", true), ("有", true)], 0), Some("zhi3"));
        assert_eq!(zh(&[("你", true), ("干", true), ("什么", true)], 1), Some("gan4"));
        assert_eq!(zh(&[("我", true), ("做", true), ("不", true), ("了", true), ("。", false)], 3), Some("liao3"));
        assert_eq!(zh(&[("衣服", true), ("已经", true), ("干", true), ("了", true)], 2), Some("gan1"));
        assert_eq!(zh(&[("我", true), ("干", true), ("了", true), ("三", true), ("天", true)], 1), Some("gan4"));
    }
}
