//! One language, ready to analyse text: its dictionary pack plus, for
//! languages written without spaces, its tokeniser.

use std::cell::{OnceCell, RefCell};
use std::collections::HashMap;
use std::rc::Rc;

use crate::dict::{Entry, Found, Lookup, PackManifest};
use crate::lang::lookup::LookupAt;
use crate::lang::{
    LanguageInfo, LanguageSupport, Token, expressions, language_info, resplit, support_for,
};
use crate::pack::DictionaryPack;
use crate::search::{self, GlossCorpus, How, SearchHit, SearchResult, WordIndex};
use crate::tokenizer::Tokenizer;

/// How many written forms a language keeps decoded between analyses. A film's
/// subtitles use a few thousand; past the limit the memory is emptied and
/// fills again.
const REMEMBERED_KEYS: usize = 16_384;

/// The pack, plus the lookups already made. Captions repeat the same few
/// hundred words, and are often analysed one line at a time; decoding those
/// entries once makes a line-by-line caller as fast as one that sends a whole
/// track.
struct Remembering {
    pack: DictionaryPack,
    seen: RefCell<HashMap<Box<str>, Vec<Rc<Entry>>>>,
}

impl Lookup for Remembering {
    fn lookup(&self, key: &str) -> Vec<Rc<Entry>> {
        if let Some(hit) = self.seen.borrow().get(key) {
            return hit.clone();
        }
        let entries = self.pack.lookup(key);
        // Misses are cheap to repeat (the index answers them without
        // decoding anything) and plentiful: the phrase and cursor lookups
        // try many forms that do not exist. Remembering them would crowd out
        // the words.
        if entries.is_empty() {
            return entries;
        }
        let mut seen = self.seen.borrow_mut();
        if seen.len() >= REMEMBERED_KEYS {
            seen.clear();
        }
        seen.insert(key.into(), entries.clone());
        entries
    }

    fn grammar(&self) -> Option<&crate::grammar::Grammar> {
        self.pack.grammar()
    }
}

pub struct Language {
    dict: Remembering,
    tokenizer: Option<Tokenizer>,
    support: &'static dyn LanguageSupport,
    /// Spans the learner marked as words, longest first.
    user_words: RefCell<Vec<String>>,
    /// DICT-18: what a search needs beyond the pack's index, built on the
    /// first search.
    words: OnceCell<WordIndex>,
    /// DICT-18: every meaning in lower case, built on the first meaning
    /// search that uses this pack (or gloss file).
    glosses: OnceCell<GlossCorpus>,
}

impl Language {
    pub fn new(pack: DictionaryPack, tokenizer: Option<Tokenizer>) -> Self {
        let support = support_for(&pack.manifest().lang, tokenizer.is_some());
        Self {
            dict: Remembering {
                pack,
                seen: RefCell::default(),
            },
            tokenizer,
            support,
            user_words: RefCell::default(),
            words: OnceCell::new(),
            glosses: OnceCell::new(),
        }
    }

    pub fn lang(&self) -> &str {
        &self.manifest().lang
    }

    pub fn manifest(&self) -> &PackManifest {
        self.dict.pack.manifest()
    }

    pub fn pack(&self) -> &DictionaryPack {
        &self.dict.pack
    }

    /// Which analyser `analyze` uses: the language's own, or "generic" when
    /// there is none or its tokeniser was not supplied.
    pub fn analyzer(&self) -> &'static str {
        self.support.name()
    }

    /// What the engine offers for this language with the files it was given.
    pub fn info(&self) -> LanguageInfo {
        language_info(self.lang(), true, self.tokenizer.is_some())
    }

    /// Splits each line into tokens and attaches dictionary entries, keeps the
    /// learner's words together, and marks multi-word expressions.
    pub fn analyze(&self, lines: &[&str]) -> Vec<Vec<Token>> {
        let found = Found::new(&self.dict);
        let words = self.user_words.borrow();
        self.support
            .analyze(lines, self.tokenizer.as_ref(), &found)
            .into_iter()
            .zip(lines)
            .map(|(tokens, line)| {
                let mut tokens =
                    resplit::apply_user_words(self.support, line, tokens, &words, &found);
                expressions::mark(self.support, &mut tokens, &found);
                self.support.finish_line(&mut tokens, &found);
                tokens
            })
            .collect()
    }

    /// W57 (LANG-37): `analyze`, with the readings the source gives
    /// (furigana) deciding the words under them. `readings` holds each
    /// line's hints; a line without any is analysed as usual.
    pub fn analyze_with_readings(&self, lines: &[&str], readings: &[Vec<crate::lang::tagger::ReadingHint>]) -> Vec<Vec<Token>> {
        let found = Found::new(&self.dict);
        let mut out = self.analyze(lines);
        for (tokens, hints) in out.iter_mut().zip(readings) {
            if !hints.is_empty() && !crate::lang::tagger::apply_readings(tokens, hints, &found).is_empty() {
                self.support.finish_line(tokens, &found);
            }
        }
        out
    }

    /// The tokens of `line` with the text between UTF-16 offsets `start` and
    /// `end` made one word, as when the learner drags across it.
    pub fn resplit(&self, line: &str, start: u32, end: u32) -> Vec<Token> {
        let found = Found::new(&self.dict);
        let tokens = self.analyze(&[line]).remove(0);
        let mut tokens = resplit::force_span(self.support, line, tokens, start, end, &found);
        for t in &mut tokens {
            t.expression = None;
        }
        expressions::mark(self.support, &mut tokens, &found);
        self.support.finish_line(&mut tokens, &found);
        tokens
    }

    /// Sets the spans the learner marked as words; `analyze` keeps each of them
    /// together wherever it occurs.
    pub fn set_user_words(&self, words: Vec<String>) {
        *self.user_words.borrow_mut() = resplit::normalize_user_words(words);
    }

    /// Yomitan-style lookup: the longest text starting at UTF-16 `offset`
    /// that the dictionary knows, inflected forms included. `None` when the
    /// cursor is not on a letter or nothing matches.
    pub fn lookup_at(&self, text: &str, offset: u32) -> Option<LookupAt> {
        self.support
            .lookup_at(text, offset, &Found::new(&self.dict))
    }

    /// The entries with these ids, skipping ids that do not exist.
    pub fn entries(&self, ids: &[u32]) -> Vec<Entry> {
        ids.iter()
            .filter_map(|id| self.dict.pack.entry(*id))
            .collect()
    }

    /// W60 (KNOW-15): the knowledge item of each entry with these ids, as the
    /// analyser keys it; empty for an id that does not exist.
    pub fn item_keys(&self, ids: &[u32]) -> Vec<String> {
        let found = Found::new(&self.dict);
        ids.iter()
            .map(|id| self.dict.pack.entry(*id).map_or(String::new(), |e| self.support.entry_item_key_in(&e, &found)))
            .collect()
    }

    /// Searches the dictionary by written form, reading, romanisation,
    /// wildcard pattern or meaning (DICT-18, see `search.rs`). Meanings are
    /// looked for in `meanings` (a gloss file in the learner's language,
    /// loaded as a language of its own) or else in this pack.
    pub fn search(&self, query: &str, limit: usize, meanings: Option<&Language>) -> SearchResult {
        let words = self.words.get_or_init(|| WordIndex::build(self.pack(), self.lang()));
        let source = meanings.unwrap_or(self);
        let (found, total, wildcard) = search::search(self.pack(), self.lang(), words, || Some(source.gloss_corpus()), query, limit);
        let siblings = Found::new(&self.dict); // W60 (KNOW-15)
        let hits = found
            .into_iter()
            .filter_map(|(id, how, matched, exact, sense)| {
                let entry = self.dict.pack.entry(id)?;
                let how = match how {
                    How::Word | How::Reading if entry.headword == matched => How::Word,
                    How::Word | How::Reading if entry.reading.as_deref() == Some(matched.as_str()) => How::Reading,
                    How::Word | How::Reading => How::Form,
                    other => other,
                };
                Some(SearchHit {
                    id,
                    how,
                    matched,
                    exact,
                    sense,
                    item_key: self.support.entry_item_key_in(&entry, &siblings),
                })
            })
            .collect();
        SearchResult { hits, total, wildcard }
    }

    /// Builds what searching needs now, so the first search is quick.
    pub fn prepare_search(&self, meanings: Option<&Language>) {
        self.words.get_or_init(|| WordIndex::build(self.pack(), self.lang()));
        meanings.unwrap_or(self).gloss_corpus();
    }

    /// This pack's meanings in lower case, for meaning searches.
    pub fn gloss_corpus(&self) -> &GlossCorpus {
        self.glosses.get_or_init(|| GlossCorpus::build(self.pack()))
    }
}
