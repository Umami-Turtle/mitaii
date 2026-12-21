/**
 * MANGA-10: a volume's word list, made from its stored text. The bubbles are analysed in batches (a
 * volume holds a few thousand), each bubble's lines joined first (MANGA-05) and its furigana choosing
 * the reading (MANGA-04), exactly as the reading screen reads them, so the counts agree with what the
 * popup shows. The list is kept with a fingerprint of the text and made again only when the text
 * changed (a correction, a page read from its picture, an import of Mokuro output).
 */
import type { Entry, Token } from '@mitaii/engine/view';
import { send, type AnalyzeResult } from '../protocol.ts';
import { rubyReading, withRubyReading } from '../reader/words.ts';
import type { MangaVolume } from './library.ts';
import { readingOrder } from './order.ts';
import { entryForScanReading, sameButSmallKana } from './kana.ts';
import { getWordList, putWordList, textsOf } from './store.ts';
import { joinBlock, rubySpansOf } from './text.ts';
import type { MangaPageText } from './types.ts';
import { buildWordList, textFingerprint, type AnalysedBubble, type MangaWordList } from './wordlist.ts';

/** About this many characters go to the engine at once. */
const BATCH_CHARS = 4000;

export interface WordListOptions {
  analyze?: (lang: string, lines: string[]) => Promise<AnalyzeResult>;
  entries?: (lang: string, ids: number[]) => Promise<Entry[]>;
  signal?: AbortSignal;
  onProgress?: (done: number, total: number) => void;
  /** Make it again even when the text has not changed. */
  fresh?: boolean;
}

interface Pending {
  page: number;
  block: number;
  text: string;
  rubies: ReturnType<typeof rubySpansOf>;
}

/** The bubbles of a volume in reading order, each joined. */
export function bubblesOf(texts: ReadonlyMap<number, MangaPageText>, lang: string, direction: MangaVolume['direction']): Pending[] {
  const out: Pending[] = [];
  for (const page of [...texts.keys()].sort((a, b) => a - b)) {
    const text = texts.get(page)!;
    for (const block of readingOrder(text.blocks, direction)) {
      const b = text.blocks[block]!;
      // W59 (MANGA-12): sound effects and side notes are unsure: not in word lists
      if (b.side) continue;
      const joined = joinBlock(b, lang);
      if (!joined.text.trim()) continue;
      out.push({ page, block, text: joined.text, rubies: rubySpansOf(b, joined) });
    }
  }
  return out;
}

/** Furigana over a word choose its reading, and the dictionary entry with that reading. */
export async function applyRubies(tokens: Token[][], bubbles: readonly Pending[], lang: string, entries: (lang: string, ids: number[]) => Promise<Entry[]>): Promise<void> {
  if (!/^ja(-|$)/i.test(lang)) return;
  const changes: { bubble: number; index: number; reading: string }[] = [];
  bubbles.forEach((b, bubble) => {
    if (!b.rubies.length) return;
    tokens[bubble]?.forEach((token, index) => {
      if (!token.isWord) return;
      const reading = rubyReading(token, b.rubies);
      if (reading && reading !== token.reading && !(token.reading && sameButSmallKana(reading, token.reading))) changes.push({ bubble, index, reading });
    });
  });
  if (!changes.length) return;
  const ids = [...new Set(changes.flatMap((c) => tokens[c.bubble]![c.index]!.entryIds ?? []))];
  let found: Entry[] = [];
  try {
    found = ids.length ? await entries(lang, ids) : [];
  } catch {
    // The reading still changes; the entry stays the engine's first.
  }
  const byId = new Map(found.map((e) => [e.id, e]));
  for (const { bubble, index, reading } of changes) {
    const token = tokens[bubble]![index]!;
    const own = (token.entryIds ?? []).map((id) => byId.get(id)).filter((e): e is Entry => Boolean(e));
    const scan = entryForScanReading(token, reading, own);
    tokens[bubble]![index] = withRubyReading(token, scan.reading, scan.entry);
  }
}

/** The volume's word list: the stored one when its text is unchanged, otherwise made and stored. */
export async function wordListOf(volume: Pick<MangaVolume, 'id' | 'lang' | 'pages' | 'direction'>, options: WordListOptions = {}): Promise<MangaWordList> {
  const texts = await textsOf(volume.id);
  const fingerprint = textFingerprint(texts, volume.lang);
  if (!options.fresh) {
    const stored = await getWordList(volume.id);
    if (stored && stored.fingerprint === fingerprint && stored.lang === volume.lang) return stored;
  }
  const analyze = options.analyze ?? ((lang: string, lines: string[]) => send({ type: 'analyze', lang, lines }));
  const entries = options.entries ?? ((lang: string, ids: number[]) => send({ type: 'entries', lang, ids }));
  const bubbles = bubblesOf(texts, volume.lang, volume.direction);
  const analysed: AnalysedBubble[] = [];
  let at = 0;
  options.onProgress?.(0, bubbles.length);
  while (at < bubbles.length) {
    options.signal?.throwIfAborted();
    const batch: Pending[] = [];
    let chars = 0;
    while (at < bubbles.length && (batch.length === 0 || chars + bubbles[at]!.text.length <= BATCH_CHARS)) {
      chars += bubbles[at]!.text.length;
      batch.push(bubbles[at++]!);
    }
    const result = await analyze(volume.lang, batch.map((b) => b.text));
    const tokens = batch.map((_, i) => [...(result.lines[i] ?? [])]);
    await applyRubies(tokens, batch, volume.lang, entries);
    batch.forEach((b, i) => analysed.push({ page: b.page, block: b.block, text: b.text, tokens: tokens[i]!, classes: result.classes?.[i] ?? undefined }));
    options.onProgress?.(at, bubbles.length);
  }
  const list = buildWordList(volume.id, volume.lang, fingerprint, analysed, texts.size);
  await putWordList(list);
  return list;
}
