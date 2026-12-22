//! WebAssembly bindings for `mitaii-core`.
//!
//! Values cross the boundary as JSON strings: one string copy each way is far
//! cheaper than building JavaScript objects field by field from Rust, and the
//! TypeScript wrapper in `packages/engine` gives them types.

use mitaii_core::dict::Entry;
use mitaii_core::engine;
use mitaii_core::knowledge::{self, KnowledgeEvent, KnowledgeRecord, KnowledgeState};
use mitaii_core::pack::DictionaryPack;
use mitaii_core::srs::{CardMemory, Rating, Scheduler};
use mitaii_core::subtitles::align::{self, AlignOptions, Alignment, Span};
use mitaii_core::subtitles::formats::{self, ParseOptions};
use mitaii_core::subtitles::{archive, encoding, timing, vad};
use mitaii_core::tokenizer::{TOKENIZER_FILES, Tokenizer, TokenizerFiles};
use mitaii_core::{dict, lang, subtitles};
use serde::Serialize;
use std::collections::BTreeMap;
use wasm_bindgen::prelude::*;

thread_local! {
    static LAST_PANIC: std::cell::RefCell<String> = const { std::cell::RefCell::new(String::new()) };
}

/// A panic aborts the call with a bare "unreachable" trap. Keeping its message
/// lets the caller say what actually went wrong.
#[wasm_bindgen(start)]
fn start() {
    std::panic::set_hook(Box::new(|info| {
        LAST_PANIC.with(|last| *last.borrow_mut() = info.to_string());
    }));
}

/// The message of the panic behind the last trap, cleared once read.
#[wasm_bindgen(js_name = takePanic)]
pub fn take_panic() -> String {
    LAST_PANIC.with(|last| std::mem::take(&mut *last.borrow_mut()))
}

fn err(e: impl std::fmt::Display) -> JsError {
    JsError::new(&e.to_string())
}

fn to_json(value: &impl Serialize) -> Result<String, JsError> {
    serde_json::to_string(value).map_err(err)
}

fn from_json<'a, T: serde::Deserialize<'a>>(json: &'a str) -> Result<T, JsError> {
    serde_json::from_str(json).map_err(err)
}

// ---------------------------------------------------------------- scheduling

/// Schedules flashcard reviews.
#[wasm_bindgen]
pub struct SrsScheduler(Scheduler);

#[wasm_bindgen]
impl SrsScheduler {
    /// `parameters`: the learner's fitted FSRS weights, or empty for the
    /// defaults. `retention`: target share of reviews answered correctly.
    #[wasm_bindgen(constructor)]
    pub fn new(parameters: &[f32], retention: f32) -> Result<SrsScheduler, JsError> {
        Scheduler::new(parameters, retention)
            .map(SrsScheduler)
            .map_err(err)
    }

    /// The outcomes of answering again, hard, good or easy at `now`
    /// (milliseconds since the epoch), as a JSON array. `card` is the card's
    /// stored memory as JSON, or undefined for a new card.
    pub fn outcomes(&self, card: Option<String>, now: f64) -> Result<String, JsError> {
        let card = parse_card(card)?;
        to_json(&self.0.outcomes(card.as_ref(), now as i64).map_err(err)?)
    }

    /// The card's memory after answering with `rating`, as JSON.
    pub fn review(&self, card: Option<String>, rating: &str, now: f64) -> Result<String, JsError> {
        let card = parse_card(card)?;
        let rating: Rating =
            serde_json::from_value(serde_json::Value::String(rating.to_owned())).map_err(err)?;
        to_json(
            &self
                .0
                .review(card.as_ref(), rating, now as i64)
                .map_err(err)?,
        )
    }

    /// The estimated chance (0 to 1) of recalling the card at `now`.
    pub fn retrievability(&self, card: &str, now: f64) -> Result<f32, JsError> {
        Ok(self
            .0
            .retrievability(&from_json::<CardMemory>(card)?, now as i64))
    }

    /// SRS-23: the coming days' reviews and new cards, simulated. `plan` is a
    /// `WorkloadPlan` as JSON; the answer is a JSON array of `WorkloadDay`.
    pub fn simulate(&self, plan: &str) -> Result<String, JsError> {
        let plan: mitaii_core::srs::WorkloadPlan = from_json(plan)?;
        to_json(&self.0.simulate(&plan).map_err(err)?)
    }
}

fn parse_card(card: Option<String>) -> Result<Option<CardMemory>, JsError> {
    card.map(|json| from_json(&json)).transpose()
}

/// SRS-29: the review day at `now` for a clock `offsetMinutes` ahead of UTC and a
/// day turning over at `cutoffHour`, given the day remembered from before (JSON).
#[wasm_bindgen(js_name = reviewDay)]
pub fn review_day(now: f64, offset_minutes: i32, cutoff_hour: u32, last: Option<String>) -> Result<String, JsError> {
    use mitaii_core::srs::day;
    let last: Option<day::ReviewDay> = last.map(|json| from_json(&json)).transpose()?;
    to_json(&day::review_day(now as i64, offset_minutes, cutoff_hour, last.as_ref()))
}

// ------------------------------------------------------------------ language

/// Collects a language's files before it is loaded.
#[wasm_bindgen]
pub struct LanguageBuilder {
    pack: Vec<u8>,
    tokenizer: BTreeMap<String, Vec<u8>>,
}

#[wasm_bindgen]
impl LanguageBuilder {
    /// `pack` is the contents of the language's `dictionary.pack`.
    #[wasm_bindgen(constructor)]
    pub fn new(pack: Vec<u8>) -> LanguageBuilder {
        LanguageBuilder {
            pack,
            tokenizer: BTreeMap::new(),
        }
    }

    /// Adds one tokeniser file, named as in the pack's manifest.
    #[wasm_bindgen(js_name = addTokenizerFile)]
    pub fn add_tokenizer_file(&mut self, name: String, bytes: Vec<u8>) {
        self.tokenizer.insert(name, bytes);
    }

    pub fn build(mut self) -> Result<Language, JsError> {
        let pack = DictionaryPack::from_bytes(self.pack).map_err(err)?;
        let tokenizer = if self.tokenizer.is_empty() {
            None
        } else {
            let files = TOKENIZER_FILES
                .iter()
                .map(|name| {
                    self.tokenizer
                        .remove(*name)
                        .ok_or_else(|| err(format!("tokeniser file {name} is missing")))
                })
                .collect::<Result<Vec<_>, _>>()?;
            Some(Tokenizer::new(TokenizerFiles::from_ordered(files).map_err(err)?).map_err(err)?)
        };
        Ok(Language(engine::Language::new(pack, tokenizer)))
    }
}

/// One language, ready to analyse text.
#[wasm_bindgen]
pub struct Language(engine::Language);

#[wasm_bindgen]
impl Language {
    /// The pack's manifest, as JSON.
    pub fn manifest(&self) -> Result<String, JsError> {
        to_json(self.0.manifest())
    }

    /// The analyser in use: "de", "ja", "zh" or "generic".
    pub fn analyzer(&self) -> String {
        self.0.analyzer().to_owned()
    }

    /// Analyses lines (a JSON array of strings) into a JSON array of token
    /// arrays.
    pub fn analyze(&self, lines: &str) -> Result<String, JsError> {
        // Owned strings: a line with an escape in its JSON cannot be borrowed.
        let lines: Vec<String> = from_json(lines)?;
        let lines: Vec<&str> = lines.iter().map(String::as_str).collect();
        to_json(&self.0.analyze(&lines))
    }

    /// W57 (LANG-37): `analyze` with the furigana the source gives: a JSON
    /// array, one array per line of `{start, end, reading}` (UTF-16 offsets).
    #[wasm_bindgen(js_name = analyzeWithReadings)]
    pub fn analyze_with_readings(&self, lines: &str, readings: &str) -> Result<String, JsError> {
        let lines: Vec<String> = from_json(lines)?;
        let lines: Vec<&str> = lines.iter().map(String::as_str).collect();
        let readings: Vec<Vec<mitaii_core::lang::tagger::ReadingHint>> = from_json(readings)?;
        to_json(&self.0.analyze_with_readings(&lines, &readings))
    }

    /// The entries with these ids, as a JSON array. Unknown ids are skipped.
    pub fn entries(&self, ids: &[u32]) -> Result<String, JsError> {
        to_json(&self.0.entries(ids))
    }

    /// W60 (KNOW-15): the knowledge item of each entry, as a JSON array; "" for an unknown id.
    #[wasm_bindgen(js_name = itemKeys)]
    pub fn item_keys(&self, ids: &[u32]) -> Result<String, JsError> {
        to_json(&self.0.item_keys(ids))
    }

    /// Looks up written forms (a JSON array of strings). Returns a JSON object
    /// from each form that was found to its entries.
    pub fn lookup(&self, keys: &str) -> Result<String, JsError> {
        let keys: Vec<String> = from_json(keys)?;
        let found: BTreeMap<&str, Vec<Entry>> = keys
            .iter()
            .map(|key| (key.as_str(), self.0.entries(&self.0.pack().ids(key))))
            .filter(|(_, entries)| !entries.is_empty())
            .collect();
        to_json(&found)
    }

    /// Ids of the entries listed under a written form.
    pub fn ids(&self, key: &str) -> Vec<u32> {
        self.0.pack().ids(key)
    }

    pub fn has(&self, key: &str) -> bool {
        self.0.pack().contains(key)
    }

    /// What the engine offers for this language, as JSON (`LanguageInfo`).
    pub fn info(&self) -> Result<String, JsError> {
        to_json(&self.0.info())
    }

    /// Yomitan-style lookup at UTF-16 `offset` of `text`: JSON
    /// `{ start, end, text, entries, lemma?, reasons? }`, or "null".
    #[wasm_bindgen(js_name = lookupAt)]
    pub fn lookup_at(&self, text: &str, offset: u32) -> Result<String, JsError> {
        to_json(&self.0.lookup_at(text, offset))
    }

    /// The tokens of `line` (JSON array) with UTF-16 `start..end` made one
    /// word.
    pub fn resplit(&self, line: &str, start: u32, end: u32) -> Result<String, JsError> {
        to_json(&self.0.resplit(line, start, end))
    }

    /// DICT-18: searches the dictionary by written form, reading, romaji or
    /// pinyin, `*`/`?` pattern, or meaning (in this pack's own meanings).
    /// Returns JSON `{ hits: [{id, how, matched, exact, sense?, itemKey}], total, wildcard }`.
    pub fn search(&self, query: &str, limit: u32) -> Result<String, JsError> {
        to_json(&self.0.search(query, limit as usize, None))
    }

    /// As `search`, with meanings looked for in `meanings` (a gloss file
    /// loaded as a language, such as the learner's own language's).
    #[wasm_bindgen(js_name = searchWith)]
    pub fn search_with(&self, query: &str, limit: u32, meanings: &Language) -> Result<String, JsError> {
        to_json(&self.0.search(query, limit as usize, Some(&meanings.0)))
    }

    /// Builds what searching needs, so the first search is quick.
    #[wasm_bindgen(js_name = prepareSearch)]
    pub fn prepare_search(&self) {
        self.0.prepare_search(None);
    }

    /// As `prepareSearch`, with meanings from `meanings`.
    #[wasm_bindgen(js_name = prepareSearchWith)]
    pub fn prepare_search_with(&self, meanings: &Language) {
        self.0.prepare_search(Some(&meanings.0));
    }

    /// Sets the spans the learner marked as words (a JSON array of strings).
    #[wasm_bindgen(js_name = setUserWords)]
    pub fn set_user_words(&self, words: &str) -> Result<(), JsError> {
        self.0.set_user_words(from_json(words)?);
        Ok(())
    }
}

// ----------------------------------------------------------------- functions

/// Splits lines (a JSON array of strings) into words with no dictionary, for
/// a language that has no pack yet. Returns a JSON array of token arrays.
#[wasm_bindgen(js_name = splitWords)]
pub fn split_words(lines: &str) -> Result<String, JsError> {
    let lines: Vec<String> = from_json(lines)?;
    let lines: Vec<&str> = lines.iter().map(String::as_str).collect();
    to_json(&mitaii_core::lang::generic::analyze(
        &lines,
        &mitaii_core::dict::MemoryDictionary::default(),
    ))
}

/// W56: [`split_words`] for a known language without a pack: its normalised
/// item keys and the romanisation of its script (LANG-11, LANG-15).
#[wasm_bindgen(js_name = splitWordsIn)]
pub fn split_words_in(lang: &str, lines: &str) -> Result<String, JsError> {
    let lines: Vec<String> = from_json(lines)?;
    let lines: Vec<&str> = lines.iter().map(String::as_str).collect();
    to_json(&mitaii_core::lang::generic::analyze_in(
        lang,
        &lines,
        &mitaii_core::dict::MemoryDictionary::default(),
    ))
}

/// A meaning short enough for the quick popup, from an entry as JSON.
#[wasm_bindgen(js_name = shortGloss)]
pub fn short_gloss(entry: &str, max_length: Option<u32>) -> Result<String, JsError> {
    Ok(dict::short_gloss(
        &from_json::<Entry>(entry)?,
        max_length.map_or(dict::SHORT_GLOSS, |n| n as usize),
    ))
}

/// Numbered pinyin to tone marks: "shang4 ban1" → "shàng bān".
#[wasm_bindgen(js_name = pinyinMarks)]
pub fn pinyin_marks(numbered: &str) -> String {
    lang::zh::pinyin_marks(numbered)
}

/// A fresh knowledge record, as JSON.
#[wasm_bindgen(js_name = emptyRecord)]
pub fn empty_record(lang: &str, key: &str, at: f64) -> Result<String, JsError> {
    to_json(&knowledge::empty_record(lang, key, at as i64))
}

/// True when the event (JSON) cannot be applied to the record (JSON) alone
/// and the item's log must be replayed with it: an undo, a card removal, or
/// a lookup that may take the place of a glance just before it.
#[wasm_bindgen(js_name = eventNeedsHistory)]
pub fn event_needs_history(
    record: &str,
    event: &str,
    rules: Option<String>,
) -> Result<bool, JsError> {
    Ok(knowledge::needs_history(
        &from_json::<KnowledgeRecord>(record)?,
        from_json::<KnowledgeEvent>(event)?,
        &knowledge_rules(rules)?,
    ))
}

/// The record (JSON) after an event (JSON), as JSON. `rules` is JSON
/// knowledge rules, or undefined for the defaults. Throws for events that
/// cancel earlier ones (undo, cardRemoved,
/// see `eventNeedsHistory`): use `replayEvents` for those.
#[wasm_bindgen(js_name = applyEvent)]
pub fn apply_event(record: &str, event: &str, rules: Option<String>) -> Result<String, JsError> {
    to_json(
        &knowledge::apply_event(
            &from_json::<KnowledgeRecord>(record)?,
            from_json::<KnowledgeEvent>(event)?,
            &knowledge_rules(rules)?,
        )
        .map_err(err)?,
    )
}

/// Comprehension of a JSON array of states (null for words with no record).
#[wasm_bindgen]
pub fn comprehension(states: &str) -> Result<String, JsError> {
    to_json(&knowledge::comprehension(&from_json::<
        Vec<Option<KnowledgeState>>,
    >(states)?))
}

/// How long a popup must stay open before it counts as a glance.
#[wasm_bindgen(js_name = glanceMs)]
pub fn glance_ms() -> u32 {
    knowledge::GLANCE_MS
}

/// Cues from YouTube's `fmt=json3` captions, as JSON.
#[wasm_bindgen(js_name = parseYouTubeJson3)]
pub fn parse_youtube_json3(body: &str) -> Result<String, JsError> {
    to_json(&subtitles::parse_youtube_json3(body).map_err(err)?)
}

/// Cues from WebVTT or SubRip text, as JSON.
#[wasm_bindgen(js_name = parseVttOrSrt)]
pub fn parse_vtt_or_srt(body: &str) -> Result<String, JsError> {
    to_json(&subtitles::parse_vtt_or_srt(body))
}

#[wasm_bindgen(js_name = cleanText)]
pub fn clean_text(text: &str) -> String {
    subtitles::clean_text(text)
}

/// True for lines that describe sound instead of speech.
/// Index of the cue (in a JSON array of cues) showing at `time_ms`, or -1.
/// Pages use the copy in `@mitaii/engine/view`, which needs no JSON.
#[wasm_bindgen(js_name = findCueIndex)]
pub fn find_cue_index(cues: &str, time_ms: f64) -> Result<i32, JsError> {
    let cues: Vec<mitaii_core::subtitles::Cue> = from_json(cues)?;
    // Cue times are whole milliseconds, so rounding the time down changes no comparison.
    Ok(
        mitaii_core::subtitles::find_cue_index(&cues, time_ms.floor() as i64)
            .map_or(-1, |i| i as i32),
    )
}

#[wasm_bindgen(js_name = isNonSpeech)]
pub fn is_non_speech(text: &str) -> bool {
    subtitles::is_non_speech(text)
}

// ------------------------------------------------------------ subtitle files

fn parse_options(filename: Option<&str>, framerate: Option<f64>) -> ParseOptions<'_> {
    ParseOptions {
        filename,
        framerate,
    }
}

fn align_options(options: Option<String>) -> Result<AlignOptions, JsError> {
    options.map_or(Ok(AlignOptions::default()), |json| from_json(&json))
}

/// Decodes a subtitle file's bytes to text. `hint` is the subtitle's
/// language (BCP 47) or a country domain. Returns JSON
/// `{ text, encoding, source, hadErrors }`.
#[wasm_bindgen(js_name = decodeSubtitleBytes)]
pub fn decode_subtitle_bytes(bytes: &[u8], hint: Option<String>) -> Result<String, JsError> {
    to_json(&encoding::decode(bytes, hint.as_deref()))
}

/// Parses subtitle text in any supported format. Returns JSON
/// `{ format, cues, notes, framerate?, framerateAssumed }`.
#[wasm_bindgen(js_name = parseSubtitles)]
pub fn parse_subtitles(
    text: &str,
    filename: Option<String>,
    framerate: Option<f64>,
) -> Result<String, JsError> {
    to_json(
        &formats::parse_subtitles(text, &parse_options(filename.as_deref(), framerate))
            .map_err(err)?,
    )
}

/// Decodes and parses a subtitle file: `parseSubtitles`'s result plus
/// `encoding` and `encodingSource`.
#[wasm_bindgen(js_name = readSubtitleFile)]
pub fn read_subtitle_file(
    bytes: &[u8],
    filename: Option<String>,
    lang: Option<String>,
    framerate: Option<f64>,
) -> Result<String, JsError> {
    let options = parse_options(filename.as_deref(), framerate);
    to_json(&formats::read_subtitle_file(bytes, &options, lang.as_deref()).map_err(err)?)
}

/// The kind of archive the bytes are ("zip", "gzip", "tar", "rar",
/// "sevenZip", "bzip2", "xz"), or undefined.
#[wasm_bindgen(js_name = archiveKind)]
pub fn archive_kind(bytes: &[u8]) -> Result<Option<String>, JsError> {
    archive::archive_kind(bytes)
        .map(|k| {
            serde_json::to_value(k)
                .map_err(err)
                .map(|v| v.as_str().unwrap_or_default().to_owned())
        })
        .transpose()
}

/// The files in a zip, gzip or tar archive, as JSON `[{ name, size, isSubtitle }]`.
#[wasm_bindgen(js_name = listArchive)]
pub fn list_archive(bytes: &[u8]) -> Result<String, JsError> {
    to_json(&archive::list_archive(bytes).map_err(err)?)
}

/// One file's contents from an archive, by the name `listArchive` gave.
#[wasm_bindgen(js_name = extractArchive)]
pub fn extract_archive(bytes: &[u8], name: &str) -> Result<Vec<u8>, JsError> {
    archive::extract_archive(bytes, name).map_err(err)
}

/// Cues (JSON) moved by `offset_ms`, as JSON.
#[wasm_bindgen(js_name = shiftCues)]
pub fn shift_cues(cues: &str, offset_ms: f64) -> Result<String, JsError> {
    to_json(&timing::shift_cues(
        &from_json::<Vec<subtitles::Cue>>(cues)?,
        offset_ms.round() as i64,
    ))
}

/// Cues (JSON) stretched by `ratio` around `anchor_ms`, as JSON.
#[wasm_bindgen(js_name = retimeCues)]
pub fn retime_cues(cues: &str, ratio: f64, anchor_ms: f64) -> Result<String, JsError> {
    to_json(&timing::retime_cues(
        &from_json::<Vec<subtitles::Cue>>(cues)?,
        ratio,
        anchor_ms.round() as i64,
    ))
}

/// Aligns cues (JSON) to a reference track (JSON cues). `options` is JSON
/// `{ split?, splitPenalty?, detectFramerate? }`. Returns the alignment as JSON.
#[wasm_bindgen(js_name = alignToReference)]
pub fn align_to_reference(
    cues: &str,
    reference: &str,
    options: Option<String>,
) -> Result<String, JsError> {
    let cues: Vec<subtitles::Cue> = from_json(cues)?;
    let reference: Vec<subtitles::Cue> = from_json(reference)?;
    to_json(&align::align_to_reference(
        &cues,
        &reference,
        &align_options(options)?,
    ))
}

/// Aligns cues (JSON) to speech spans (JSON `[{ startMs, endMs }]`).
#[wasm_bindgen(js_name = alignToSpeech)]
pub fn align_to_speech(
    cues: &str,
    spans: &str,
    options: Option<String>,
) -> Result<String, JsError> {
    let cues: Vec<subtitles::Cue> = from_json(cues)?;
    let spans: Vec<Span> = from_json(spans)?;
    to_json(&align::align_to_spans(
        &cues,
        &spans,
        &align_options(options)?,
    ))
}

/// W63 (ACQ-23): cues (JSON) against the speech found in the stretches of the
/// video heard so far (both JSON `[{ startMs, endMs }]`). Returns a `HeardCheck` as JSON.
#[wasm_bindgen(js_name = checkHeard)]
pub fn check_heard(cues: &str, heard: &str, speech: &str) -> Result<String, JsError> {
    let cues: Vec<subtitles::Cue> = from_json(cues)?;
    let heard: Vec<Span> = from_json(heard)?;
    let speech: Vec<Span> = from_json(speech)?;
    to_json(&subtitles::heard::check_heard(&cues, &heard, &speech))
}

/// Cues (JSON) moved as an alignment (JSON) says, as JSON.
#[wasm_bindgen(js_name = applyAlignment)]
pub fn apply_alignment(cues: &str, alignment: &str) -> Result<String, JsError> {
    let cues: Vec<subtitles::Cue> = from_json(cues)?;
    let alignment: Alignment = from_json(alignment)?;
    to_json(&align::apply_alignment(&cues, &alignment))
}

/// Spans of speech in mono audio (samples in [-1, 1]) at `sample_rate` Hz,
/// as JSON `[{ startMs, endMs }]`.
#[wasm_bindgen(js_name = detectSpeech)]
pub fn detect_speech(samples: &[f32], sample_rate: f64) -> Result<String, JsError> {
    to_json(&vad::detect_speech(samples, sample_rate))
}

/// Finds speech in audio fed as it plays.
#[wasm_bindgen]
pub struct SpeechDetector(vad::SpeechDetector);

#[wasm_bindgen]
impl SpeechDetector {
    #[wasm_bindgen(constructor)]
    pub fn new(sample_rate: f64) -> SpeechDetector {
        SpeechDetector(vad::SpeechDetector::new(sample_rate))
    }

    /// Feeds more mono samples; returns the spans completed so far, as JSON.
    pub fn push(&mut self, samples: &[f32]) -> Result<String, JsError> {
        to_json(&self.0.push(samples))
    }

    /// Ends the audio; returns the spans still open, as JSON.
    pub fn finish(&mut self) -> Result<String, JsError> {
        to_json(&self.0.finish())
    }

    /// Starts over at `at_ms` (after a seek).
    pub fn reset(&mut self, at_ms: f64) {
        self.0.reset(at_ms.round() as i64);
    }
}

// ------------------------------------------------- knowledge: log and reasons

fn knowledge_rules(rules: Option<String>) -> Result<knowledge::Rules, JsError> {
    rules.map_or(Ok(knowledge::Rules::default()), |json| from_json(&json))
}

/// Rebuilds an item's record from its log: a JSON array of stored entries
/// (objects with `type` and `at`; entries of unknown kinds are skipped).
/// Returns the record as JSON, or "null" when no entry was usable.
#[wasm_bindgen(js_name = replayEvents)]
pub fn replay_events(
    lang: &str,
    key: &str,
    events: &str,
    rules: Option<String>,
) -> Result<String, JsError> {
    let values: Vec<serde_json::Value> = from_json(events)?;
    let (events, _skipped) = knowledge::parse_events(&values);
    to_json(&knowledge::replay(
        lang,
        key,
        &events,
        &knowledge_rules(rules)?,
    ))
}

/// The `card` events an item's word cards stand for and its log lacks
/// (DATA-02): `log` is a JSON array of the item's stored entries, `cards` a
/// JSON array of `CardHistory` (lang, key, created, reviews of at, rating and
/// stability). Returns the missing events as JSON, in time order.
#[wasm_bindgen(js_name = cardHistoryEvents)]
pub fn card_history_events(log: &str, cards: &str) -> Result<String, JsError> {
    let values: Vec<serde_json::Value> = from_json(log)?;
    let (events, _skipped) = knowledge::parse_events(&values);
    let cards: Vec<knowledge::store::CardHistory> = from_json(cards)?;
    to_json(&knowledge::store::missing_card_events(&events, &cards))
}

/// Why an item is in its state: the record as JSON (or undefined for none)
/// and the word's automatic class from `classifyTokens` (or undefined).
/// Returns the explanation as JSON.
#[wasm_bindgen(js_name = explainState)]
pub fn explain_state(
    record: Option<String>,
    auto_ignore: Option<String>,
) -> Result<String, JsError> {
    let record: Option<KnowledgeRecord> = record.map(|json| from_json(&json)).transpose()?;
    let auto_ignore: Option<knowledge::AutoIgnore> = auto_ignore
        .map(|name| serde_json::from_value(serde_json::Value::String(name)).map_err(err))
        .transpose()?;
    to_json(&knowledge::explain(record.as_ref(), auto_ignore))
}

// W35 (KNOW-11, KNOW-22): forgetting and the weekly sweep.

/// [`explain_state`] at a moment (`now`, ms since the epoch) with the rules
/// (JSON or undefined): adds the estimate after forgetting and says when a word
/// taken as known may be fading (KNOW-22).
#[wasm_bindgen(js_name = explainStateAt)]
pub fn explain_state_at(
    record: Option<String>,
    auto_ignore: Option<String>,
    now: f64,
    rules: Option<String>,
) -> Result<String, JsError> {
    let record: Option<KnowledgeRecord> = record.map(|json| from_json(&json)).transpose()?;
    let auto_ignore: Option<knowledge::AutoIgnore> = auto_ignore
        .map(|name| serde_json::from_value(serde_json::Value::String(name)).map_err(err))
        .transpose()?;
    to_json(&knowledge::explain_at(
        record.as_ref(),
        auto_ignore,
        now as i64,
        &knowledge_rules(rules)?,
    ))
}

/// How much of each record's estimate is left at `now` (KNOW-22): `records`
/// is a JSON array of records; returns a JSON array of `Decay`, one per record.
#[wasm_bindgen(js_name = decayOf)]
pub fn decay_of(records: &str, now: f64, rules: Option<String>) -> Result<String, JsError> {
    let records: Vec<KnowledgeRecord> = from_json(records)?;
    let rules = knowledge_rules(rules)?;
    let out: Vec<knowledge::Decay> = records
        .iter()
        .map(|r| knowledge::decay(r, now as i64, &rules))
        .collect();
    to_json(&out)
}

/// The words to offer in the weekly sweep (KNOW-11), at most `limit`, from a
/// JSON array of records. Returns a JSON array of `SweepItem`.
#[wasm_bindgen(js_name = sweepCandidates)]
pub fn sweep_candidates(
    records: &str,
    now: f64,
    rules: Option<String>,
    limit: u32,
) -> Result<String, JsError> {
    let records: Vec<KnowledgeRecord> = from_json(records)?;
    to_json(&knowledge::sweep_candidates(
        &records,
        now as i64,
        &knowledge_rules(rules)?,
        limit as usize,
    ))
}

/// The event recording a sweep answer about `record` (JSON): known
/// (confirmed) or not yet (the automatic change undone). "null" when the
/// record is no longer an assumption.
#[wasm_bindgen(js_name = sweepAnswer)]
pub fn sweep_answer(record: &str, known: bool, at: f64) -> Result<String, JsError> {
    let record: KnowledgeRecord = from_json(record)?;
    to_json(&knowledge::sweep_answer(&record, known, at as i64))
}

/// Names, numbers, interjections and junk in analysed lines (a JSON array of
/// token arrays): the same shape back, with a class name or null per token.
#[wasm_bindgen(js_name = classifyTokens)]
pub fn classify_tokens(lines: &str) -> Result<String, JsError> {
    let lines: Vec<Vec<lang::Token>> = from_json(lines)?;
    to_json(
        &lines
            .iter()
            .map(|line| knowledge::classify_line(line))
            .collect::<Vec<_>>(),
    )
}

/// Comprehension of analysed lines (JSON token arrays), given the learner's
/// records (a JSON object from item key to record; missing keys have none).
#[wasm_bindgen(js_name = linesComprehension)]
pub fn lines_comprehension(lines: &str, records: &str) -> Result<String, JsError> {
    let lines: Vec<Vec<lang::Token>> = from_json(lines)?;
    let records: BTreeMap<String, KnowledgeRecord> = from_json(records)?;
    to_json(&knowledge::comprehension_of_lines(&lines, &|key| {
        records.get(key).map(knowledge::ignore::ItemView::from)
    }))
}

/// Panics on purpose, so tests can check that the wrapper recovers from a
/// crashed module (PLAT-21). Harmless to ship: nothing else calls it.
#[wasm_bindgen(js_name = crashForTesting)]
pub fn crash_for_testing() {
    panic!("crash requested by a test");
}

// ------------------------------------------------------ languages (W1 additions)

/// What the engine offers for `lang` (BCP 47), as JSON (`LanguageInfo`).
/// `has_pack`: a dictionary pack is installed; `has_tokenizer`: its tokeniser
/// files are too.
#[wasm_bindgen(js_name = languageInfo)]
pub fn language_info(lang: &str, has_pack: bool, has_tokenizer: bool) -> Result<String, JsError> {
    to_json(&lang::language_info(lang, has_pack, has_tokenizer))
}

/// Numbered pinyin to zhuyin: "zhong1 guo2" → "ㄓㄨㄥ ㄍㄨㄛˊ".
#[wasm_bindgen(js_name = pinyinToZhuyin)]
pub fn pinyin_to_zhuyin(numbered: &str) -> String {
    lang::zhuyin::pinyin_to_zhuyin(numbered)
}

/// The tone of each numbered pinyin syllable (0 when it has none).
#[wasm_bindgen(js_name = pinyinTones)]
pub fn pinyin_tones(numbered: &str) -> Vec<u8> {
    lang::zhuyin::pinyin_tones(numbered)
}

/// Whether a compound whose parts have these knowledge states (a JSON array,
/// null for parts with no record) is likely understandable.
#[wasm_bindgen(js_name = likelyUnderstandable)]
pub fn likely_understandable(states: &str) -> Result<bool, JsError> {
    let states: Vec<Option<KnowledgeState>> = from_json(states)?;
    Ok(lang::likely_understandable(&states))
}

// ------------------------------------------- W34: subtitle cleanup, bilingual files

/// Cues (JSON) with notes for the hard of hearing, speaker names and music
/// symbols removed as `options` (JSON `CleanupOptions`) says (SUB-72), as
/// JSON. Cues with nothing spoken left are dropped.
#[wasm_bindgen(js_name = cleanupCues)]
pub fn cleanup_cues(cues: &str, options: &str) -> Result<String, JsError> {
    let cues: Vec<subtitles::Cue> = from_json(cues)?;
    let options: subtitles::cleanup::CleanupOptions = from_json(options)?;
    to_json(&subtitles::cleanup::cleanup_cues(&cues, &options))
}

/// Cues (JSON) with broken lines joined, over-long ones split and spaces
/// between Japanese or Chinese phrases tidied, as `options` (JSON
/// `NormaliseOptions`) says (SUB-73, W53), as JSON.
#[wasm_bindgen(js_name = normaliseCues)]
pub fn normalise_cues(cues: &str, options: &str) -> Result<String, JsError> {
    let cues: Vec<subtitles::Cue> = from_json(cues)?;
    let options: subtitles::normalise::NormaliseOptions = from_json(options)?;
    to_json(&subtitles::normalise::normalise_cues(&cues, &options))
}

/// A bilingual file's cues (JSON) split by script into two tracks (ACQ-29),
/// as JSON `{ parts: [{ script, lang?, cues }], pairedShare }`, or "null"
/// when the file is in one language.
#[wasm_bindgen(js_name = splitBilingual)]
pub fn split_bilingual(cues: &str) -> Result<String, JsError> {
    let cues: Vec<subtitles::Cue> = from_json(cues)?;
    to_json(&subtitles::bilingual::split_bilingual(&cues))
}

// ------------------------------------------------- W54: knowing words, wave 11

/// Compaction of one item's log (KNOW-26): `events` is a JSON array of its
/// stored entries in recorded order (entries of unknown kinds are kept and
/// never folded), `before` the cut-off in ms. Returns JSON `{ drop, add }`:
/// positions (in `events`) to delete and summary events to append.
#[wasm_bindgen(js_name = compactEvents)]
pub fn compact_events(
    lang: &str,
    key: &str,
    events: &str,
    rules: Option<String>,
    before: f64,
) -> Result<String, JsError> {
    let values: Vec<serde_json::Value> = from_json(events)?;
    // Positions of the entries this engine reads, so `drop` points into `events`.
    let mut positions = Vec::with_capacity(values.len());
    let mut parsed = Vec::with_capacity(values.len());
    for (i, v) in values.iter().enumerate() {
        if let Ok(event) = <KnowledgeEvent as serde::Deserialize>::deserialize(v) {
            positions.push(i);
            parsed.push(event);
        }
    }
    let mut c = knowledge::compact::compact(lang, key, &parsed, &knowledge_rules(rules)?, before as i64);
    for d in &mut c.drop {
        *d = positions[*d];
    }
    to_json(&c)
}

/// Reading and listening knowledge of a record (JSON), as JSON `Channels`
/// (KNOW-19).
#[wasm_bindgen(js_name = earChannels)]
pub fn ear_channels(record: &str) -> Result<String, JsError> {
    to_json(&knowledge::listening::channels(&from_json::<KnowledgeRecord>(record)?))
}

/// Words often missed by ear (KNOW-27) among `records` (JSON array), at most
/// `limit`, as JSON `MissedWord[]`.
#[wasm_bindgen(js_name = missedByEar)]
pub fn missed_by_ear(records: &str, limit: u32) -> Result<String, JsError> {
    let records: Vec<KnowledgeRecord> = from_json(records)?;
    to_json(&knowledge::listening::missed_by_ear(&records, limit as usize))
}

/// Reading and listening scores of analysed lines (LISTEN-02): `lines` as
/// `linesComprehension` takes them, `records` a JSON object of records by
/// item key. Returns JSON `TitleScores`.
#[wasm_bindgen(js_name = titleScores)]
pub fn title_scores(lines: &str, records: &str) -> Result<String, JsError> {
    let lines: Vec<Vec<lang::Token>> = from_json(lines)?;
    let records: BTreeMap<String, KnowledgeRecord> = from_json(records)?;
    to_json(&knowledge::listening::title_scores(&lines, &|key| records.get(key).cloned()))
}

/// The keys of a line (JSON array of item keys) that get an `inferred` event
/// when `looked_up` is looked up at `at` (KNOW-08); `records` a JSON object of
/// records by item key.
#[wasm_bindgen(js_name = inferenceTargets)]
pub fn inference_targets(looked_up: &str, line: &str, records: &str, at: f64) -> Result<String, JsError> {
    let line: Vec<String> = from_json(line)?;
    let records: BTreeMap<String, KnowledgeRecord> = from_json(records)?;
    to_json(&knowledge::infer::inference_targets(looked_up, &line, &|key| records.get(key).cloned(), at as i64))
}

/// The items a word's family hint may name (KNOW-20), as JSON `Relative[]`.
#[wasm_bindgen(js_name = familyRelatives)]
pub fn family_relatives(lang: &str, key: &str) -> Result<String, JsError> {
    to_json(&knowledge::family::relatives(lang, key))
}

/// A word's estimate lifted by its relatives' estimates (JSON array), never
/// to "known" (KNOW-20).
#[wasm_bindgen(js_name = familyEstimate)]
pub fn family_estimate(own: f64, relatives: &str) -> Result<f64, JsError> {
    Ok(knowledge::family::family_estimate(own, &from_json::<Vec<f64>>(relatives)?))
}
