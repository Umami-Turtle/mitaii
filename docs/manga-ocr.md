# Reading manga pages from their pictures

MANGA-02, MANGA-04, MANGA-12, MANGA-13 · W49, wave 10 · 2026-12-20; manga-ocr, small kana, side text,
reading on import, scanned PDFs: W59, wave 11, section 9

What the manga page reader does, which models it uses and why, what was measured, and what is left.
The code is in `packages/extension/lib/ocr/manga/`; the manga page (W48) calls it through
`lib/ocr/manga/index.ts` (`mangaOcr().status`, `.prepare`, `.readPage`).

Each claim is marked **Tested** (measured or run here), **Documented** (taken from a source listed
at the end) or **Assumed**.

## 1. In short

- **One model set, shared with the subtitle reader.** PaddleOCR PP-OCRv6: the tiny text detector
  and the small recogniser, Apache-2.0, 23.1 MB, from PaddlePaddle's Hugging Face repositories,
  pinned to a commit and checked by SHA-256 (the `ppocr-v6-small` set of `lib/ocr/catalog.ts`). A
  learner who already reads burned-in subtitles downloads nothing more, and the reverse. Nothing is
  bundled; the licence is shown before the download (`status().licence`).
- **Our own layout between the two models.** The detector finds text anywhere on the page; mitaii's
  geometry (`layout.ts`) turns its regions into blocks (a bubble, a caption, a sound effect), decides
  each block's direction, finds its columns or lines from the ink, keeps the furigana out of them and
  finds it beside them, and orders blocks for reading. Each column is read turned a quarter to the
  left; each furigana run is read on its own and attached to the kanji beside it as `ruby`.
- **Measured** (synthetic pages, 36 pages, Node, one thread; section 4): character error rate (CER)
  6.2 % for Japanese vertical, 4.9 % Japanese horizontal, 2.9 % traditional Chinese vertical, 0.0 %
  simplified Chinese horizontal, 1.8 % German; no bubble missed or invented; furigana 70 of 128
  readings found right (17 wrong); 3–5 s a page on one thread. Pepper&Carrot (real comic pages,
  horizontal lettering): 2.8 % CER for Chinese and 4.0 % for German on the speech found, with sound
  effects, signs and notes mostly not found (section 4.3).
- **A better Japanese recogniser exists.** manga-ocr (Apache-2.0) read the same Japanese bubbles at
  0.1 % CER when given each bubble's box (section 5), against our 6.2 %. It is 117 MB more, takes
  about 1.5 s a bubble on one thread, and gives one string per bubble (no column coordinates, no
  furigana readings). Proposed as an optional download that reads the text of the bubbles our layout
  finds (section 8): an owner decision.
- The reader runs in a Web Worker on the manga page (the page never freezes), one page at a time,
  cancellable; the worker closes after a minute without reads to give its memory back.

## 2. Candidates

Searched December 2026 (Hugging Face, GitHub, the JMangaBench leaderboard; sources at the end).

| Model | What it does | Licence | Size (smallest usable) | Languages | Here |
|---|---|---|---|---|---|
| PaddleOCR PP-OCRv6 tiny det + small rec | text regions anywhere; reads a line | Apache-2.0 | 1.8 + 21.2 MB | zh, ja, Latin, … | **chosen**, measured |
| manga-ocr base (kha-white; onnx-community export) | reads one bubble crop (ViT encoder + BERT decoder) | Apache-2.0 | int8: 87 + 29.6 MB | ja | measured on true bubble boxes (section 5) |
| Baberu OCR (genshiai-daichi) | reads one bubble crop (DINOv2 + small decoder) | Apache-2.0 | int4/int8: 122 MB | ja, zh, en | **Documented** only (JMangaBench composite 94.94) |
| manga-ocr-charspot-nano / -small, nar-small (muscgab) | per-character boxes, scores and reading order, furigana removed | **CC BY-NC-SA 4.0** | nano 6.9 MB | ja | not measured: non-commercial, optional download only by owner rule |
| MangaDReC-v1 | full page pipeline (uses PP-OCRv6 itself) | Apache-2.0 | PyTorch, no ONNX | ja | not usable in a browser |
| comic-text-detector (dmMaze; Mokuro's detector) | text blocks and lines on manga pages | code GPL-3.0, weights unclear | — | ja | not used: licence |
| comic-text-and-bubble-detector (ogkalu) | bubbles and free text (RT-DETR-v2) | Apache-2.0 | int8: 11.1 MB | any | not measured; candidate for telling bubbles from side text |

JMangaBench_Read v1.3.3 (muscgab, **Documented**): Hayai v2.7 98.72, manga-ocr-base-CPT-flex 97.48,
nar-small 97.29, charspot-small 97.17, charspot-nano 95.75, Baberu v1.1 93.38, manga-ocr 90.27.
These are scores on real manga crops; ours could not be placed on that benchmark (its data is
Manga109-s, which is not openly licensed).

## 3. How a page is read

1. **Detection** (`reader.ts`): the page scaled so its longer side is 1280–2048 px (multiples of 32);
   DB post-processing at threshold 0.2, box threshold 0.45, unclip 1.5. On a 1080 × 1520 page about
   0.6–1 s on one thread (**Tested**, loaded machine).
2. **Layout** (`layout.ts`, no model):
   - regions grouped into blocks: neighbours of about one character size (ratio ≤ 1.8), then thin
     regions (furigana the detector found alone) joined to the column they lie beside;
   - direction: the area of upright against wide regions, the language's habit when even
     (Japanese and traditional Chinese vertical);
   - the ink is read without the art: only glyph-sized patches (≤ 1.8 characters, not touching the
     window's edge) count, so bubble outlines, panel borders and screentone patches drop out;
   - the character size from the widths of the ink runs across the block, weighted by their ink (the
     furigana's thin runs do not pull it down);
   - columns (lines) from those runs: the run with most ink joined with its neighbours while they fit
     in a character, cut at valleys, thin runs on the furigana side left to the furigana search; each
     line then grown along its axis over a last `！` or `。` the detector missed, stopping at an outline;
   - no block of characters under 7 px (screentone came out as rows of dots), no line longer than 32
     characters (speed lines). These two limits took a traditional Chinese page from 221 recogniser
     calls to 31 (46 → 5.6 s a page, **Tested**);
   - blocks in reading order: rows top to bottom, right to left (left to right for languages written
     horizontally).
3. **Recognition**: each column cut out and turned a quarter to the left (its top on the left), as
   PaddleOCR reads vertical text. On exact column crops of the synthetic pages this read Japanese at
   0.3–0.9 % CER and traditional Chinese at 0.0 %; turned to the right, 98.8 %; characters cut apart
   and set side by side upright, 5.2 % (**Tested**, W49's first measurements). Lines with a mean
   score under 0.5, and blocks with no letter or digit, are dropped.
4. **Furigana** (MANGA-04, Japanese only): small glyphs in the strip right of each column (above a
   horizontal line), grouped into runs; dakuten and a bold glyph's edge are told apart by size and
   distance. Each run is read on its own, turned like a column; when that gives no kana (a kana or
   two alone, turned, reads as digits or letters), it is read again with its glyphs set upright side
   by side. A reading is kept only when it is all kana. It goes to the kanji whose centres lie beside
   the run: the recogniser's output steps give each character's position along the column
   (`ctc.ts`), so `ruby` holds `{line, start, end, reading}` in the line's UTF-16 offsets. Furigana is
   never in `lines`.
5. **Side text** (MANGA-12): a block whose characters are 1.8 times the page's dialogue size or more
   (a sound effect), or 0.72 times or less with drawing around it and no furigana (a note over the
   art), gets confidence 0.2 and is left out unless `sideText: true` is asked. The dialogue size is
   the median character size of the page's blocks, weighted by their characters.
6. **Confidence**: per block, the recogniser's mean character score weighted by line length.
7. **Coordinates**: `linesCoords` are each column's or line's corners in page pixels, clockwise from
   the top left, cut to its own ink (not the detector's box), as Mokuro gives them.

### Running it

- `worker.ts`: ONNX Runtime Web (WebAssembly) in a Web Worker started by the manga page on the first
  read; several threads when the page is cross-origin isolated, one otherwise (extension pages are
  not); no WebGPU (the hidden test browsers have no GPU to measure it on, so it is not used,
  **Assumed** slower to start than it gains for 23 MB of small models).
- `protocol.ts`: one page at a time in order; a cancelled read stops before the next block; the worker is
  closed after a minute without reads (about 0.3 GB of WebAssembly memory, **Assumed** from the
  subtitle reader's measurements) and a crash fails the pending reads with a plain message.
- `install.ts`: the files go into the subtitle reader's database (`mitaii-ocr`), checked by SHA-256;
  a file already stored is not fetched again, so a cancelled or failed download goes on from the next
  file; the set is usable only once every file is stored.

## 4. Measurements

### 4.1 The benchmark

- **Synthetic pages** (`packages/e2e/manga-ocr/make-pages.py`): 36 pages of 1080 × 1520 px with
  panels, line art, screentone, speed lines, hatching, bubbles with tails and captions, set in Noto
  Sans CJK and Noto Serif CJK (SIL OFL) at several weights: Japanese vertical with furigana on 60 %
  of the bubbles (14 pages), Japanese horizontal (4), traditional Chinese vertical (6), simplified
  Chinese horizontal (6), German horizontal with capitals (6); sound effects (bold, turned,
  outlined) and small side text on most pages; a third of the pages scaled down and saved as JPEG, a
  quarter blurred. The truth is where each block, column and furigana run was drawn.
- **Pepper&Carrot** (`packages/e2e/manga-ocr/pepper-carrot.py`): the published Japanese, simplified
  Chinese and German pages of episodes 1–4 (David Revoy, CC BY 4.0; translations by the community,
  same licence), 36 pages of about 1200 × 1660 px; the truth is the text of each episode's SVG source.
  All three languages are lettered horizontally there; many blocks are sound effects, and some
  Japanese pages keep English signs.
- Scoring (`packages/e2e/manga-ocr/score.mjs`): blocks matched by overlap (synthetic) or by text
  (Pepper&Carrot); CER is the edit distance after NFKC with spaces removed, a missed block counting
  in full; furigana counted as (base characters, reading) pairs; side text counted as kept apart when
  its block's confidence is 0.25 or less.

### 4.2 Synthetic pages (Node, one thread, `ppocr-v6-small+manga-1`)

| Set | Pages | CER | Bubbles exact | Lines as drawn | Missed / invented | Furigana right (wrong) | Side text kept apart / leaked (of) | s / page |
|---|---|---|---|---|---|---|---|---|
| ja vertical | 14 | 6.2 % | 72/102 | 189/247 | 0 / 0 | 70/128 (17) | 10 / 2 (24) | 4.5 |
| ja horizontal | 4 | 4.9 % | 24/31 | 59/71 | 0 / 0 | 13/23 (2) | 6 / 1 (9) | 3.6 |
| zh-Hant vertical | 6 | 2.9 % | 55/61 | 111/124 | 0 / 0 | — | 12 / 1 (22) | 3.8 |
| zh-Hans horizontal | 6 | 0.0 % | 43/43 | 86/86 | 0 / 0 | — | 10 / 1 (18) | 3.0 |
| de horizontal | 6 | 1.8 % | 39/42 | 86/92 | 0 / 0 | — | 7 / 0 (11) | 2.6 |

(**Tested**, 2026-12-20; the machine was shared with five other builds, so the times are upper
bounds.)

What is still wrong in Japanese: a last `！`, `い` or `ね` lost at a column's end; small kana read as
large ones (っ/つ, ょ/よ, also in furigana); a sound effect next to a bubble read into it; furigana
read as a column of its own when a light font's strokes made the character size come out too small;
furigana that touches a caption box's border (a quirk of the generator, which leaves captions no room
for it) not found.

### 4.3 Pepper&Carrot (Node, one thread)

The pages' SVG sources do not say which text is speech. Blocks of fewer than five characters or of
capital Latin letters only (SHH, PLOP, the English labels on the potion bottles) are counted as side
text (`sideByText` in score.mjs); what is left still holds long sound effects (カラカラカラ…,
唰唰唰…), poster text, footnotes, the episode's credit line, and in Japanese some English kept in the
same block as the Japanese. So two figures: all of that as the truth, and the error rate over the
blocks found.

| Set | Pages | Blocks of "speech" found | CER on those | CER, all | Exact | Invented | s / page |
|---|---|---|---|---|---|---|---|
| ja (horizontal) | 12 | 36/48 | 13.8 % | 32.5 % | 24 | 5 | 2.3 |
| zh-Hans (horizontal) | 12 | 30/43 | 2.8 % | 29.7 % | 25 | 4 | 2.0 |
| de (horizontal) | 12 | 35/52 | 4.0 % | 27.1 % | 31 | 3 | 2.3 |

(**Tested**.) The blocks not found are almost all sound effects, signs and notes, which this lettering
draws by hand or at an angle. Reading errors seen in speech: け read as ナ, ず as す, 别 as 別, 口 as
ロ, small ァ as ア, a stray digit before a bubble, the number of dots in `...`; two bubbles next to each
other joined into one block (German, episode 4, first page).

### 4.4 In the browsers

The extension's test build in hidden Chromium 159 and Firefox 162: the reader in its Web Worker on the
manga page, one thread (extension pages are not cross-origin isolated), the models downloaded from
Hugging Face by `prepare()`. The machine was shared with five other workers' test runs (load
average 15–20), so the times are upper bounds. **Tested**, 2026-12-20.

`packages/e2e/wave10-manga-ocr.mjs` on the page kept in the repository (`fixtures/demo-ja.png`,
three vertical bubbles with furigana):

| | Chromium 159 | Firefox 162 |
|---|---|---|
| Download, 23.1 MB | 2.6 s | 2.7 s |
| First read (loads the models) | 7.6 s | 8.3 s |
| Next read of the same page | 6.3 s | 6.6 s |
| Longest frame on the page while reading | 17 ms | 18 ms |
| Bubbles, order, CER | 3, in order, 0.0 % | 3, in order, 0.0 % |
| Columns inside their bubble, no furigana in the text | yes | yes |
| Furigana readings right | 9 of 11 | 9 of 11 |
| A read cancelled, then the next one | `AbortError`, then 3 bubbles | the same |

The readings counted right include 今日 read as きよう (small kana counted as large; section 4.2).

`packages/e2e/manga-ocr-bench.mjs` on the 36 synthetic pages (each read through `readPage` with
`sideText: true`): every figure of section 4.2 except the time comes out the same in both browsers,
to the character. Seconds a page with the models loaded:

| Set | Node | Chromium 159 | Firefox 162 |
|---|---|---|---|
| ja vertical | 4.5 | 4.7 | 6.2 |
| ja horizontal | 3.6 | 3.6 | 5.1 |
| zh-Hant vertical | 3.8 | 3.4 | 5.5 |
| zh-Hans horizontal | 3.0 | 2.8 | 3.6 |
| de horizontal | 2.6 | 2.8 | 2.7 |

The first page, which loads the models, took 7.2 s in Chromium and 14.5 s in Firefox; the download
took 3.0 s and 4.8 s. The Firefox run came while the machine was busiest, so its times are the more
pessimistic ones.

## 5. manga-ocr on the same Japanese bubbles

manga-ocr base, the onnx-community int8 export (encoder 87 MB, decoder 29.6 MB; vocabulary from
kha-white/manga-ocr-base), greedy decoding, each bubble and caption cut out at its true box with
6 px around (`target/wave10/w49/dev/mo.ts`, not in the repository):

| Set | Bubbles | CER | Exact | ms / bubble (one thread) |
|---|---|---|---|---|
| ja vertical | 102 | 0.1 % (one `〜` for `～`) | 101/102 | 1 695 |
| ja horizontal | 31 | 0.0 % | 31/31 | 1 253 |

(**Tested**.) It leaves furigana out by itself (it was trained to), but does not read it, and gives
one string per bubble: the columns' coordinates and the furigana readings would still come from our
reader. The boxes were the true ones, so this is its best case; our layout found every bubble of the
synthetic pages (no missed or invented blocks), which is what such a combination would use. The
pages are rendered with ordinary fonts, close to manga-ocr's own synthetic training data; on real
scans its JMangaBench score (90.27) is below the newer models'.

## 6. Licences

- Models downloaded: PaddleOCR PP-OCRv6 tiny detector and small recogniser, Apache-2.0
  (PaddlePaddle). Not bundled. No mirroring needed: Hugging Face serves them from PaddlePaddle's own
  repositories, pinned to commits.
- Optional download since wave 11: manga-ocr (Apache-2.0, Maciej Budyś (kha-white); trained on
  Manga109-s and CC-100), its licence, author and data shown before the download. Not bundled.
- Benchmark: Noto Sans CJK and Noto Serif CJK (SIL OFL 1.1) for the synthetic pages; the one page
  kept in the repository (`packages/e2e/manga-ocr/fixtures/demo-ja.png`, 26 KB) is generated with
  them. Pepper&Carrot pages (CC BY 4.0, David Revoy and translators) are downloaded by the script into
  `target/` and not kept in the repository; the script writes their credit next to them.

## 7. Tested, documented, assumed

- **Tested**: the numbers in sections 3–5; unit tests for the layout (column order, joining split
  regions, furigana runs, limits), turning and stacking, CTC positions and furigana assignment, side
  text, the catalog, the download (progress, resume, damaged file, cancel), the worker protocol with
  a fake reader (order, cancel, idle close, crash, model change) and the page reader with fake
  sessions; the browser check (section 4.4).
- **Documented**: the candidates' licences, sizes and JMangaBench scores (sources below); PaddleOCR's
  support for vertical text.
- **Assumed**: that the synthetic pages stand for real scans (fonts, furigana size and placement are
  regular; real lettering is more varied, and handwritten side text is not represented); WebGPU not
  being worth it for these models; the worker's memory.

## 8. Left, and ideas

- ~~manga-ocr for the text of Japanese bubbles~~: built in wave 11 (section 9.1).
- charspot-nano (6.9 MB, per-character boxes, very good scores) is non-commercial: allowed only as an
  optional download with its licence shown (owner rule); not measured.
- A bubble detector (ogkalu's, Apache-2.0, 11 MB) would tell bubbles from text over the art better
  than character size does (MANGA-12).
- Handwritten side text is not represented in the benchmark and is read poorly when it is read.
- Furigana: about half of the readings are found; small kana in readings are often read as large
  ones.

## 9. Wave 11 (W59): manga-ocr in the reader, small kana, side text, reading on import, scans

MANGA-18, MANGA-04, MANGA-12, MANGA-16, MANGA-02, READ-24, MANGA-15, MANGA-17 · W59 · 2026-12-20

### 9.1 manga-ocr as an optional Japanese download (MANGA-18)

- **What is downloaded.** The onnx-community export of manga-ocr base, int8 (encoder 86 967 767 bytes,
  decoder 29 627 936; commit `f9023406bb2f6b17df67bc4a327c56ecd20611f0`), and the vocabulary from
  kha-white/manga-ocr-base (24 072 bytes, commit `aa6573bd10b0d446cbf622e29c3e084914df9741`): 116.6 MB
  in all, each file pinned and checked by SHA-256 (`MANGA_OCR` in `lib/ocr/manga/catalog.ts`). It is
  offered on the manga page under "Reading pages from their pictures" with its size, its licence
  (Apache-2.0), its author (Maciej Budyś, kha-white) and its training data (Manga109-s, CC-100), and
  can be removed there. Files over 8 MiB come in ranges of 8 MiB kept as they arrive, so a download
  that stops goes on from the last whole part; the file is checked whole before it is stored
  (`fetch-parts.ts`). Nothing had to be converted or hosted elsewhere: Hugging Face serves both
  repositories. (**Tested**: unit tests; the browser check cut the connection in the encoder's fourth
  part and the next download asked for the encoder from byte 25 165 824 on.)
- **How it reads.** Our layout still finds the blocks, columns, furigana and reading order. For a
  Japanese page (not a scanned book, section 9.5), each block of at most 90 characters that is not
  side text is cut out (the block and its columns, 0.3 em around) with everything outside its columns
  painted white, so neighbours' text and the furigana are not read; when more than a quarter of the
  block's ink lies outside the columns found, the layout missed a column and the whole box is read
  instead. manga-ocr reads the cut-outs one at a time, greedily, at most 1.5 tokens per character our
  reader found plus 8. Its text replaces ours unless ours is mostly Latin letters, it wrote nothing,
  or it left out one of our lines (less than half of that line's letters found in its text, in
  order); it is then split back into our columns by aligning the two texts, and our furigana are
  kept. A page read this way says so (`engine: ppocr-v6-small+manga-ocr+manga-2`).
- **Pages read before** can be read again with it: the reading screen offers "Read N pages again with
  manga-ocr" for pages read without it (pages the learner corrected and Mokuro text are left alone),
  in the background with the volume's reading job.
- **Which export** (Node 26, ONNX Runtime Web 1.31.1's wasm backend, one thread, 61 blocks of 8
  vertical and 8 horizontal synthetic pages at their true boxes; `target/wave11/w59/dev/mo.ts`):

  | Export | Download | Blocks at once | CER | ms / block | encoder / decoder ms |
  |---|---|---|---|---|---|
  | int8 | 116.6 MB | 1 | 0.0 % | 1 204 | 796 / 405 |
  | int8 | 116.6 MB | 4 | 0.0 % | 1 733 | 1 215 / 513 |
  | q4 | 92.6 MB | 1 | 0.0 % | 4 830 | 2 391 / 2 435 |
  | q4f16 | 73.8 MB | 1 | does not load: ONNX Runtime's wasm backend refuses the decoder's float16 Cast | | |

  (**Tested**, on a machine shared with other test runs.) int8, one block at a time: batching only
  pads the shorter texts on one thread. The browsers use the same wasm kernels; the browser check
  reads with int8. Run in the page's worker; a decoder with a key-value cache would cut decoding,
  about a third of the time, several times, but none is published and making one needs torch
  (MANGA-21).
- **Accuracy and time** (Node, one thread, `ppocr-v6-small+manga-2` with and without manga-ocr):

  Synthetic pages (same 36 pages as section 4.2):

  | Set | Pages | Page reader alone: CER | exact blocks | with manga-ocr: CER | exact blocks |
  |---|---|---|---|---|---|
  | ja vertical | 14 | 6.4 % | 72/102 | 4.2 % | 88/102 |
  | ja horizontal | 4 | 2.0 % | 25/31 | 0.3 % | 30/31 |
  | zh-Hant vertical | 6 | 0.5 % | 58/61 | (Japanese only) | |
  | zh-Hans horizontal | 6 | 0.0 % | 43/43 | | |
  | de horizontal | 6 | 0.0 % | 42/42 | | |

  Pepper&Carrot (section 4.3; speech found, CER on it, CER of all speech):

  | Set | Page reader alone | with manga-ocr |
  |---|---|---|
  | ja | 36/48, 13.5 %, 32.3 % | 35/48, 12.6 %, 32.2 % |
  | zh-Hans | 30/43, 2.8 %, 29.7 % | |
  | de | 36/52, 0.7 %, 21.6 % (wave 10: 35/52, 4.0 %, 27.1 %) | |

  (**Tested**, `target/wave11/w59/dev/run.ts`.) The page reader's own gains since section 4 come
  from the layout fixes of section 9.8 (horizontal Japanese 4.9 → 2.0 %, traditional Chinese 2.9 →
  0.5 %, German 1.8 → 0.0 %, German Pepper&Carrot 4.0 → 0.7 % on the speech found). With manga-ocr,
  what is left in vertical Japanese is mostly furigana next to a bubble's outline read as a column
  (MANGA-22) and twice a first column the layout did not find. An earlier version that read the whole
  box got 3.9 % on vertical pages but 51 % on horizontal ones (one block decoded dots for 94 s), and
  read neighbours' text and furigana into bubbles; one that always masked to the columns got 5.2 %
  (it erased columns the layout missed) and dropped whole lines on Pepper&Carrot (16.1 %).

  **Time.** These runs shared the machine with other workers' browser checks, so their times are
  upper bounds: about 5–9 s a page for the page reader alone, and manga-ocr adding about 1.2 s a
  bubble measured quietly (the export table above), 2–3 s a bubble under load (vertical pages: 35 s
  a page, horizontal 13 s, Pepper&Carrot Japanese 7 s against 4 s). In the browsers (the browser check's
  `read`, one thread, also under load): the demo page took 3.7 s alone and 7.0 s with manga-ocr (its
  first read loads it) in Chromium 159, 3.8 s and 7.7 s in Firefox 162; the synthetic page `ja-v-00`
  6.0 s and 18.4 s in Chromium, 5.7 s and 17.2 s in Firefox; both pages read without an error either
  way, in both browsers. (**Tested**, 2026-12-20.)

### 9.2 Furigana and small kana (MANGA-04)

Checked against the synthetic pages' readings (151 in 18 pages): a size rule (a kana under 0.7 of the
column's character size is small) made things worse on readings, whose characters are about 12 px:
ほんとう became ほんとぅ and きよう stayed. It is not used for furigana. Instead, where the dictionary
is consulted (the page view and word lists, `lib/manga/kana.ts`), a reading that differs from an
entry's reading only by small kana (きよう, しよう) takes the entry's reading (きょう): readings
right go from 83 to 85 of 151 on those pages, the two 今日 read きよう. 51 readings are still not
found: most are furigana next to a bubble's outline, whose ink makes their run too wide to be taken
for furigana, so they are read as a column (はなびきれい beside 花火、綺麗). (**Tested**; since solved for
most of them, section 10.1.)

### 9.3 Sound effects and side notes on the page (MANGA-12)

Pages are read with side text kept (`sideText: true`) and marked `side`; the reading screen's page
settings have "Sound effects and side notes" (off by default). On, they are drawn with a dashed
outline and the title "Sound effect or side note: read with less certainty"; they are never counted
in word lists, reading progress or cards' word counts. (**Tested**: unit tests; the browser check.)

### 9.4 Reading on import, a volume's language (MANGA-02, MANGA-16)

The import options say the pages' language (as the files say, else the learned language; or one
chosen) and, when the page reader for it is downloaded, offer "Read the pages as they are imported":
each imported volume joins one background queue on the manga page (one page at a time, paused and
resumed from the library, carried over when the page is opened again). Edit has the language too; a
volume whose language changes can have its pages read again (pages read from pictures only; Mokuro
text and corrected pages stay). (**Tested**: unit tests; the browser check.)

### 9.5 Scanned PDFs (READ-24)

A PDF without text chosen in the reader now opens in the manga reader as a book volume
(`document: true`) and its pages are read there in the background. Why there and not as text in the
reader: the scan stays visible with the text over it, so a misread word can be seen against the page
and corrected where it is; pages are read one by one while the learner already reads; word lists,
cards and progress work per page. The reader would have to wait for the whole book, and a misread
word could not be checked. For books the layout allows lines of up to 160 characters, and manga-ocr
is not used (it reads one bubble at a time). (**Tested**: the browser check reads a scanned German
page.)

### 9.6 CBR (MANGA-15), measured (added since, section 10.4)

libarchive.js 2.0.2 (MIT; libarchive, BSD-2-Clause) would add 1.07 MB to the extension (0.51 MB
compressed): `libarchive.wasm` 1 002 547 bytes, its worker 61 634, its loader 8 085. A 100 MB CBR
(RAR 4, pictures stored, 573 pages; written by `target/wave11/w59/cbr/make-rar.mjs` and checked with
`unrar t`) opened in 0.61 s, listed in 0.05 s, gave its first page in 3 ms and all pages in 0.54–0.69
s, with 590–690 MB of memory (the archive is copied into wasm memory) (Node 26, one run each,
**Tested**). Not measured: compressed RAR (only WinRAR's `rar` writes it), RAR 5, the browsers.

### 9.7 Pictures in a large backup (MANGA-17): "Save the library" instead (built since, section 10.5)

The backup design (W51's `extras`, W52's book copies) fits text well, and W52 copies each book once
into the backup database. Pictures do not fit it: the export zip is built and read whole in memory
(`zipSync`, `unzipSync`), and a downloaded backup is one JSON text with a 300 MB limit for books,
while one volume is 50–300 MB and a library several GB. Copying the pictures into local backups would
double the space they take, for files the learner already has. Proposed instead (MANGA-20): "Save
the library" writing each volume as a CBZ with a `.mokuro` file beside it (text, corrections,
readings), streamed to disk, which the import already reads back.

### 9.8 Leftovers

- **Mokuro's corner order**: Mokuro 0.2.5 writes `lines_coords` as comic-text-detector makes them,
  `cv2.boxPoints` sorted into top-left, top-right, bottom-right, bottom-left (`get_mini_boxes`;
  read in Mokuro 0.2.5's wheel), possibly a little turned. Our reader takes each line's bounding box
  from the four points, so the order does not matter; a unit test reads such a turned line.
- **Two bubbles joined** (Pepper&Carrot, German, episode 4, first page): the two bubbles' lines were
  0.6 em apart, within the distance that joins lines. Lines are now kept apart when a line of ink
  runs across most of the gap between them (the bubbles' outlines, or art). (**Tested**: unit test;
  the page now gives two blocks.)
- **A bubble's column taken for a sound effect's furigana** (synthetic page ja-v-00): a piece beside
  a much bigger one is furigana only if no piece of its own size lies beside it as another column.

## 10. Wave 12 (W65): furigana at the outline, hand-drawn text, pages that are not comics, CBR, saving

Everything here is **Tested** on the pages named unless it says otherwise. The models are the same; only
what mitaii does before and after them changed.

### 10.1 Furigana next to a bubble's outline (MANGA-22, MANGA-04)

Furigana that touch the outline used to disappear with it (one patch of ink), or made the column look
too wide to be furigana. Now the outline is found as a smooth curve along the strip beside a column and
cut away before the strip is read (`layout.ts`), ink outside the bubble's own paper is left out, and a
column that swallowed its furigana is cut in two at the valley between them. On the 18 synthetic pages:

| | before | after |
|---|---|---|
| readings right (of 151) | 83 | 101 |
| readings found by the layout | 114 | 133 |
| wrong characters, vertical Japanese | 5.7 % | 6.4 % |
| wrong characters, horizontal Japanese | 2.0 % | 2.0 % |

The vertical text got slightly worse (0.7 points): on a few crowded pages a cut goes through a column.

### 10.2 Handwritten side text and drawn effects (MANGA-12)

`make-pages.py` now also makes pages with handwritten side notes and effects drawn as shapes, turned and
outlined. How much of it is found, and how much of what is found is right to the letter:

| | handwritten: found | right | wrong characters | drawn effects: found | right | wrong characters |
|---|---|---|---|---|---|---|
| German | 30 of 33 | 16 | 23.0 % | 9 of 11 | 0 | 64.6 % |
| Chinese | 32 of 36 | 25 | 16.9 % | 6 of 16 | 4 | 40.0 % |
| Japanese | 44 of 66 | 21 | 26.4 % | 2 of 9 | 1 | 57.1 % |

Speech on the same pages: 5.6 % wrong characters. So handwritten notes are a help and drawn effects are
mostly guesses: both stay off by default, dashed, titled as less certain and out of every count, and the
switch says so in words. No model trained for drawn effects with an open licence was found (**Assumed**:
not an exhaustive search).

### 10.3 Pages that are not comics (OCR-08, READ-24)

A screenshot of a chat, a game, a sign or a scanned book page went through the bubble layout, which joins
what is near and orders right to left. `text-layout.ts` is a second layout for them: regions into lines,
lines into paragraphs, columns one after the other, a chat's messages from the top down. It does not look
for dark ink on white paper. On 101 paragraphs in the pictures `make-texts.py` makes (chats, games, signs, books; Japanese,
Chinese, German):

| | comic layout | page layout |
|---|---|---|
| wrong characters | 60.1 % | 2.5 % |
| paragraphs found whole | 47 of 101 | 99 of 101 |
| pairs of neighbours in the right order | 30 of 79 | 75 of 79 |

By kind: chats 0.2 %, signs 0.0 %, books 2.6 %, games 7.8 % (known limit: the short lines of a German game
menu are joined into one). Furigana in the books: 84 of 102 right, 8 wrong. The layout is chosen by where
a picture comes from: pasted pictures and scanned books use the page layout, comics keep the bubble one,
and "Pages of text, not a comic" in a volume's settings changes it.

A pasted picture becomes a page of the day's "Screenshots" volume. When its text is plainly in another
language than the volume's, the page says so and offers to read it again as that language.

A scanned PDF or an EPUB of pictures chosen in the reader now asks for its language first, with a guess
from its title and data, and opens on the manga page as before (section 9.5). A chapter that is only a
picture in a book with text gets "Read the text in this picture": the text goes under the picture and
into the book's word lists.

### 10.4 CBR, CB7 and CBT (MANGA-15, MANGA-01)

Read with libarchive (BSD-2-Clause) through libarchive.js 2.0.2 (MIT), 1.07 MB in the extension, loaded in
a worker only when such a file is opened. Its own worker is not used: it opens the archive again for each
picture. Ours reads the pictures in the archive's order, one at a time. Files made with RAR 6.24, 100 MB
and 573 pages, imported in the browsers (RAR 4 stored and compressed, RAR 5 solid):

| | time | memory added | longest frame |
|---|---|---|---|
| Firefox 162 | 8.7–18.1 s | 80–253 MB | 34–150 ms |
| Chromium 159 | 11.3–17.6 s | 78–162 MB | 66–483 ms |

Locked and damaged files are refused, each with its own message.

### 10.5 Saving the library (MANGA-20 with MANGA-17)

"Save the library as files" writes each volume as a CBZ (pictures as they are) and a `.mokuro` file with
the text, corrections, readings, settings and place. Where the browser can write to a folder (Chromium)
it goes there and a second save only renews the text; elsewhere (Firefox) each volume is a download with
its text inside. The CBZ is a Blob made of small headers and the stored pictures, so nothing large is held
in memory. A volume over 4 GB is refused. Importing the files gives everything back.

## Sources

- PaddleOCR PP-OCRv6 models: https://huggingface.co/PaddlePaddle/PP-OCRv6_tiny_det_onnx,
  https://huggingface.co/PaddlePaddle/PP-OCRv6_small_rec_onnx (Apache-2.0)
- PaddleOCR 3.0 technical report (vertical text support): https://arxiv.org/abs/2507.05595
- manga-ocr: https://github.com/kha-white/manga-ocr, https://huggingface.co/kha-white/manga-ocr-base,
  ONNX export https://huggingface.co/onnx-community/manga-ocr-base-ONNX (Apache-2.0)
- Baberu OCR: https://huggingface.co/genshiai-daichi/baberu-ocr (Apache-2.0)
- muscgab models and JMangaBench_Read: https://huggingface.co/muscgab, https://github.com/muscgab
  (models CC BY-NC-SA 4.0)
- comic-text-detector: https://github.com/dmMaze/comic-text-detector (GPL-3.0)
- comic-text-and-bubble-detector: https://huggingface.co/ogkalu/comic-text-and-bubble-detector
  (Apache-2.0)
- Pepper&Carrot: https://www.peppercarrot.com (CC BY 4.0)
- Noto CJK fonts: https://github.com/notofonts/noto-cjk (SIL OFL 1.1)
