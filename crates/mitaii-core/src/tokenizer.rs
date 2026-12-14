//! Morphological analysis for languages written without spaces, by Lindera.
//!
//! The dictionary is handed over as bytes at run time (it is part of the
//! language pack), so nothing language-specific is compiled in.

use crate::lang::Morpheme;
use crate::lang::ja::morpheme_from_ipadic;
use lindera::dictionary::core::character_definition::CharacterDefinition;
use lindera::dictionary::core::connection_cost_matrix::ConnectionCostMatrix;
use lindera::dictionary::core::prefix_dictionary::PrefixDictionary;
use lindera::dictionary::core::unknown_dictionary::UnknownDictionary;
use lindera::dictionary::{Dictionary, Lattice, Metadata};
use lindera::mode::Mode;
use lindera::segmenter::Segmenter;
use std::borrow::Cow;
use std::cell::RefCell;
use std::sync::Arc;

/// The files of a built Lindera dictionary, in the order a pack lists them.
pub const TOKENIZER_FILES: [&str; 9] = [
    "metadata.json",
    "dict.trie",
    "dict.valsidx",
    "dict.vals",
    "dict.wordsidx",
    "dict.words",
    "matrix.mtx",
    "char_def.bin",
    "unk.bin",
];

pub struct TokenizerFiles {
    pub metadata: Vec<u8>,
    pub trie: Vec<u8>,
    pub vals_idx: Vec<u8>,
    pub vals: Vec<u8>,
    pub words_idx: Vec<u8>,
    pub words: Vec<u8>,
    pub matrix: Vec<u8>,
    pub char_def: Vec<u8>,
    pub unk: Vec<u8>,
}

impl TokenizerFiles {
    /// Takes the files in the order of [`TOKENIZER_FILES`].
    pub fn from_ordered(files: Vec<Vec<u8>>) -> Result<Self, TokenizerError> {
        let files: [Vec<u8>; 9] = files.try_into().map_err(|f: Vec<Vec<u8>>| {
            TokenizerError(format!("expected 9 tokeniser files, got {}", f.len()))
        })?;
        let [
            metadata,
            trie,
            vals_idx,
            vals,
            words_idx,
            words,
            matrix,
            char_def,
            unk,
        ] = files;
        Ok(Self {
            metadata,
            trie,
            vals_idx,
            vals,
            words_idx,
            words,
            matrix,
            char_def,
            unk,
        })
    }
}

#[derive(Debug)]
pub struct TokenizerError(pub String);

impl std::fmt::Display for TokenizerError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str(&self.0)
    }
}

impl std::error::Error for TokenizerError {}

pub struct Tokenizer {
    segmenter: Segmenter,
    /// Working memory for the search, reused from line to line.
    lattice: RefCell<Lattice>,
}

impl Tokenizer {
    pub fn new(files: TokenizerFiles) -> Result<Self, TokenizerError> {
        let err = |e: lindera::error::LinderaError| TokenizerError(e.to_string());
        let metadata = Metadata::load(&files.metadata).map_err(err)?;
        metadata.validate_format_version().map_err(err)?;
        let dictionary = Dictionary {
            prefix_dictionary: Arc::new(
                PrefixDictionary::load(
                    files.trie,
                    files.vals_idx,
                    files.vals,
                    files.words_idx,
                    files.words,
                )
                .map_err(err)?,
            ),
            connection_cost_matrix: Arc::new(
                ConnectionCostMatrix::load(files.matrix).map_err(err)?,
            ),
            character_definition: Arc::new(
                CharacterDefinition::load(&files.char_def).map_err(err)?,
            ),
            unknown_dictionary: Arc::new(UnknownDictionary::load(&files.unk).map_err(err)?),
            metadata: Arc::new(metadata),
        };
        Ok(Self {
            segmenter: Segmenter::new(Mode::Normal, dictionary, None),
            lattice: RefCell::default(),
        })
    }

    /// Calls `each` with every token's surface and detail fields.
    fn tokenize<T>(
        &self,
        line: &str,
        mut each: impl FnMut(&str, &mut dyn Iterator<Item = &str>) -> T,
    ) -> Vec<T> {
        let mut lattice = self.lattice.borrow_mut();
        // Lindera only fails on malformed dictionaries; a line it cannot
        // segment is shown unsegmented instead of failing the whole batch.
        let Ok(mut tokens) = self
            .segmenter
            .segment_with_lattice(Cow::Borrowed(line), &mut lattice)
        else {
            return Vec::new();
        };
        tokens
            .iter_mut()
            .map(|token| {
                let surface = token.surface.to_string();
                each(&surface, &mut token.details_iter())
            })
            .collect()
    }

    /// Morphemes with IPADIC-style fields (Japanese).
    pub fn morphemes(&self, line: &str) -> Vec<Morpheme> {
        self.tokenize(line, |surface, details| {
            morpheme_from_ipadic(surface, details)
        })
    }

    /// Surface forms only (Chinese).
    pub fn segment(&self, line: &str) -> Vec<String> {
        self.tokenize(line, |surface, _| surface.to_owned())
    }
}
