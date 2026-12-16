# Reading accuracy of the burned-in subtitle reader

A benchmark of how well mitaii reads subtitles burned into the picture (SUB-44, wave 8, W40). Results,
model choice and reasons: `docs/burned-in-subtitles.md`, section 10.

**What is here (committed):**

- `sources.json`: the videos (YouTube and Bilibili ids) and the synthetic sets.
- `lines/*.json`: the checked text of every benchmark line, with its source and time (seconds). Each
  line was read by eye from its frame. `from` and `to` are the first and last scanned frame (0.5 s apart)
  that showed it. `unsure` marks the few where the picture leaves doubt, and
  `note` says why. An empty `text` means no subtitle is on screen. Those frames check that nothing is
  read from a logo, a sign or a shirt.
- `models.json`: the recognisers and detectors compared. They are PaddlePaddle's own ONNX exports on
  Hugging Face, Apache-2.0, pinned to a commit, with SHA-256.
- `capture.mjs`: captures the bands of the real videos again, with a hidden Chromium.
- `synthetic.mjs`: burns the synthetic lines into a CC BY video with ffmpeg and libass.
- `find-lines.ts`: starts a new source. It reads a scanned stretch and writes a draft, which is then
  checked by eye.
- `bench.ts`: runs the reader's own code on the bands and scores it.
- `vote.ts`: reads every scanned frame of the lines that stayed on screen (`from`–`to`) and
  measures voting across frames (`lib/ocr/text` `voteText`). It needs the scans from `capture.mjs scan`.
- `quantise.py`: makes the int8 recogniser compared in section 10. It is deterministic.

**What is not here.** The frames are other people's work, so they stay under `target/ocr-accuracy/`
and are never committed. They can be captured again from the sources and times.

## Running it

From the repository root, under the build lock, as every browser run (one browser at a time):

```sh
# 1. The bands of the real videos (hidden Chromium; YouTube, Bilibili from the network)
TMPDIR=$PWD/target/tmp flock target/.build.lock node packages/e2e/ocr-accuracy/capture.mjs lines
# 2. The synthetic bands (ffmpeg with libass; Noto fonts; background: see synthetic.mjs)
node packages/e2e/ocr-accuracy/synthetic.mjs
# 3. The models (pinned, checked), then the benchmark
flock target/.build.lock node packages/e2e/ocr-accuracy/bench.ts --fetch
```

For `vote.ts`, the scanned stretches the line lists were made from (frames every 0.5 s):

```sh
for a in "yt-zh-talk 20 260" "bili-ep32374 30 330" "yt-ja-street 40 335" "yt-de-street 20 220"; do
  set -- $a
  TMPDIR=$PWD/target/tmp flock target/.build.lock node packages/e2e/ocr-accuracy/capture.mjs scan $1 --from $2 --to $3 --step 0.5
done
flock target/.build.lock node packages/e2e/ocr-accuracy/vote.ts
```

Useful flags of `bench.ts`:

| Flag | Meaning |
|---|---|
| `--rec <id or folder>` / `--det <id or folder>` | another recogniser or detector (models.json id, or a folder with `inference.onnx` + `inference.yml`) |
| `--rec-for de=latin_PP-OCRv5_mobile_rec` | a recogniser for one language only |
| `--source a,b` / `--lang zh,ja` | only some sources or languages |
| `--raw` | without the text clean-up (`lib/ocr/text`), as the reader read before wave 8 |
| `--path boxes` | as the live reader reads (W38): line boxes from the text mask, then the recogniser |
| `--opt padX=0.5,padY=0` | reader options (`PaddleOptions`) |
| `--show errors\|all\|none` | print the lines read wrong, every line, or only the tables |
| `--tag name` | also write the rows to `target/ocr-accuracy/results/<name>.json` |

Scores: character error rate (edit distance over the true line's length, after NFKC, spaces removed),
the same without punctuation, exact lines, text read where there is none, and time per band on one
thread.

## Adding a source

1. Add it to `sources.json` (kind `youtube` or `bilibili`, language, `quality`, optional `band`).
2. `capture.mjs scan <id> --from 20 --to 220 --step 0.5`, then `node find-lines.ts <id>`.
3. Check every line of `target/ocr-accuracy/drafts/<id>.json` against its band by eye. Correct the
   text, mark doubtful lines `unsure`, and add a few frames without subtitles (empty `text`). Write the
   result to `lines/<id>.json`, one line per row.

The drafts come from the reader itself. A line the reader gets wrong in the same way in every frame
is only caught by the eye.
