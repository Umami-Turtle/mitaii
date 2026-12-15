/**
 * ACQ-13: which of a video's tracks to show, and why.
 *
 * Every adapter (YouTube, Bilibili, Netflix, the any-site adapter, local files) lists its tracks
 * through the session; the session asks `chooseTrack` for each line. The order:
 *
 * 1. the track the learner chose for this title before (always wins);
 * 2. the right language (the target language for the subtitles, the learner's own for the
 *    translation line);
 * 3. what kind of track it is: subtitles made by people, then closed captions (they follow the
 *    audio too; their sound notes are hidden by the cleanup options), then translated subtitles
 *    (machine translation, or written apart from the audio), then speech recognition; tracks with
 *    only on-screen text ("forced") last;
 * 4. where it came from (the site's own list before a file seen on the network);
 * 5. the order the adapter listed them in (each adapter puts the site's own default first).
 *
 * The reason comes back as a key and values, so the subtitle manager can say "chosen because …".
 */
import { sameLanguage } from '../language-guess.ts';
import type { SourceInfo, SourceOrigin } from '../protocol.ts';

/**
 * What kind of track it is.
 * - `subtitles`: made by people, in the language spoken or a language of their own;
 * - `cc`: closed captions / subtitles for the deaf (sound notes, speaker names);
 * - `translated`: a translation that does not follow the audio word for word (machine translation);
 * - `auto`: speech recognition;
 * - `forced`: only on-screen text and foreign-language parts.
 */
export type TrackKind = 'subtitles' | 'cc' | 'translated' | 'auto' | 'forced';

const KIND_RANK: Record<TrackKind, number> = { subtitles: 0, cc: 1, translated: 2, auto: 3, forced: 4 };
const ORIGIN_RANK: Record<SourceOrigin, number> = { site: 0, page: 1, network: 2, online: 3, file: 4, picture: 5 };

/** Words in a track's name that tell its kind, in the languages sites label tracks in most. */
const KIND_WORDS: [TrackKind, RegExp][] = [
  ['forced', /\bforced\b|on-screen text only|nur eingeblendet|erzwungen|\bforcé|強制|仅屏幕|僅螢幕/i],
  ['translated', /machine[- ]translat|auto[- ]?translat|automatisch übersetzt|maschinell übersetzt|übersetzung durch|traduction automatique|自动翻译|機械翻訳|自動翻訳|ai翻译/i],
  ['auto', /auto[- ]?generated|\(auto(?:matic)?\)|automatisch erstellt|automatisch generiert|speech recognition|spracherkennung|自动生成|自動生成|自动识别|ai字幕|音声認識/i],
  ['cc', /\bSDH\b|\[CC\]|\(CC\)|\bCC\b|closed captions?|for the deaf|hearing[- ]impaired|für hörgeschädigte|hörgeschädigt|sourds et malentendants|聴覚障害|听障/i],
];

/** The track's kind: as the adapter said, otherwise read from its name; made by people when nothing says otherwise. */
export function kindOf(info: Pick<SourceInfo, 'label'> & { kind?: TrackKind }): TrackKind {
  if (info.kind) return info.kind;
  return KIND_WORDS.find(([, re]) => re.test(info.label))?.[0] ?? 'subtitles';
}

/** A track as the choice sees it. */
export type Candidate = Pick<SourceInfo, 'id' | 'label' | 'lang' | 'origin' | 'lines' | 'error'> & {
  kind?: TrackKind;
  /** A track that fills while the video plays (read from the picture): never picked by itself. */
  live?: boolean;
};

/** Why a track was chosen, as a key of the `subs.choice.*` texts and its values. */
export type ChoiceReason =
  | { why: 'remembered' }
  /** One language of a file that holds two (ACQ-29). */
  | { why: 'split' }
  | { why: 'best'; kind: TrackKind; lang?: string; others: number }
  | { why: 'only'; kind: TrackKind; lang?: string }
  | { why: 'fallback'; kind: TrackKind; lang?: string; missing: TrackKind };

export interface Choice {
  id: string;
  reason: ChoiceReason;
}

export interface ChoiceInput {
  candidates: Candidate[];
  /** The language this line wants. */
  lang: string;
  /** The track the learner chose for this title before, when it is listed. */
  rememberedId?: string;
  /** Tracks that cannot be used for this line (the other line's track). */
  exclude?: string[];
}

/** The best track for one line, with the reason; undefined when no track is in its language. */
export function chooseTrack({ candidates, lang, rememberedId, exclude = [] }: ChoiceInput): Choice | undefined {
  const usable = candidates.filter((c) => !c.error && !exclude.includes(c.id));
  const remembered = rememberedId ? usable.find((c) => c.id === rememberedId) : undefined;
  if (remembered) return { id: remembered.id, reason: { why: 'remembered' } };
  const matching = usable
    .map((c, order) => ({ c, order, kind: kindOf(c) }))
    .filter(({ c }) => !c.live && sameLanguage(c.lang, lang))
    // An empty track (loaded with no lines) is worth less than any track with lines.
    .sort((a, b) => Number(a.c.lines === 0) - Number(b.c.lines === 0) || KIND_RANK[a.kind] - KIND_RANK[b.kind] || ORIGIN_RANK[a.c.origin] - ORIGIN_RANK[b.c.origin] || a.order - b.order);
  const best = matching[0];
  if (!best) return undefined;
  const shown = { kind: best.kind, lang: best.c.lang };
  if (matching.length === 1) return { id: best.c.id, reason: { why: 'only', ...shown } };
  // Picked a lesser kind only because nothing better is there: say what is missing.
  if (best.kind === 'translated' || best.kind === 'auto' || best.kind === 'forced') return { id: best.c.id, reason: { why: 'fallback', ...shown, missing: 'subtitles' } };
  return { id: best.c.id, reason: { why: 'best', ...shown, others: matching.length - 1 } };
}
