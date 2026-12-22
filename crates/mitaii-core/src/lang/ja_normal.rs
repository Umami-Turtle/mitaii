//! Japanese written another way than the dictionary writes it (LANG-41): the
//! line is read in its ordinary spelling, and every word keeps the text it
//! has on screen.
//!
//! - **Width**: half-width katakana (`ｶﾞｯｺｳ` → `ガッコウ`).
//! - **Iteration marks**: `こゝろ` → `こころ`, `たゞ` → `ただ`, `バナヽ`.
//!   `々` stays: the tokeniser and the dictionary know it.
//! - **Old kana**: `ゐ ゑ` → `い え`, `言ふ` → `言う`, `思ひます` →
//!   `思います`, `言つて` → `言って`, `でせう` → `でしょう`.
//! - **Old characters**: `國 學 會` → `国 学 会`, and the variants names use
//!   (`髙 﨑`).
//! - **Drawn-out speech**: `すごーい`, `すっごい`, `おにーちゃん`, `ねぇ`,
//!   `ながーーい`; only where the plain spelling makes a dictionary word and
//!   the text as written does not (`えーと` and `でっかい` are words).
//! - **Swallowed syllables**: `気にすんな` → `するな`, `分かんない` →
//!   `分からない`.
//! - **Stammering**: `だ、だめ`, `わ…私`: the broken-off start belongs to the
//!   word that follows.
//!
//! [`plain`] gives the ordinary spelling with where each of its characters
//! stands in the line; [`restore`] puts the line's own text back on the words.

use super::ja::{match_deinflected, to_hiragana};
use super::{Token, Written};
use crate::dict::Found;
use crate::text::utf16_len;
use std::collections::HashMap;
use std::sync::OnceLock;
use unicode_script::{Script, UnicodeScript};

/// Old characters and the ones used since 1946, and a few variants names are
/// written with. Pairs, old first.
const OLD_KANJI: &str = "亞亜惡悪壓圧圍囲爲為醫医壹壱稻稲飮飲隱隠營営榮栄衞衛驛駅悅悦閱閲圓円緣縁艷艶鹽塩奧奥應応橫横歐欧毆殴黃黄溫温穩穏假仮價価畫画會会壞壊懷懐繪絵擴拡殼殻覺覚學学嶽岳樂楽勸勧卷巻寬寛歡歓罐缶觀観關関陷陥巖巌顏顔歸帰氣気龜亀僞偽戲戯犧犠舊旧擧挙據拠虛虚峽峡挾挟敎教强強狹狭鄕郷曉暁區区驅駆勳勲薰薫徑径惠恵揭掲攜携溪渓經経繼継莖茎螢蛍輕軽鷄鶏藝芸擊撃缺欠儉倹劍剣圈圏檢検權権獻献縣県硏研險険顯顕驗験嚴厳效効廣広恆恒鑛鉱號号國国黑黒濟済碎砕齋斎劑剤櫻桜册冊雜雑參参慘惨棧桟蠶蚕贊賛殘残絲糸齒歯兒児辭辞濕湿實実舍舎寫写釋釈壽寿收収從従澁渋獸獣縱縦肅粛處処敍叙奬奨將将燒焼稱称證証乘乗剩剰壤壌孃嬢條条淨浄疊畳穰穣讓譲釀醸囑嘱觸触寢寝愼慎眞真盡尽圖図粹粋醉酔隨随髓髄數数樞枢聲声靜静齊斉攝摂竊窃專専戰戦淺浅潛潜纖繊踐践錢銭禪禅雙双壯壮搜捜插挿爭争窗窓總総聰聡莊荘裝装騷騒增増藏蔵臟臓卽即屬属續続墮堕體体對対帶帯滯滞臺台瀧滝擇択澤沢單単擔担膽胆團団彈弾斷断癡痴遲遅晝昼蟲虫鑄鋳廳庁聽聴鎭鎮遞逓鐵鉄轉転點点傳伝黨党盜盗燈灯當当鬪闘德徳獨独讀読屆届繩縄貳弐惱悩腦脳霸覇廢廃拜拝賣売麥麦發発髮髪拔抜蠻蛮祕秘濱浜拂払佛仏竝並變変邊辺辨弁辯弁瓣弁舖舗穗穂寶宝豐豊沒没飜翻萬万滿満默黙彌弥藥薬譯訳餘余與与譽誉搖揺樣様謠謡遙遥來来賴頼亂乱覽覧兩両獵猟綠緑壘塁勵励禮礼隸隷靈霊齡齢戀恋爐炉勞労樓楼祿禄錄録灣湾靑青淸清髙高﨑崎濵浜";

fn modern(c: char) -> Option<char> {
    if c.script() != Script::Han {
        return None;
    }
    static PAIRS: OnceLock<HashMap<char, char>> = OnceLock::new();
    let pairs = PAIRS.get_or_init(|| {
        let all: Vec<char> = OLD_KANJI.chars().collect();
        all.chunks_exact(2).map(|p| (p[0], p[1])).collect()
    });
    pairs.get(&c).copied()
}

/// A line in its ordinary spelling, with where each character stands in the
/// line as written.
#[derive(Debug, Clone, PartialEq)]
pub(super) struct Plain {
    chars: Vec<Unit>,
    /// Broken-off word starts: (character index, how many characters).
    stammers: Vec<(usize, usize)>,
}

#[derive(Debug, Clone, PartialEq)]
struct Unit {
    c: char,
    /// UTF-16 offsets into the line as written.
    start: u32,
    end: u32,
    /// Why it differs from what is written; None when it does not.
    kind: Option<&'static str>,
}

const WIDTH: &str = "width";
const REPEAT: &str = "repeat";
const OLD: &str = "oldSpelling";
const DRAWN: &str = "drawn";
const CASUAL: &str = "casual";
const STAMMER: &str = "stammer";

fn is_hiragana(c: char) -> bool {
    ('ぁ'..='ゖ').contains(&c)
}

fn is_kana(c: char) -> bool {
    is_hiragana(c) || ('ァ'..='ヺ').contains(&c)
}

fn is_kanji(c: char) -> bool {
    c.script() == Script::Han || c == '々'
}

/// Half-width katakana and its marks, in the order of the Unicode block.
fn wide(c: char) -> Option<char> {
    const WIDE: &str = "。「」、・ヲァィゥェォャュョッーアイウエオカキクケコサシスセソタチツテトナニヌネノハヒフヘホマミムメモヤユヨラリルレロワン";
    let n = (c as u32).checked_sub(0xff61)?;
    WIDE.chars().nth(n as usize)
}

/// The kana with a voicing mark (`sound` true for ゛, false for ゜).
fn voiced(c: char, sound: bool) -> Option<char> {
    let step = u32::from(sound) + 2 * u32::from(!sound);
    let base = to_hiragana(&c.to_string()).chars().next()?;
    let ok = if sound { "かきくけこさしすせそたちつてとはひふへほ".contains(base) } else { "はひふへほ".contains(base) };
    if c == 'ウ' && sound {
        return Some('ヴ');
    }
    ok.then(|| char::from_u32(c as u32 + step)).flatten()
}

/// The vowel a kana ends in, as a hiragana letter.
fn vowel(c: char) -> Option<char> {
    let c = to_hiragana(&c.to_string()).chars().next()?;
    const ROWS: [(char, &str); 5] = [
        ('あ', "あかさたなはまやらわがざだばぱぁゃゎ"),
        ('い', "いきしちにひみりぎじぢびぴぃ"),
        ('う', "うくすつぬふむゆるぐずづぶぷぅゅ"),
        ('え', "えけせてねへめれげぜでべぺぇ"),
        ('お', "おこそとのほもよろをごぞどぼぽぉょ"),
    ];
    ROWS.iter().find(|(_, row)| row.contains(c)).map(|(v, _)| *v)
}

/// The line in its ordinary spelling, or None when it already is.
pub(super) fn plain(line: &str, found: &Found) -> Option<Plain> {
    let mut at = 0;
    let mut units: Vec<Unit> = Vec::with_capacity(line.chars().count());
    for c in line.chars() {
        let end = at + c.len_utf16() as u32;
        units.push(Unit { c, start: at, end, kind: None });
        at = end;
    }
    widths(&mut units);
    marks(&mut units);
    old_spelling(&mut units, found);
    rough(&mut units, found);
    swallowed(&mut units, found);
    drawn_out(&mut units, found);
    let stammers = stammers(&units);
    (!stammers.is_empty() || units.iter().any(|u| u.kind.is_some())).then_some(Plain { chars: units, stammers })
}

fn widths(units: &mut Vec<Unit>) {
    let mut i = 0;
    while i < units.len() {
        let mark = matches!(units[i].c, 'ﾞ' | 'ﾟ');
        if mark && i > 0 && units[i - 1].kind == Some(WIDTH) {
            if let Some(c) = voiced(units[i - 1].c, units[i].c == 'ﾞ') {
                units[i - 1].c = c;
                units[i - 1].end = units[i].end;
                units.remove(i);
                continue;
            }
        }
        if let Some(c) = wide(units[i].c) {
            units[i].c = c;
            units[i].kind = Some(WIDTH);
        }
        i += 1;
    }
}

fn marks(units: &mut [Unit]) {
    for i in 1..units.len() {
        let before = units[i - 1].c;
        let c = match units[i].c {
            'ゝ' | 'ヽ' if is_kana(before) => Some(before),
            'ゞ' | 'ヾ' if is_kana(before) => voiced(before, true).or(Some(before)),
            _ => None,
        };
        if let Some(c) = c {
            units[i].c = c;
            units[i].kind = Some(REPEAT);
        }
    }
}

fn old_spelling(units: &mut Vec<Unit>, found: &Found) {
    // でせう, ませう: two letters for しょう, which has three.
    for i in (1..units.len().saturating_sub(1)).rev() {
        if units[i].c == 'せ' && units[i + 1].c == 'う' && matches!(units[i - 1].c, 'で' | 'ま') {
            let after = units[i + 1].start;
            units[i].c = 'し';
            units[i].kind = Some(OLD);
            units.insert(i + 1, Unit { c: 'ょ', start: after, end: after, kind: Some(OLD) });
        }
    }
    let set = |u: &mut Unit, c: char| {
        u.c = c;
        u.kind = Some(OLD);
    };
    for u in units.iter_mut() {
        let new = match u.c {
            'ゐ' => Some('い'),
            'ゑ' => Some('え'),
            'ヰ' => Some('イ'),
            'ヱ' => Some('エ'),
            c => modern(c),
        };
        if let Some(c) = new {
            set(u, c);
        }
    }
    let godan = |kanji: char, ending: char| found.get(&format!("{kanji}{ending}")).iter().any(|e| e.first_pos() == "verb");
    for i in 0..units.len() {
        let near: Vec<char> = (-2..=2).map(|d| i.checked_add_signed(d).and_then(|j| units.get(j)).map_or('\u{0}', |u| u.c)).collect();
        let at = |d: isize| near[(d + 2) as usize];
        let (before, here, next, after) = (at(-1), at(0), at(1), at(2));
        // 言ふ, 言ひます, 言はない, 言へば: は行 verbs, whose ふ is う today.
        if is_kanji(before) && "はひふへ".contains(here) && !found.has(&format!("{before}{here}")) && godan(before, 'う') {
            let new = match here {
                'ふ' => Some('う'),
                'ひ' if "またなつてし".contains(next) && next != '\u{0}' => Some('い'),
                'は' if (next == 'な' && "いかくけ".contains(after)) || matches!(next, 'ず' | 'ぬ' | 'れ' | 'せ') => Some('わ'),
                'へ' if matches!(next, 'ば' | 'る' | 'た' | 'て') => Some('え'),
                _ => None,
            };
            if let Some(c) = new {
                set(&mut units[i], c);
                continue;
            }
        }
        // 言つた, 待つて: the small っ was written large.
        if is_kanji(before) && here == 'つ' && matches!(next, 'た' | 'て') && after != 'つ' && ['う', 'つ', 'る'].iter().any(|e| godan(before, *e)) && !found.has(&format!("{before}つ{next}")) {
            set(&mut units[i], 'っ');
        }
        // だらう, やうな, いふ.
        if here == 'ら' && next == 'う' && before == 'だ' {
            set(&mut units[i], 'ろ');
        } else if here == 'や' && next == 'う' && matches!(after, 'な' | 'に' | 'だ') && before != 'は' && before != 'ち' {
            set(&mut units[i], 'よ');
        } else if here == 'ふ' && before == 'い' && !is_kana(at(-2)) {
            set(&mut units[i], 'う');
        }
    }
}

/// The text of `units[from..to]`.
fn text(units: &[Unit]) -> String {
    units.iter().map(|u| u.c).collect()
}

/// The length of the longest dictionary word, inflected or not, that starts
/// at `from` and reaches past `through`, in characters; 0 when there is none.
fn word_over(chars: &[char], from: usize, through: usize, found: &Found) -> usize {
    let longest = (from + 9).min(chars.len());
    (through + 1..=longest)
        .rev()
        .find(|&to| {
            let s: String = chars[from..to].iter().collect();
            to - from >= 2 && match_deinflected(&s, found).is_some_and(|m| m.reasons.len() <= 3)
        })
        .map_or(0, |to| to - from)
}

/// The best word around position `at` of `chars`: (length, start).
fn best_around(chars: &[char], at: usize, found: &Found) -> usize {
    let first = (0..at)
        .rev()
        .take(5)
        .take_while(|&j| is_kana(chars[j]) || is_kanji(chars[j]) || chars[j] == 'ー')
        .last()
        .unwrap_or(at);
    (first..=at).map(|from| word_over(chars, from, at, found)).max().unwrap_or(0)
}

/// うるせえ, やべぇ, 痛え, いけねえ: -ai and -oi said as a long e, as men and
/// tough characters do; ちげえ for 違う; わかんねえ for わかんない.
fn rough(units: &mut Vec<Unit>, found: &Found) {
    const ROWS: &[(char, &str)] = &[('せ', "さす"), ('げ', "ごが"), ('べ', "ば"), ('て', "たと"), ('ね', "な"), ('め', "ま"), ('け', "かこ"), ('れ', "らろ"), ('ぜ', "ざず"), ('ぺ', "ぱ")];
    let adjective = |word: &str| found.get(word).iter().any(|e| e.first_pos() == "adj" && (e.is_common() || e.freq.is_some_and(|f| f < 60_000)));
    for i in 1..units.len() {
        if !matches!(units[i].c, 'え' | 'ぇ' | 'ー') || units[i - 1].kind.is_some() {
            continue;
        }
        let before = units[i - 1].c;
        let set = |u: &mut Unit, c: char| {
            u.c = c;
            u.kind = Some(CASUAL);
        };
        let first = (0..i - 1).rev().take(4).take_while(|&j| is_hiragana(units[j].c) || is_kanji(units[j].c)).last();
        // 痛え, but not 考え or 甘える.
        if is_kanji(before) && units[i].c != 'ー' && adjective(&format!("{before}い")) && !found.has(&format!("{before}える")) {
            set(&mut units[i], 'い');
            continue;
        }
        if before == 'げ' && i >= 2 && units[i - 2].c == 'ち' && (i < 3 || !is_hiragana(units[i - 3].c)) {
            set(&mut units[i - 1], 'が');
            set(&mut units[i], 'う');
            continue;
        }
        // わかんねえ: the ん is dealt with in `swallowed`.
        if before == 'ね' && i >= 3 && units[i - 2].c == 'ん' && is_hiragana(units[i - 3].c) {
            set(&mut units[i - 1], 'な');
            set(&mut units[i], 'い');
            continue;
        }
        let Some((_, plain)) = ROWS.iter().find(|(e, _)| *e == before) else { continue };
        let Some(first) = first else { continue };
        let found_as = plain.chars().find(|c| (first..i - 1).any(|from| adjective(&format!("{}{c}い", text(&units[from..i - 1])))));
        if let Some(c) = found_as {
            set(&mut units[i - 1], c);
            set(&mut units[i], 'い');
        }
    }
}

/// 気にすんな, 分かんない, 信じらんない: ん for る, ら or れ.
fn swallowed(units: &mut [Unit], found: &Found) {
    for i in 1..units.len() {
        if units[i].c != 'ん' || units[i].kind.is_some() {
            continue;
        }
        let rest: String = units[i + 1..].iter().take(3).map(|u| u.c).collect();
        let first = (0..i).rev().take(4).take_while(|&j| is_hiragana(units[j].c) || is_kanji(units[j].c)).last().unwrap_or(i);
        let stem_verb = |ending: &str| {
            (first..i).any(|from| {
                let s = text(&units[from..i]) + ending;
                s.chars().count() >= 2 && found.get(&s).iter().any(|e| e.first_pos() == "verb")
            })
        };
        let as_written = |ending: &str| (first..=i).any(|from| i - from >= 1 && found.has(&(text(&units[from..=i]) + ending)));
        let new = if ["ない", "ねえ", "ねぇ", "なか", "なく"].iter().any(|e| rest.starts_with(e)) {
            if as_written("ない") {
                None // つまんない is a word
            } else if stem_verb("る") {
                Some('ら')
            } else if i >= 1 && units[i - 1].c == 'ら' && {
                let s: String = text(&units[first..i - 1]) + "る";
                found.get(&s).iter().any(|e| e.first_pos() == "verb")
            } {
                Some('れ')
            } else {
                None
            }
        } else if rest.starts_with('な') && rest.chars().nth(1).is_none_or(|c| !is_hiragana(c) || matches!(c, 'よ' | 'っ')) && !"そこあどみ".contains(units[i - 1].c) {
            stem_verb("る").then_some('る')
        } else {
            None
        };
        if let Some(c) = new {
            units[i].c = c;
            units[i].kind = Some(CASUAL);
        }
    }
}

/// Lengthened vowels and doubled consonants said for effect.
fn drawn_out(units: &mut Vec<Unit>, found: &Found) {
    let mut i = 1;
    while i < units.len() {
        let c = units[i].c;
        let before = units[i - 1].c;
        let long = matches!(c, 'ー' | '〜' | '～');
        let small = matches!(c, 'ぁ' | 'ぃ' | 'ぅ' | 'ぇ' | 'ぉ');
        let doubled = c == 'っ' && units.get(i + 1).is_some_and(|n| "がぎぐげござじずぜぞだぢでどばびぶべぼらりるれろなにぬねのまみむめもわ".contains(n.c));
        // やだっ！ すごいっ！: the voice cut short at the end.
        let cut = c == 'っ' && units.get(i + 1).is_none_or(|n| !is_kana(n.c) && !is_kanji(n.c));
        let vowels = is_hiragana(c) && c == before && vowel(c) == Some(c) && units.get(i + 1).is_some_and(|n| n.c == c);
        if !(long || small || doubled || cut || vowels) || !(is_hiragana(before) || is_kanji(before) || (long && before == c)) {
            i += 1;
            continue;
        }
        // The whole run: ーーー, ぇぇ.
        let end = (i..units.len()).find(|&j| units[j].c != c).unwrap_or(units.len());
        let line: Vec<char> = units.iter().map(|u| u.c).collect();
        let with = |middle: &[char]| -> Vec<char> { line[..i].iter().chain(middle).chain(&line[end..]).copied().collect() };
        // As written first: えーと, ねー, でっかい, ふぁん.
        let mut best: (usize, Option<Vec<char>>) = (best_around(&line, i.min(line.len() - 1), found), None);
        if long && best.0 == 0 {
            best.0 = best_around(&with(&['ー']), i, found);
            if best.0 > 0 {
                best.1 = Some(vec!['ー']);
            }
        }
        let own = vowel(before);
        let mut options: Vec<Vec<char>> = Vec::new();
        if let Some(v) = own.filter(|_| !doubled && !cut) {
            options.push(vec![v]);
            // おねーちゃん is おねえちゃん, but せんせー is せんせい.
            match v {
                'え' => options.push(vec!['い']),
                'お' => options.push(vec!['う']),
                _ => {}
            }
        }
        options.push(Vec::new());
        // すっごーい, やったー and おにーちゃん are listed as they are written, but as spellings of
        // the plain word, which the tokeniser knows.
        let tail = units.get(end).is_none_or(|n| n.c == 'っ' || !is_kana(n.c) && !is_kanji(n.c));
        let mut even = long && (best.0 >= 4 || best.0 == 3 && tail);
        for option in options {
            let line = with(&option);
            // A dropped sound leaves the word around the letter before it.
            let at = if option.is_empty() { i - 1 } else { i };
            // すっごーい: the word shows only when what follows is dropped too.
            let rest: Vec<char> = line.iter().enumerate().filter(|(n, c)| *n <= at || !matches!(c, 'ー' | '〜' | '～')).map(|(_, c)| *c).collect();
            let around = best_around(&line, at, found).max(best_around(&rest, at, found));
            let covered = around + usize::from(option.is_empty() && around > 0);
            if covered > best.0 || even && covered == best.0 {
                even = false;
                best = (covered, Some(option));
            }
        }
        match best.1 {
            Some(option) => {
                let (start, stop) = (units[i].start, units[end - 1].end);
                let new: Vec<Unit> = option.iter().map(|c| Unit { c: *c, start, end: stop, kind: Some(DRAWN) }).collect();
                if new.is_empty() {
                    units[i - 1].end = stop;
                    units[i - 1].kind = Some(DRAWN);
                }
                let next = i + new.len();
                units.splice(i..end, new);
                i = next.max(1);
                if option.is_empty() && i >= units.len() {
                    break;
                }
            }
            None => i = end,
        }
    }
}

/// だ、だめ; わ…私; そ、そんな: a first sound said, a break, and the word.
/// The kana must open the clause, and be no word by itself there.
fn stammers(units: &[Unit]) -> Vec<(usize, usize)> {
    let mut out = Vec::new();
    for i in 0..units.len() {
        let c = units[i].c;
        if !(is_hiragana(c) || is_kanji(c)) || matches!(c, 'あ' | 'え' | 'う' | 'ん' | 'ね' | 'っ') {
            continue;
        }
        let opens = i == 0 || !(is_kana(units[i - 1].c) || is_kanji(units[i - 1].c) || units[i - 1].c.is_alphanumeric());
        let gap = units[i + 1..].iter().take_while(|u| matches!(u.c, '、' | '…' | '・' | '，' | ',' | '‥' | '.' | ' ' | '　' | '-' | '―' | '─')).count();
        if !opens || gap == 0 {
            continue;
        }
        if units.get(i + 1 + gap).is_some_and(|u| is_kana(u.c) || is_kanji(u.c)) {
            out.push((i, i + 1 + gap));
        }
    }
    out
}

impl Plain {
    pub fn text(&self) -> String {
        text(&self.chars)
    }
}

/// Puts the line's own text and offsets back on words found in its ordinary
/// spelling, and says on each how it is ordinarily written.
pub(super) fn restore(plain: &Plain, line: &str, tokens: &mut Vec<Token>, found: &Found) {
    let units: Vec<u16> = line.encode_utf16().collect();
    // The unit each UTF-16 offset of the plain text falls in.
    let mut index = Vec::new();
    for (n, u) in plain.chars.iter().enumerate() {
        index.extend(std::iter::repeat_n(n, u.c.len_utf16()));
    }
    index.push(plain.chars.len());
    let total = units.len() as u32;
    let mut last = 0;
    for t in tokens.iter_mut() {
        let (from, to) = (index[t.start as usize], index[t.end as usize]);
        let start = last;
        let end = if to >= plain.chars.len() { total } else { plain.chars[to].start.max(start) };
        last = end;
        let own = String::from_utf16_lossy(&units[start as usize..end as usize]);
        t.start = start;
        t.end = end;
        if own == t.text {
            continue;
        }
        let written = std::mem::replace(&mut t.text, own);
        let kind = plain.chars[from..to].iter().find_map(|u| u.kind.filter(|k| *k != WIDTH));
        if let Some(kind) = kind.filter(|_| t.is_word) {
            t.written = Some(Written { kind: kind.into(), word: written });
        }
        if t.pos.as_deref() == Some("name") {
            // 國村 and 髙橋 may be listed under their own spelling.
            if let Some(best) = super::ja_words::names(&t.text, found).first() {
                t.reading = best.reading.clone().or(t.reading.take());
            }
        }
    }
    tokens.retain(|t| t.start < t.end);
    join_stammers(plain, tokens);
}

/// The broken-off start becomes part of the word after the break, when that
/// word begins with the same sound.
fn join_stammers(plain: &Plain, tokens: &mut [Token]) {
    for &(from, to) in &plain.stammers {
        let (start, word) = (plain.chars[from].start, plain.chars[to].start);
        let Some(piece) = tokens.iter().position(|t| t.start == start && t.end - t.start == utf16_len(&plain.chars[from].c.to_string())) else { continue };
        let Some(head) = tokens.iter().position(|t| t.start == word && t.is_word) else { continue };
        let sound = |t: &Token| to_hiragana(t.reading.as_deref().unwrap_or(&t.text)).chars().next();
        let first = plain.chars[from].c;
        let same = tokens[head].text.starts_with(first) || sound(&tokens[head]) == Some(first);
        if !same || tokens[head].text.chars().count() < 2 && is_hiragana(tokens[head].text.chars().next().unwrap_or('、')) {
            continue;
        }
        let whole = tokens[head].clone();
        let t = &mut tokens[piece];
        *t = Token {
            text: std::mem::take(&mut t.text),
            start: t.start,
            end: t.end,
            part_of: Some(head as u32),
            written: Some(Written { kind: STAMMER.into(), word: whole.text.clone() }),
            parts: None,
            reading: Some(first.to_string()).filter(|_| is_hiragana(first)),
            ..whole
        };
    }
}

/// The spellings a word typed or hovered by itself is looked up under: its
/// ordinary spelling, and Latin letters and digits in the width the
/// dictionary uses (`ＤＶＤ`).
pub(super) fn spellings(word: &str, found: &Found) -> Vec<String> {
    let mut out = Vec::new();
    if let Some(p) = plain(word, found) {
        out.push(p.text());
    }
    if word.chars().any(|c| c.is_ascii_alphanumeric()) {
        out.push(word.chars().map(|c| if c.is_ascii_graphic() { char::from_u32(c as u32 + 0xfee0).unwrap_or(c) } else { c }).collect());
    }
    if word.chars().any(|c| ('\u{ff01}'..='\u{ff5e}').contains(&c)) {
        out.push(word.chars().map(|c| if ('\u{ff01}'..='\u{ff5e}').contains(&c) { char::from_u32(c as u32 - 0xfee0).unwrap_or(c) } else { c }).collect());
    }
    out.retain(|s| s != word);
    out
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::dict::{Entry, MemoryDictionary, Sense};
    use crate::test_support::entry;

    fn dict() -> MemoryDictionary {
        let verb = |id, headword: &str, class: &str| Entry {
            senses: vec![Sense { glosses: vec!["x".into()], tags: Some(vec![class.into()]) }],
            ..entry(id, headword, "verb", "x")
        };
        MemoryDictionary::new([
            Entry { common: Some(true), senses: vec![Sense { glosses: vec!["amazing".into()], tags: Some(vec!["adj-i".into()]) }], ..entry(1, "すごい", "adj", "amazing") },
            entry(2, "おにいちゃん", "noun", "brother"),
            entry(3, "えーと", "intj", "er"),
            entry(4, "ねえ", "intj", "hey"),
            verb(5, "言う", "v5u"),
            verb(6, "思う", "v5u"),
            verb(7, "する", "vs-i"),
            verb(8, "分かる", "v5r"),
            verb(9, "信じる", "v1"),
            Entry { senses: vec![Sense { glosses: vec!["huge".into()], tags: Some(vec!["adj-i".into()]) }], ..entry(10, "でっかい", "adj", "huge") },
            entry(11, "先生", "noun", "teacher"),
            entry(12, "せんせい", "noun", "teacher"),
            entry(13, "つまんない", "adj", "boring"),
            Entry { senses: vec![Sense { glosses: vec!["long".into()], tags: Some(vec!["adj-i".into()]) }], ..entry(14, "長い", "adj", "long") },
            Entry { common: Some(true), ..entry(15, "うるさい", "adj", "noisy") },
            Entry { common: Some(true), ..entry(16, "やばい", "adj", "dangerous") },
            Entry { common: Some(true), ..entry(17, "痛い", "adj", "painful") },
        ])
    }

    fn spelt(line: &str) -> String {
        let dict = dict();
        plain(line, &Found::new(&dict)).map_or_else(|| line.to_owned(), |p| p.text())
    }

    #[test]
    fn writes_width_and_marks_out() {
        assert_eq!(spelt("ｶﾞｯｺｳとﾊﾟﾝ"), "ガッコウとパン");
        assert_eq!(spelt("こゝろ"), "こころ");
        assert_eq!(spelt("たゞ"), "ただ");
        assert_eq!(spelt("時々"), "時々");
    }

    #[test]
    fn writes_old_spelling_as_today() {
        assert_eq!(spelt("國の學校"), "国の学校");
        assert_eq!(spelt("さう言ふ"), "さう言う");
        assert_eq!(spelt("思ひます"), "思います");
        assert_eq!(spelt("言はない"), "言わない");
        assert_eq!(spelt("言つた"), "言った");
        assert_eq!(spelt("ゐる"), "いる");
        assert_eq!(spelt("行きませう"), "行きましょう");
        assert_eq!(spelt("雪でせう"), "雪でしょう");
        assert_eq!(spelt("本はない"), "本はない");
    }

    #[test]
    fn writes_drawn_out_speech_plainly() {
        assert_eq!(spelt("すごーい"), "すごい");
        assert_eq!(spelt("すっごーい"), "すごい");
        assert_eq!(spelt("すごーーい！"), "すごい！");
        assert_eq!(spelt("長〜い"), "長い");
        assert_eq!(spelt("おにーちゃん"), "おにいちゃん");
        assert_eq!(spelt("せんせー"), "せんせい");
        assert_eq!(spelt("ねぇ"), "ねえ");
        // Words as they are.
        assert_eq!(spelt("えーと"), "えーと");
        assert_eq!(spelt("でっかい"), "でっかい");
        assert_eq!(spelt("カレー"), "カレー");
    }

    #[test]
    fn writes_rough_speech_plainly() {
        assert_eq!(spelt("うるせえな"), "うるさいな");
        assert_eq!(spelt("やべぇよ"), "やばいよ");
        assert_eq!(spelt("すげー！"), "すごい！");
        assert_eq!(spelt("痛えよ"), "痛いよ");
        assert_eq!(spelt("ちげーよ"), "ちがうよ");
        assert_eq!(spelt("分かんねえ"), "分からない");
        // Not adjectives.
        assert_eq!(spelt("教えて"), "教えて");
        assert_eq!(spelt("ねえ、見て"), "ねえ、見て");
        assert_eq!(spelt("見せえ"), "見せえ");
    }

    #[test]
    fn writes_swallowed_syllables_out() {
        assert_eq!(spelt("気にすんな"), "気にするな");
        assert_eq!(spelt("気にすんなって"), "気にするなって");
        assert_eq!(spelt("分かんない"), "分からない");
        assert_eq!(spelt("信じらんない"), "信じられない");
        assert_eq!(spelt("つまんない"), "つまんない");
        assert_eq!(spelt("そんな"), "そんな");
        assert_eq!(spelt("みんな"), "みんな");
    }

    #[test]
    fn puts_the_text_of_the_line_back() {
        let dict = dict();
        let found = Found::new(&dict);
        let line = "わあ、すっごーい！";
        let p = plain(line, &found).unwrap();
        let text = p.text();
        assert_eq!(text, "わあ、すごい！");
        let mut tokens = vec![Token::new("わあ", 0, true), Token::new("、", 2, false), Token::new("すごい", 3, true), Token::new("！", 6, false)];
        restore(&p, line, &mut tokens, &found);
        let got: Vec<(&str, u32, u32)> = tokens.iter().map(|t| (t.text.as_str(), t.start, t.end)).collect();
        assert_eq!(got, [("わあ", 0, 2), ("、", 2, 3), ("すっごーい", 3, 8), ("！", 8, 9)]);
        assert_eq!(tokens[2].written, Some(Written { kind: "drawn".into(), word: "すごい".into() }));
    }

    #[test]
    fn a_broken_off_start_belongs_to_the_word_after_it() {
        let dict = dict();
        let found = Found::new(&dict);
        let line = "せ、先生！";
        let p = plain(line, &found).unwrap();
        let mut tokens = vec![
            Token::new("せ", 0, true),
            Token::new("、", 1, false),
            Token { reading: Some("せんせい".into()), item_key: Some("先生|せんせい".into()), ..Token::new("先生", 2, true) },
            Token::new("！", 4, false),
        ];
        restore(&p, line, &mut tokens, &found);
        assert_eq!((tokens[0].part_of, tokens[0].text.as_str(), tokens[0].item_key.as_deref()), (Some(2), "せ", Some("先生|せんせい")));
        assert_eq!(tokens[0].written.as_ref().unwrap().kind, "stammer");
        // へ in 学校へ、部屋 is a particle: it does not open the clause.
        assert!(stammers(&plain_units("学校へ、部屋")).is_empty());
    }

    fn plain_units(line: &str) -> Vec<Unit> {
        line.chars().enumerate().map(|(i, c)| Unit { c, start: i as u32, end: i as u32 + 1, kind: None }).collect()
    }
}
