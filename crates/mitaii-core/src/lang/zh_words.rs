//! Chinese words the segmenter cuts in the wrong place or that a line writes
//! another way than the dictionary does (W61):
//!
//! - **cuts**: 没准|备 is 没|准备, 坏了 is 坏|了, 地铁|站 is one word;
//! - **said twice** (LANG-14): 看看, 看一看, 看了看, 高高兴兴 and 休息休息 are
//!   the plain word said in another way, and are keyed to it;
//! - **yes or no** (LANG-14): 能不能, 合不合身 ask with the plain word;
//! - **erhua** (LANG-14): 哪儿, 事儿, 一点儿 are 哪里, 事, 一点 with the
//!   northern -r;
//! - **words that separate** (DICT-22): in 见过面 and 睡了一觉 the verb 见面
//!   and 睡觉 stand apart, joined here the way German separable verbs are.
//!
//! The text shown never changes: a word written another way says so in
//! [`Written`], and what is looked up is the plain word.

use super::zh::{pinyin_marks, rank};
use super::{Token, TokenPart, Written, apply_entries, item_key};
use crate::dict::{Entry, Found};
use std::rc::Rc;
use unicode_script::{Script, UnicodeScript};

/// Verb-object words that take 了, 过, a count or a person between their two
/// halves. The everyday ones, from the lists of 离合词 Chinese courses teach.
const SEPARABLE: &str = "见面 睡觉 洗澡 帮忙 结婚 离婚 生气 吃饭 吃药 上班 下班 上课 下课 上学 放学 上网 \
    开车 开会 开门 开口 开玩笑 开心 开学 打架 打工 打折 打针 打猎 打牌 打仗 打赌 打球 打岔 打电话 打招呼 打喷嚏 打瞌睡 打交道 \
    跳舞 唱歌 跑步 走路 散步 游泳 滑冰 滑雪 爬山 睡午觉 理发 剪头发 洗手 洗脸 洗头 刷牙 化妆 \
    请假 请客 放假 放心 担心 伤心 操心 灰心 留心 动心 费心 当心 狠心 \
    吵架 吵嘴 道歉 道谢 说话 说谎 撒谎 聊天 谈话 谈恋爱 讲话 讲理 发言 发誓 发火 发烧 发抖 发财 发脾气 发疯 发呆 \
    生病 看病 住院 受伤 受苦 吃亏 吃苦 吃惊 吃醋 流血 流泪 哭鼻子 \
    出门 出国 出名 出事 出差 出汗 出错 出神 出力 丢人 丢脸 丢面子 \
    毕业 考试 报名 留学 念书 读书 教书 排队 签名 签字 照相 拍照 录音 \
    握手 接吻 挥手 招手 拍手 鼓掌 点头 摇头 回头 抬头 低头 磕头 转身 翻身 弯腰 \
    抽烟 戒烟 喝酒 干杯 做梦 做饭 做客 做主 做伴 \
    花钱 赚钱 挣钱 存钱 取钱 付钱 还钱 借钱 省钱 \
    搬家 回家 成家 离家 订婚 求婚 怀孕 生孩子 \
    加班 加油 辞职 罢工 旷课 逃课 逃学 \
    报仇 报警 报案 犯罪 犯法 犯错 坐牢 杀人 救命 拼命 送命 要命 算命 \
    帮腔 插嘴 插队 吹牛 吹风 刮风 下雨 下雪 堵车 停车 倒车 撞车 翻车 坐车 \
    倒霉 上当 受骗 受罪 认错 认输 服输 \
    敬礼 敬酒 行礼 鞠躬 拜年 过年 过节 送礼 结账 买单 \
    使劲 用力 用心 尽力 尽兴 随便 \
    带路 让路 迷路 问路 绕路 赶路 挡路 上路 引路 \
    沾光 露面 出面 翻脸 变脸 红脸 眨眼 闭眼 睁眼 \
    占便宜 走后门 着急 着凉 害羞 要饭 当兵 参军 投降 投票 ";

/// What may follow the verb when its object comes later in the line.
fn opens(text: &str) -> bool {
    matches!(
        text,
        "了" | "过" | "過" | "着" | "著" | "完" | "起" | "好" | "个" | "個" | "得" | "不" | "上" | "什么" | "什麼" | "几" | "幾" | "多少" | "点" | "点儿" | "谁" | "誰" | "半天" | "这个" | "那个"
    ) || counts(text)
        || person(text)
}

/// 一, 两次, 三个: a number, alone or with its measure.
fn counts(text: &str) -> bool {
    text.starts_with(['一', '两', '兩', '二', '三', '四', '五', '六', '七', '八', '九', '十', '几', '幾', '半'])
}

fn person(text: &str) -> bool {
    matches!(
        text,
        "我" | "你" | "您" | "他" | "她" | "它" | "咱" | "人" | "人家" | "别人" | "別人" | "大家" | "我们" | "我們" | "你们" | "你們" | "他们" | "他們" | "她们" | "她們" | "咱们" | "咱們" | "自己"
    )
}

/// What may stand between the two halves besides [`opens`]: a time, 的, 大.
fn between(text: &str) -> bool {
    opens(text)
        || matches!(
            text,
            "的" | "大" | "小" | "好" | "次" | "回" | "天" | "年" | "月" | "周" | "分钟" | "分鐘" | "小时" | "小時" | "钟头" | "鐘頭" | "整" | "多" | "很" | "会儿" | "一下" | "场" | "場" | "顿" | "頓" | "声" | "聲" | "口" | "下" | "趟" | "热水" | "午" | "这" | "那" | "這"
        )
}

fn is_han(text: &str) -> bool {
    !text.is_empty() && text.chars().all(|c| c.script() == Script::Han)
}

fn len(text: &str) -> usize {
    text.chars().count()
}

/// How rare a word is by its frequency rank: 0 for the most common, about 5
/// for a word the frequency list does not know.
fn rarity(word: &str, found: &Found) -> f64 {
    let best = found.get(word).iter().filter_map(|e| e.freq).min();
    best.map_or(5.5, |rank| f64::from(rank.max(1)).log10())
}

/// True when the dictionary's meanings say the word is an action.
fn is_verb(word: &str, found: &Found) -> bool {
    super::zh_poly::is_verb(rank(&found.get(word)).iter().take(1).map(|e| &**e))
}

/// Words ending in 了 that are one word; elsewhere 了 stands alone.
const WITH_LE: &[&str] = &["为了", "為了", "除了", "算了", "得了", "罢了", "罷了", "极了", "極了", "对了", "對了", "好了", "不了", "完了", "大不了", "免不了", "少不了", "受不了", "忘不了", "了了"];

/// Dictionary words that are nearly always two words in a line.
const TWO_WORDS: &[&str] = &["我去", "你等", "随你", "隨你", "都会", "都會", "别说", "別說", "大一", "这会", "還是要", "就要", "才能", "也好", "人为", "说到", "給我", "给我"];

/// Mends the segmenter's cuts. `words` are the pieces of one line in order,
/// punctuation included.
pub(super) fn mend(words: Vec<String>, found: &Found) -> Vec<String> {
    let mut out = said_twice(words, found);
    split_pairs(&mut out, found);
    move_cuts(&mut out, found);
    join(&mut out, found);
    split_objects(&mut out);
    out
}

/// Words cut from the line as one because they belong together: 想|想, 看一看,
/// 能|不能, 高高兴兴.
fn said_twice(words: Vec<String>, found: &Found) -> Vec<String> {
    let mut out: Vec<String> = Vec::with_capacity(words.len());
    let mut i = 0;
    while i < words.len() {
        // The longest run first: up to five pieces, up to six characters.
        let taken = (2..=5.min(words.len() - i)).rev().find_map(|n| {
            let run = &words[i..i + n];
            if !run.iter().all(|w| is_han(w)) {
                return None;
            }
            let text: String = run.concat();
            let chars: Vec<char> = text.chars().collect();
            if chars.len() > 6 {
                return None;
            }
            // 哈哈哈, 来来来: a third copy means it is only called out.
            let last = chars[chars.len() - 1].to_string();
            let copy = |w: Option<&String>, c: char| w.is_some_and(|w| w.starts_with(c));
            if chars.len() == 2 && (copy(words.get(i + n), chars[0]) || out.last().is_some_and(|w| *w == last)) {
                return None;
            }
            plain_of(&text, found).map(|_| (n, text))
        });
        match taken {
            Some((n, text)) => {
                out.push(text);
                i += n;
            }
            None => {
                out.push(words[i].clone());
                i += 1;
            }
        }
    }
    out
}

/// The plain word a word is a doubled or a yes-or-no form of, and which:
/// "twice" (看看, 看一看, 看了看, 高高兴兴, 休息休息) or "choice" (能不能).
fn plain_of(text: &str, found: &Found) -> Option<(String, &'static str)> {
    const NOT_TWICE: &str = "是有在会會能要来來去可想到得对對行好没沒谢謝";
    let c: Vec<char> = text.chars().collect();
    let word = |cs: &[char]| cs.iter().collect::<String>();
    let known = |w: &str| found.has(w);
    match c.as_slice() {
        // 想想 and 尝尝, not 妈妈, 常常 or 刚刚.
        [a, b] if a == b => {
            let plain = a.to_string();
            let verb = is_verb(&plain, found) && (*a == '想' || !NOT_TWICE.contains(*a));
            let own = found.get(text);
            let own_verb = own.is_empty() || super::zh_poly::is_verb(own.iter().map(|e| &**e));
            (verb && own_verb).then_some((plain, "twice"))
        }
        // 看一看, 看了看.
        [a, m, b] if a == b && matches!(m, '一' | '了') && known(&a.to_string()) => {
            (is_verb(&a.to_string(), found) && !known(text)).then(|| (a.to_string(), "twice"))
        }
        // 能不能, 有没有; 是不是 is a word of its own in the dictionary, and
        // 还没还 is "has not returned it yet", two words read hái and huán.
        [a, m, b, rest @ ..] if a == b && matches!(m, '不' | '没' | '沒') && *a != '不' && !matches!((a, m), ('还' | '還', '没' | '沒')) => {
            let plain = word(&c[2..]);
            (rest.len() <= 1 && known(&plain) && !known(text)).then_some((plain, "choice"))
        }
        // 高高兴兴; 休息休息.
        [a, b, x, y] => {
            if a == b && x == y && a != x {
                let plain = word(&[*a, *x]);
                return known(&plain).then_some((plain, "twice"));
            }
            if a == x && b == y && a != b {
                let plain = word(&[*a, *b]);
                return (known(&plain) && is_verb(&plain, found) && !known(text)).then_some((plain, "twice"));
            }
            None
        }
        _ => None,
    }
}

/// Splits what the dictionary lists as one word but a line means as two.
fn split_pairs(words: &mut Vec<String>, found: &Found) {
    let mut i = 0;
    while i < words.len() {
        let w = words[i].clone();
        let c: Vec<char> = w.chars().collect();
        let next = words.get(i + 1).map_or("", String::as_str);
        let stem: String = c[..c.len().saturating_sub(1)].iter().collect();
        let split = match w.as_str() {
            _ if c.len() < 2 || !is_han(&w) => false,
            // 再说一遍 is "say again"; alone, 再说 is "besides".
            "再说" | "再說" => counts(next),
            // 大一 (first year at university) before a measure is 大 + 一号.
            "大一" => !next.is_empty() && is_han(next) && next != "的",
            _ if TWO_WORDS.contains(&w.as_str()) => true,
            _ => c.len() <= 3 && w.ends_with('了') && !WITH_LE.contains(&w.as_str()) && found.has(&stem),
        };
        if split {
            let (a, b) = if w.ends_with('了') { (stem, "了".to_owned()) } else { (c[0].to_string(), c[1..].iter().collect()) };
            words.splice(i..=i, [a, b]);
            i += 1;
        }
        i += 1;
    }
}

/// Moves a cut by one character when both words are more ordinary for it:
/// 没准|备 → 没|准备, 你等|着 → 你|等着.
fn move_cuts(words: &mut [String], found: &Found) {
    for i in 0..words.len().saturating_sub(1) {
        let (a, b) = (&words[i], &words[i + 1]);
        if !is_han(a) || !is_han(b) || len(a) < 2 || len(a) > 3 || len(b) > 2 {
            continue;
        }
        let last = a.chars().next_back().unwrap_or(' ');
        let left: String = a.chars().take(len(a) - 1).collect();
        let right = format!("{last}{b}");
        if !found.has(&left) || !found.has(&right) {
            continue;
        }
        let now = rarity(a, found) + rarity(b, found);
        let then = rarity(&left, found) + rarity(&right, found);
        if then + 1.0 < now {
            words[i] = left;
            words[i + 1] = right;
        }
    }
}

/// Words the segmenter broke up though the dictionary has the whole: 地铁|站,
/// 来|不及, 一|定, 一|点儿.
fn join(words: &mut Vec<String>, found: &Found) {
    const LOOSE: &str = "的了着过過吗嗎吧呢啊是在就都也很还還这這那哪我你他她它不没沒把被给給跟和多少";
    // Endings that make a noun of the noun before them: 服务员, 地铁站, 洗手间.
    const ENDINGS: &str = "员員站间間家者店馆館院室厅廳机機车車费費师師生票卡场場园園楼樓街路桥橋证證器品液服鞋帽箱包盒瓶杯袋灯燈表单單书書课課班队隊组組团團部局厂廠所处處区區城镇鎮村县縣省国國界权權率量力性化学學论論法式型类類级級号號节節会會展奖獎";
    let mut i = 0;
    while i + 1 < words.len() {
        let (a, b) = (words[i].clone(), words[i + 1].clone());
        let whole = format!("{a}{b}");
        let (la, lb) = (len(&a), len(&b));
        let ok = is_han(&a) && is_han(&b) && la + lb <= 5 && {
            let first = a.chars().next().unwrap_or(' ');
            let last = b.chars().next_back().unwrap_or(' ');
            if b == "儿" || b == "兒" {
                // 事|儿, 花|儿: the -r, unless 儿 is a son.
                found.has(&a) && !person(&a) && (found.has(&whole) || la <= 2)
            } else if matches!(b.as_str(), "不及" | "得及" | "不了" | "得了" | "不起" | "得起") {
                found.has(&whole)
            } else if la >= 2 && lb == 1 {
                // A noun and the ending that makes another: 服务|员.
                !LOOSE.contains(first) && ENDINGS.contains(last) && found.has(&whole)
            } else if a == "一" && lb <= 2 {
                found.has(&whole) && (lb == 2 || rarity(&whole, found) < 3.7)
            } else if la == 1 && lb == 1 {
                !LOOSE.contains(first) && !LOOSE.contains(last) && found.has(&whole) && rarity(&whole, found) < 3.3
            } else {
                false
            }
        };
        if ok {
            words[i] = whole;
            words.remove(i + 1);
        } else {
            i += 1;
        }
    }
}

/// The object of a separable word stands alone again where the segmenter
/// joined it to its count: 见了|一面 → 见|了|一|面.
fn split_objects(words: &mut Vec<String>) {
    let mut i = 1;
    while i < words.len() {
        let w = &words[i];
        let c: Vec<char> = w.chars().collect();
        if c.len() >= 2 && counts(w) && is_han(w) {
            let object = c[c.len() - 1];
            // The verb is one or two words back: 见|一面, 见|了|一面, 帮|了|我|一忙.
            let before = words[i.saturating_sub(3)..i].iter().any(|v| len(v) <= 2 && v.chars().next().is_some_and(|v| separable(&format!("{}{object}", simplified(v)))));
            if before {
                let count: String = c[..c.len() - 1].iter().collect();
                words.splice(i..=i, [count, object.to_string()]);
                i += 1;
            }
        }
        // 见过|面 and 睡了|觉 where the segmenter kept the ending on the verb.
        i += 1;
    }
}

/// The few Traditional verbs of the list, so 見過面 is found too.
fn simplified(c: char) -> char {
    match c {
        '見' => '见',
        '幫' => '帮',
        '結' => '结',
        '離' => '离',
        '開' => '开',
        '請' => '请',
        '發' => '发',
        '說' => '说',
        '講' => '讲',
        '談' => '谈',
        '讀' => '读',
        '唸' => '念',
        '簽' => '签',
        '錄' => '录',
        '點' => '点',
        '搖' => '摇',
        '轉' => '转',
        '賺' => '赚',
        '掙' => '挣',
        '還' => '还',
        '辭' => '辞',
        '報' => '报',
        '殺' => '杀',
        '認' => '认',
        '帶' => '带',
        '讓' => '让',
        '問' => '问',
        '過' => '过',
        '買' => '买',
        '畢' => '毕',
        '覺' => '觉',
        '飯' => '饭',
        '藥' => '药',
        '課' => '课',
        '學' => '学',
        '網' => '网',
        '車' => '车',
        '會' => '会',
        '門' => '门',
        '針' => '针',
        '賭' => '赌',
        '話' => '话',
        '臉' => '脸',
        '頭' => '头',
        '氣' => '气',
        '錢' => '钱',
        '虧' => '亏',
        '驚' => '惊',
        '場' => '场',
        '業' => '业',
        '書' => '书',
        '隊' => '队',
        '歡' => '欢',
        '試' => '试',
        '醫' => '医',
        '煙' => '烟',
        '夢' => '梦',
        '國' => '国',
        '錯' => '错',
        '傷' => '伤',
        '淚' => '泪',
        '當' => '当',
        '夠' => '够',
        c => c,
    }
}

fn separable(word: &str) -> bool {
    len(word) >= 2 && SEPARABLE.split_whitespace().any(|w| w == word)
}

/// Joins the halves of separable words in an analysed line: the verb carries
/// the whole word, the object points at it.
fn join_separated(tokens: &mut [Token], found: &Found) {
    const REACH: usize = 6;
    for v in 0..tokens.len() {
        let verb = &tokens[v];
        if !verb.is_word || verb.part_of.is_some() || len(&verb.text) != 1 || !is_han(&verb.text) {
            continue;
        }
        let verb_text = verb.text.clone();
        if !tokens.get(v + 1).is_some_and(|t| t.is_word && opens(&t.text)) {
            continue;
        }
        for o in v + 2..tokens.len().min(v + 2 + REACH) {
            if !tokens[o].is_word {
                break;
            }
            let object = &tokens[o].text;
            let plain: String = verb_text.chars().chain(object.chars()).map(simplified).collect();
            let whole = format!("{verb_text}{object}");
            // 帮了我一个大忙 yes; 开了门口的灯 no, there 门口 is another word.
            if len(object) <= 2 && separable(&plain) {
                let entries = found.get(&whole);
                let entries = if entries.is_empty() { found.get(&plain) } else { entries };
                let ranked = rank(&entries);
                let Some(best) = ranked.first() else { break };
                let syllables: Vec<String> = best.reading.as_deref().map(pinyin_marks).unwrap_or_default().split(' ').map(str::to_owned).collect();
                let object_len = len(object);
                let object_text = object.clone();
                let aligned = syllables.len() == 1 + object_len;
                apply_whole(&mut tokens[v], &ranked);
                apply_whole(&mut tokens[o], &ranked);
                if aligned {
                    tokens[v].reading = Some(syllables[0].clone());
                    tokens[o].reading = Some(syllables[1..].join(" "));
                }
                tokens[v].parts = Some(vec![TokenPart {
                    text: object_text,
                    label: Some("separated object".into()),
                    ..Default::default()
                }]);
                tokens[o].part_of = Some(v as u32);
                break;
            }
            if !between(object) {
                break;
            }
        }
    }
}

fn apply_whole(token: &mut Token, ranked: &[Rc<Entry>]) {
    apply_entries(token, ranked);
    token.item_key = Some(item_key(&ranked[0].headword, None));
}

/// The plain word an erhua form stands for, by the dictionary's own pointer
/// ("erhua variant of 事") or by leaving the 儿 off.
fn without_er(text: &str, found: &Found) -> Option<String> {
    let stem = text.strip_suffix(['儿', '兒'])?;
    if stem.is_empty() {
        return None;
    }
    match stem {
        "哪" => return Some("哪里".into()),
        "这" | "這" => return Some("这里".into()),
        "那" => return Some("那里".into()),
        _ => {}
    }
    let own = found.get(text);
    for e in own.iter() {
        for g in e.senses.iter().flat_map(|s| &s.glosses) {
            if let Some(rest) = g.split("erhua variant of ").nth(1) {
                let word: String = rest.chars().take_while(|c| c.script() == Script::Han).collect();
                if found.has(&word) {
                    return Some(word);
                }
            }
        }
    }
    // 女儿 and 婴儿 have a meaning of their own; 花儿 without an entry is 花.
    (own.is_empty() && found.has(stem)).then(|| stem.to_owned())
}

/// Looks the word up as the plain word it is a form of.
fn as_plain(token: &mut Token, found: &Found) {
    let (plain, kind) = if let Some(plain) = without_er(&token.text, found) {
        (plain, "erhua")
    } else if let Some((plain, kind)) = plain_of(&token.text, found) {
        (plain, kind)
    } else {
        return;
    };
    let ranked = rank(&found.get(&plain));
    if ranked.is_empty() {
        return;
    }
    let own = rank(&found.get(&token.text));
    let reading = own.first().and_then(|e| e.reading.as_deref()).map(pinyin_marks).or_else(|| said(&token.text, &plain, &ranked[0]));
    let mut all = ranked.clone();
    all.extend(own.into_iter().filter(|e| ranked.iter().all(|r| r.id != e.id)));
    apply_entries(token, &all);
    token.pos = token.pos.take().filter(|p| p != "name");
    token.reading = reading;
    token.item_key = Some(item_key(&ranked[0].headword, None));
    token.written = Some(Written { kind: kind.into(), word: ranked[0].headword.clone() });
}

/// The reading of a form the dictionary does not list, made from the plain
/// word's: each character said as there, 一 and 不 between two copies light.
fn said(text: &str, plain: &str, entry: &Entry) -> Option<String> {
    let reading = pinyin_marks(entry.reading.as_deref()?);
    let syllables: Vec<&str> = reading.split(' ').collect();
    let chars: Vec<char> = plain.chars().collect();
    if syllables.len() != chars.len() {
        return None;
    }
    text.chars()
        .map(|c| match c {
            '儿' | '兒' => Some("r"),
            '不' => Some("bù"),
            '一' if !plain.contains('一') => Some("yī"),
            '了' => Some("le"),
            '没' | '沒' => Some("méi"),
            c => chars.iter().position(|p| *p == c).map(|n| syllables[n]),
        })
        .collect::<Option<Vec<_>>>()
        .map(|s| s.join(" "))
}

/// The second pass over an analysed line: forms of plain words, and the two
/// halves of separated ones.
pub(super) fn link(tokens: &mut [Token], found: &Found) {
    for t in tokens.iter_mut().filter(|t| t.is_word && is_han(&t.text) && len(&t.text) >= 2) {
        as_plain(t, found);
    }
    join_separated(tokens, found);
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::dict::MemoryDictionary;
    use crate::test_support::entry;

    fn dict() -> MemoryDictionary {
        let words = [
            ("看", "kan4", "to see", 40),
            ("想", "xiang3", "to think", 60),
            ("能", "neng2", "to be able to", 30),
            ("不能", "bu4 neng2", "cannot", 300),
            ("不", "bu4", "not", 5),
            ("一", "yi1", "one", 4),
            ("了", "le5", "(completed action marker)", 3),
            ("过", "guo5", "(experienced action marker)", 50),
            ("高兴", "gao1 xing4", "happy", 500),
            ("事", "shi4", "matter", 90),
            ("儿", "er2", "son", 900),
            ("女儿", "nü3 er2", "daughter", 700),
            ("一点", "yi1 dian3", "a bit", 200),
            ("一点儿", "yi1 dian3 r5", "erhua variant of 一点 (yī diǎn)", 800),
            ("哪儿", "na3 r5", "where?", 300),
            ("哪里", "na3 li3", "where?", 250),
            ("见", "jian4", "to see", 150),
            ("见面", "jian4 mian4", "to meet", 800),
            ("面", "mian4", "face", 200),
            ("一面", "yi1 mian4", "one side", 2500),
            ("没准", "mei2 zhun3", "not for sure", 30000),
            ("没", "mei2", "not have", 30),
            ("准备", "zhun3 bei4", "to prepare", 400),
            ("备", "bei4", "to prepare", 5000),
            ("坏", "huai4", "bad", 600),
            ("坏了", "huai4 le5", "shoot!", 9000),
            ("地铁", "di4 tie3", "subway", 2000),
            ("站", "zhan4", "station", 700),
            ("地铁站", "di4 tie3 zhan4", "subway station", 9000),
            ("妈妈", "ma1 ma5", "mama", 100),
            ("妈", "ma1", "ma", 300),
        ];
        MemoryDictionary::new(words.iter().enumerate().map(|(i, (word, reading, gloss, freq))| Entry {
            reading: Some((*reading).into()),
            freq: Some(*freq),
            pos: vec![],
            ..entry(i as u32 + 1, word, "", gloss)
        }))
    }

    fn mended(words: &[&str]) -> Vec<String> {
        let dict = dict();
        mend(words.iter().map(|w| w.to_string()).collect(), &Found::new(&dict))
    }

    #[test]
    fn mends_the_cuts_of_the_segmenter() {
        assert_eq!(mended(&["没准", "备"]), ["没", "准备"]);
        assert_eq!(mended(&["坏了"]), ["坏", "了"]);
        assert_eq!(mended(&["地铁", "站"]), ["地铁站"]);
        assert_eq!(mended(&["一", "点儿"]), ["一点儿"]);
        assert_eq!(mended(&["事", "儿"]), ["事儿"]);
        assert_eq!(mended(&["见", "了", "一面"]), ["见", "了", "一", "面"]);
        assert_eq!(mended(&["看", "一面"]), ["看", "一面"]);
    }

    #[test]
    fn keeps_doubled_words_whole() {
        assert_eq!(mended(&["想", "想"]), ["想想"]);
        assert_eq!(mended(&["看", "一", "看"]), ["看一看"]);
        assert_eq!(mended(&["能", "不能"]), ["能不能"]);
        assert_eq!(mended(&["高", "高兴", "兴"]), ["高高兴兴"]);
        // Called out three times, it is not "have a think".
        assert_eq!(mended(&["想", "想", "想"]), ["想", "想", "想"]);
    }

    fn linked(words: &[&str]) -> Vec<Token> {
        let dict = dict();
        let found = Found::new(&dict);
        let mut at = 0;
        let mut tokens: Vec<Token> = words
            .iter()
            .map(|w| {
                let mut t = Token::new(w, at, true);
                at = t.end;
                let ranked = rank(&found.get(w));
                apply_entries(&mut t, &ranked);
                t.item_key = Some((*w).into());
                t
            })
            .collect();
        link(&mut tokens, &found);
        tokens
    }

    #[test]
    fn forms_are_keyed_to_the_plain_word() {
        let t = linked(&["看一看", "能不能", "高高兴兴", "事儿", "一点儿", "哪儿", "女儿", "妈妈"]);
        let keys: Vec<&str> = t.iter().map(|t| t.item_key.as_deref().unwrap()).collect();
        assert_eq!(keys, ["看", "能", "高兴", "事", "一点", "哪里", "女儿", "妈妈"]);
        let kinds: Vec<Option<&str>> = t.iter().map(|t| t.written.as_ref().map(|w| w.kind.as_str())).collect();
        assert_eq!(kinds, [Some("twice"), Some("choice"), Some("twice"), Some("erhua"), Some("erhua"), Some("erhua"), None, None]);
        assert_eq!(t[0].reading.as_deref(), Some("kàn yī kàn"));
        assert_eq!(t[3].reading.as_deref(), Some("shì r"));
        assert_eq!(t[5].reading.as_deref(), Some("nǎ r"));
    }

    #[test]
    fn joins_the_halves_of_a_separable_word() {
        let t = linked(&["见", "过", "面"]);
        assert_eq!((t[0].lemma.as_deref(), t[0].item_key.as_deref()), (Some("见面"), Some("见面")));
        assert_eq!((t[2].part_of, t[2].reading.as_deref()), (Some(0), Some("miàn")));
        let t = linked(&["见", "了", "一", "面"]);
        assert_eq!(t[3].part_of, Some(0));
        // Nothing between them that can stand there.
        let t = linked(&["见", "想", "面"]);
        assert_eq!(t[2].part_of, None);
    }
}
