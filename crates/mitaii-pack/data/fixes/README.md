# Corrections to dictionary entries (DICT-25)

One file per language, `<lang>.tsv`, applied when its pack is built (`src/fixes.rs`). mitaii's "Report a mistake"
page writes a ready line into each report; add it here after checking it, and correct the entry at its source too.
The build says when a line no longer finds what it corrects: the source has changed, so take the line out.

Five columns, separated by tabs; `#` starts a comment line:

| Column | |
|---|---|
| headword | as the pack lists it |
| reading | empty: whatever its reading |
| what | `meaning`, `reading` or `remove` |
| now | the meaning or reading to correct, its glosses joined with `; `; empty for a missing meaning |
| should be | the right text; empty takes the meaning out |
