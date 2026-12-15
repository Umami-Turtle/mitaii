/**
 * Bilibili's own subtitle tracks (SUB-43): reading the track lists Bilibili answers with, choosing
 * their order, and turning a track's JSON ("BCC") into cues. Pure functions, tested with recorded
 * response shapes (test/bilibili.test.ts).
 *
 * Track lists come from two places, with the same fields:
 * - `/x/v2/dm/view?type=1&oid=<cid>&pid=<aid>`, which lists them without login (`data.subtitle.subtitles`);
 * - the player's own `/x/player/wbi/v2` answer, which lists them only when logged in.
 */
import type { Cue } from '@mitaii/engine/view';
import { normalizeLanguage, sameLanguage } from '../language-guess.ts';
import { httpsUrl } from './bilibili-urls.ts';

/** One entry of `subtitle.subtitles` as Bilibili sends it (only the fields used). */
export interface RawBilibiliTrack {
  id?: number;
  id_str?: string;
  /** `zh`, `zh-CN`, `en-US`… for uploader tracks; `ai-zh`, `ai-en`… for Bilibili's automatic ones. */
  lan?: string;
  lan_doc?: string;
  subtitle_url?: string;
  /** 0: speech recognition; 1: machine translation (automatic tracks only). */
  ai_type?: number;
  ai_status?: number;
}

/**
 * - `uploader`: written by the uploader or the rights holder;
 * - `speech`: Bilibili's speech recognition (`ai-zh` and the like);
 * - `translation`: Bilibili's machine translation of the speech recognition (`ai-en`…).
 */
export type BilibiliTrackKind = 'uploader' | 'speech' | 'translation';

export interface BilibiliTrack {
  /** Stable within a video: Bilibili's id, or the language code when it has none. */
  key: string;
  /** Language of the text, without the `ai-` prefix (`zh`, `en-US`). */
  lang: string;
  /** Bilibili's own name for it (`中文（自动生成）`). */
  name: string;
  /** The JSON file, always `https://`. */
  url: string;
  kind: BilibiliTrackKind;
}

/** The track list inside an answer from `dm/view` or the player API; empty when there is none. */
export function tracksFromAnswer(answer: unknown): BilibiliTrack[] {
  const data = (answer as { data?: { subtitle?: { subtitles?: unknown } } } | null)?.data;
  const list = data?.subtitle?.subtitles;
  return Array.isArray(list) ? tracksFromList(list as RawBilibiliTrack[]) : [];
}

export function tracksFromList(list: RawBilibiliTrack[]): BilibiliTrack[] {
  const out: BilibiliTrack[] = [];
  for (const raw of list) {
    const lan = raw.lan?.trim();
    const url = raw.subtitle_url?.trim();
    // Logged out, the player API lists tracks without a file: nothing to load.
    if (!lan || !url) continue;
    const machine = /^ai-/i.test(lan);
    out.push({
      key: raw.id_str || (raw.id != null ? String(raw.id) : lan),
      lang: lan.replace(/^ai-/i, ''),
      name: raw.lan_doc?.trim() || lan,
      url: httpsUrl(url),
      kind: !machine ? 'uploader' : raw.ai_type === 1 ? 'translation' : 'speech',
    });
  }
  return out;
}

/** Both lists together, each language and kind once (the first list wins: its addresses are fresher). */
export function mergeTracks(...lists: BilibiliTrack[][]): BilibiliTrack[] {
  const seen = new Set<string>();
  const out: BilibiliTrack[] = [];
  for (const track of lists.flat()) {
    const id = `${track.kind}:${normalizeLanguage(track.lang) ?? track.lang}:${track.kind === 'uploader' ? track.lang.toLowerCase() : ''}`;
    if (seen.has(id) || seen.has(`key:${track.key}`)) continue;
    seen.add(id);
    seen.add(`key:${track.key}`);
    out.push(track);
  }
  return out;
}

const KIND_RANK: Record<BilibiliTrackKind, number> = { uploader: 0, speech: 1, translation: 2 };

/**
 * The order the session gets them in. Within one language it picks the first, so an uploader's
 * track beats the speech recognition, which beats a machine translation. The learner's language
 * comes first so it is the one shown.
 */
export function orderTracks(tracks: BilibiliTrack[], targetLang: string): BilibiliTrack[] {
  return tracks
    .map((track, i) => ({ track, i }))
    .sort((a, b) => Number(!sameLanguage(a.track.lang, targetLang)) - Number(!sameLanguage(b.track.lang, targetLang)) || KIND_RANK[a.track.kind] - KIND_RANK[b.track.kind] || a.i - b.i)
    .map((x) => x.track);
}

/** The best track in a language, if any. */
export function bestTrack(tracks: BilibiliTrack[], lang: string): BilibiliTrack | undefined {
  return orderTracks(tracks.filter((t) => sameLanguage(t.lang, lang)), lang)[0];
}

/** One line of a BCC file. */
interface BccLine {
  from?: number;
  to?: number;
  content?: string;
}

/**
 * A BCC file (`{body: [{from, to, content}]}`, times in seconds) as cues, in time order. Lines
 * without text or with no length are dropped.
 */
export function bccToCues(file: unknown): Cue[] {
  const body = (typeof file === 'string' ? (JSON.parse(file) as { body?: unknown }) : (file as { body?: unknown } | null))?.body;
  if (!Array.isArray(body)) throw new Error('not a Bilibili subtitle file');
  return (body as BccLine[])
    .map((line) => ({
      startMs: Math.round(Number(line.from) * 1000),
      endMs: Math.round(Number(line.to) * 1000),
      text: String(line.content ?? '').replace(/\r\n?/g, '\n').trim(),
    }))
    .filter((c) => c.text && Number.isFinite(c.startMs) && Number.isFinite(c.endMs) && c.endMs > c.startMs)
    .sort((a, b) => a.startMs - b.startMs);
}
