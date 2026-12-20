//! Measures the line normalisation rules (SUB-73) on real subtitle files:
//! how many cues each rule changes, and every change, so a reader can judge
//! whether it is right. Not run by the tests (the files are not in the
//! repository); see docs/architecture.md, "Fixing, exporting and tidying lines".
//!
//!   cargo run -p mitaii-core --example normalise_measure -- <file.srt>...

use mitaii_core::subtitles::formats::{parse_subtitles, ParseOptions};
use mitaii_core::subtitles::normalise::{normalise_report, NormaliseOptions};

fn main() {
    let rules = [
        ("cjkSpaces", NormaliseOptions { cjk_spaces: true, ..Default::default() }),
        ("splitLong", NormaliseOptions { split_long: true, ..Default::default() }),
        ("joinBroken", NormaliseOptions { join_broken: true, ..Default::default() }),
    ];
    for path in std::env::args().skip(1) {
        let text = std::fs::read_to_string(&path).expect("readable UTF-8 file");
        let parsed = parse_subtitles(&text, &ParseOptions { filename: Some(&path), framerate: None }).expect("a subtitle file");
        let cues = parsed.cues;
        println!("== {path}: {} cues", cues.len());
        for (name, options) in &rules {
            let (out, report) = normalise_report(&cues, options);
            println!("  {name}: {} cues after; {report:?}", out.len());
            for cue in &out {
                if !cues.iter().any(|c| c.text == cue.text && c.start_ms == cue.start_ms) {
                    println!("    {:>7} {}", cue.start_ms, cue.text.replace('\n', " / "));
                }
            }
        }
    }
}
