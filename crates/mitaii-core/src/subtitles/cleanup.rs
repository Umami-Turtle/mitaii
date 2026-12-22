//! Cleanup options for subtitle text (SUB-72): notes for the hard of
//! hearing ("[door slams]", "(laughs)", "（ドアの音）"), speaker names at the
//! start of a line ("JOHN:", "MANN 2:"), and music symbols ("♪").
//!
//! Cleanup is a view: it returns new cues and never touches the file's own
//! text, so turning an option off brings everything back.

use super::{Cue, CueRole, tidy_space};
use serde::{Deserialize, Serialize};

/// Which kinds of text to drop. All off leaves the text as it is.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct CleanupOptions {
    /// Notes in brackets for the hard of hearing: `[door slams]`, `(laughs)`,
    /// `（拍手）`, `［音楽］`, `【音乐】`. A line that is only such a note goes.
    pub hearing_impaired: bool,
    /// A speaker's name in capitals before a colon at the start of a line:
    /// `JOHN: Hello`, `- MANN 2: Ja.`
    pub speakers: bool,
    /// Music symbols (`♪ ♫ ♬ ♩`); the lyrics between them stay.
    pub music: bool,
}

impl CleanupOptions {
    pub fn any(&self) -> bool {
        self.hearing_impaired || self.speakers || self.music
    }
}

/// Bracket pairs that hold notes rather than speech.
const NOTE_BRACKETS: [(char, char); 6] = [
    ('[', ']'),
    ('(', ')'),
    ('（', '）'),
    ('［', '］'),
    ('【', '】'),
    ('〔', '〕'),
];

const MUSIC: [char; 4] = ['♪', '♫', '♬', '♩'];

/// Punctuation that sticks to the word before it: a space left in front of
/// it by a removed note goes too.
fn closes(c: char) -> bool {
    matches!(
        c,
        '.' | ',' | '!' | '?' | ';' | ':' | '…' | '。' | '、' | '！' | '？' | '，' | '」' | '』'
    )
}

/// `text` with every complete bracketed note removed (notes may span lines).
fn drop_notes(text: &str) -> String {
    let chars: Vec<char> = text.chars().collect();
    let mut out = String::with_capacity(text.len());
    let mut i = 0;
    while i < chars.len() {
        let c = chars[i];
        let close = NOTE_BRACKETS
            .iter()
            .find(|(open, _)| *open == c)
            .map(|(_, close)| *close);
        let end = close.and_then(|close| {
            chars[i + 1..]
                .iter()
                .position(|&d| d == close)
                .map(|p| i + 1 + p)
        });
        match end {
            Some(end) => {
                i = end + 1;
                // "Hello [laughs]." → "Hello." : drop the space before a note
                // that is followed by punctuation or the end of the line.
                let next = chars[i..].iter().find(|c| **c != ' ' && **c != '\t');
                if next.is_none_or(|&n| n == '\n' || closes(n)) {
                    while out.ends_with(' ') || out.ends_with('\t') {
                        out.pop();
                    }
                    while i < chars.len() && (chars[i] == ' ' || chars[i] == '\t') {
                        i += 1;
                    }
                }
            }
            None => {
                out.push(c);
                i += 1;
            }
        }
    }
    out
}

/// Length in bytes of a speaker prefix at the start of `line` ("JOHN: ",
/// "MANN 2: ", "DR. HOUSE:"), or 0. The name has capitals and no lower
/// case letters, so ordinary sentences with a colon stay.
fn speaker_prefix(line: &str) -> usize {
    let Some(colon) = line.find([':', '：']) else {
        return 0;
    };
    let name = &line[..colon];
    let letters = name.chars().filter(|c| c.is_alphabetic()).count();
    let ok = (2..=30).contains(&name.chars().count())
        && letters >= 2
        && name.chars().all(|c| {
            c.is_uppercase() || c.is_ascii_digit() || matches!(c, ' ' | '.' | '\'' | '-' | '’' | '&' | '#')
        })
        && name.split_whitespace().count() <= 4;
    if !ok {
        return 0;
    }
    let rest = &line[colon..];
    let colon_len = rest.chars().next().map_or(1, char::len_utf8);
    let after = &rest[colon_len..];
    // "10:30" or "A:B" are not names.
    if !(after.is_empty() || after.starts_with([' ', '\t'])) {
        return 0;
    }
    colon + colon_len + (after.len() - after.trim_start().len())
}

/// The dialogue dash a line may start with ("- ", "-", "– ").
fn dash_len(line: &str) -> usize {
    match line.chars().next() {
        Some(c @ ('-' | '–' | '—')) => {
            let after = &line[c.len_utf8()..];
            line.len() - after.trim_start().len()
        }
        _ => 0,
    }
}

/// One cue's text with the chosen kinds of text removed; empty when nothing
/// spoken is left.
pub fn clean_cue_text(text: &str, options: &CleanupOptions) -> String {
    if !options.any() {
        return text.to_owned();
    }
    let mut text = text.to_owned();
    if options.hearing_impaired {
        text = drop_notes(&text);
    }
    if options.music {
        text = text.chars().filter(|c| !MUSIC.contains(c)).collect();
    }
    let mut lines: Vec<String> = Vec::new();
    for line in text.lines() {
        let line = line.trim();
        let dash = dash_len(line);
        let (lead, mut body) = (&line[..dash], &line[dash..]);
        if options.speakers {
            body = &body[speaker_prefix(body)..];
        }
        let body = body.trim();
        // Nothing left but punctuation or a dash: the line was only a note.
        if !body.chars().any(char::is_alphanumeric) {
            continue;
        }
        lines.push(format!("{lead}{body}"));
    }
    // A dialogue dash only means something with two speakers on screen.
    if lines.len() == 1 {
        let only = &lines[0];
        let dash = dash_len(only);
        if dash > 0 {
            lines[0] = only[dash..].to_owned();
        }
    }
    tidy_space(&lines.join("\n"))
}

/// The speaker names a cleanup with `speakers` on takes off the lines of
/// `text` ("JOHN: Hi" gives "JOHN"), in order, each once (SUB-20).
pub fn speaker_names(text: &str) -> Vec<String> {
    let mut names: Vec<String> = Vec::new();
    for line in text.lines() {
        let line = line.trim();
        let body = &line[dash_len(line)..];
        let len = speaker_prefix(body);
        if len == 0 {
            continue;
        }
        let name = body[..len]
            .trim_end()
            .trim_end_matches([':', '：'])
            .trim()
            .to_owned();
        if !name.is_empty() && !names.contains(&name) {
            names.push(name);
        }
    }
    names
}

/// The cues with the chosen kinds of text removed. Cues with nothing spoken
/// left are dropped; word times are kept for the words that remain. A
/// speaker name taken off a line is kept as the cue's `speaker` when the
/// file named none (SUB-20), so the line can still say who speaks.
pub fn cleanup_cues(cues: &[Cue], options: &CleanupOptions) -> Vec<Cue> {
    if !options.any() {
        return cues.to_vec();
    }
    cues.iter()
        .filter_map(|cue| {
            // A sign in the picture is no speech to clean: "[Bäckerei]" stays (W63, SUB-23).
            if cue.role == Some(CueRole::Sign) {
                return Some(cue.clone());
            }
            let text = clean_cue_text(&cue.text, options);
            if text.is_empty() {
                return None;
            }
            if text == cue.text {
                return Some(cue.clone());
            }
            let words = cue.words.as_ref().map(|words| {
                words
                    .iter()
                    .filter(|w| !clean_cue_text(&w.text, options).is_empty())
                    .cloned()
                    .collect::<Vec<_>>()
            });
            let speaker = match &cue.speaker {
                Some(named) => Some(named.clone()),
                None if options.speakers => {
                    let names = speaker_names(&cue.text);
                    (!names.is_empty()).then(|| names.join(", "))
                }
                None => None,
            };
            Some(Cue {
                text,
                words: words.filter(|w| !w.is_empty()),
                speaker,
                ..cue.clone()
            })
        })
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    const ALL: CleanupOptions = CleanupOptions {
        hearing_impaired: true,
        speakers: true,
        music: true,
    };
    const NOTES: CleanupOptions = CleanupOptions {
        hearing_impaired: true,
        speakers: false,
        music: false,
    };

    #[test]
    fn drops_hearing_impaired_notes_in_any_bracket() {
        assert_eq!(clean_cue_text("[door slams]", &NOTES), "");
        assert_eq!(clean_cue_text("(laughs) Very funny.", &NOTES), "Very funny.");
        assert_eq!(clean_cue_text("Hello [laughs].", &NOTES), "Hello.");
        assert_eq!(clean_cue_text("Wait [sighs] for me.", &NOTES), "Wait for me.");
        assert_eq!(clean_cue_text("[Tür knallt]\nWer ist da?", &NOTES), "Wer ist da?");
        assert_eq!(clean_cue_text("（ドアが閉まる音）", &NOTES), "");
        assert_eq!(clean_cue_text("（田中）大丈夫？", &NOTES), "大丈夫？");
        assert_eq!(clean_cue_text("【音乐】", &NOTES), "");
        assert_eq!(clean_cue_text("［拍手］ありがとう", &NOTES), "ありがとう");
        // A note broken over two lines.
        assert_eq!(clean_cue_text("[thunder\nrumbling]\nRun!", &NOTES), "Run!");
        // An opening bracket with no close is left alone.
        assert_eq!(clean_cue_text("Say (it", &NOTES), "Say (it");
    }

    #[test]
    fn drops_speaker_names_in_capitals_only() {
        let speakers = CleanupOptions {
            speakers: true,
            ..Default::default()
        };
        assert_eq!(clean_cue_text("JOHN: Hello.", &speakers), "Hello.");
        assert_eq!(clean_cue_text("MANN 2: Ja.", &speakers), "Ja.");
        assert_eq!(clean_cue_text("DR. HOUSE: Lupus.", &speakers), "Lupus.");
        assert_eq!(
            clean_cue_text("- JOHN: Hi.\n- MARY: Hey.", &speakers),
            "- Hi.\n- Hey."
        );
        assert_eq!(clean_cue_text("ÄRZTIN: Atmen Sie.", &speakers), "Atmen Sie.");
        // Sentences, times and lower case stay.
        assert_eq!(clean_cue_text("Achtung: Gleis 3.", &speakers), "Achtung: Gleis 3.");
        assert_eq!(clean_cue_text("It is 10:30 now.", &speakers), "It is 10:30 now.");
        assert_eq!(clean_cue_text("OK", &speakers), "OK");
        assert_eq!(clean_cue_text("A:B", &speakers), "A:B");
    }

    #[test]
    fn drops_music_symbols_but_keeps_lyrics() {
        let music = CleanupOptions {
            music: true,
            ..Default::default()
        };
        assert_eq!(clean_cue_text("♪ Alle meine Entchen ♪", &music), "Alle meine Entchen");
        assert_eq!(clean_cue_text("♪♪", &music), "");
        assert_eq!(clean_cue_text("♫ la la ♫", &CleanupOptions::default()), "♫ la la ♫");
    }

    #[test]
    fn a_lone_dialogue_dash_goes_with_the_other_speaker() {
        assert_eq!(clean_cue_text("- [gasps]\n- Who's there?", &ALL), "Who's there?");
        assert_eq!(clean_cue_text("- JOHN: Hi.\n- (laughs)", &ALL), "Hi.");
    }

    #[test]
    fn cleans_whole_tracks_without_touching_the_original() {
        let mut with_words = Cue::new(0, 1000, "[Musik] Hallo");
        with_words.words = Some(vec![
            super::super::CueWord { text: "[Musik]".into(), start_ms: 0, conf: None },
            super::super::CueWord { text: " Hallo".into(), start_ms: 500, conf: None },
        ]);
        let cues = vec![
            Cue::new(0, 1000, "[Applaus]"),
            Cue::new(1000, 2000, "JOHN: Guten Tag."),
            Cue::new(2000, 3000, "Unverändert"),
            with_words,
        ];
        let clean = cleanup_cues(&cues, &ALL);
        assert_eq!(clean.len(), 3);
        assert_eq!(clean[0].text, "Guten Tag.");
        assert_eq!((clean[0].start_ms, clean[0].end_ms), (1000, 2000));
        assert_eq!(clean[1], cues[2]);
        assert_eq!(clean[2].text, "Hallo");
        assert_eq!(clean[2].words.as_ref().unwrap().len(), 1);
        assert_eq!(cues[0].text, "[Applaus]");
        assert_eq!(cleanup_cues(&cues, &CleanupOptions::default()), cues);
    }

    #[test]
    fn keeps_the_speaker_names_it_takes_off() {
        let mut named = Cue::new(2000, 3000, "ANNA: Ja.");
        named.speaker = Some("Anna (ASS)".into());
        let cues = vec![
            Cue::new(0, 1000, "JOHN: Guten Tag."),
            Cue::new(1000, 2000, "- MANN 2: Ja.\n- MARIA: Nein."),
            named,
            Cue::new(3000, 4000, "Es ist 10:30 Uhr."),
        ];
        let clean = cleanup_cues(&cues, &ALL);
        let speakers: Vec<_> = clean.iter().map(|c| c.speaker.as_deref()).collect();
        assert_eq!(speakers, vec![Some("JOHN"), Some("MANN 2, MARIA"), Some("Anna (ASS)"), None]);
        assert_eq!(clean[1].text, "- Ja.\n- Nein.");
        // With names left in the line, no speaker is made up.
        assert_eq!(cleanup_cues(&cues[..1], &NOTES)[0].speaker, None);
        assert_eq!(speaker_names("Hallo: wie geht's?"), Vec::<String>::new());
    }
}
