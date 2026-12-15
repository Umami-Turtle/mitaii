/**
 * ACQ-20: putting online search results in order, best first, with the reasons.
 *
 * What counts, roughly by weight: a translation made by a machine (bad), the release the file was
 * timed to (the same group, then the same kind of source: web, Blu-ray, TV, DVD; and the same cut),
 * the file's length against the video's, the frame rate, notes for the hard of hearing, how
 * often others downloaded it, and the source the learner used for this title before.
 */
import type { SubtitleResult } from './types.ts';

export interface RankContext {
  /** The title searched for: a file named for a longer title ("Dark Desire" for "Dark") is another show. */
  title?: string;
  /** A release name to match: the video file's name, or the file used for the previous episode. */
  release?: string;
  /** The video's frame rate, when known. */
  fps?: number;
  /** The video's length. */
  durationMs?: number;
  /** Prefer files with notes for the hard of hearing (by default they go after plain ones). */
  preferHearingImpaired?: boolean;
  /** The source the learner used for this title before. */
  provider?: string;
}

export type RankReason =
  | { key: 'group'; group: string }
  | { key: 'source'; source: ReleaseSource; good: boolean }
  | { key: 'cut'; cut: ReleaseCut; good: boolean }
  | { key: 'duration'; good: boolean; minutes: number }
  | { key: 'fps'; good: boolean; fps: number }
  | { key: 'hearingImpaired'; good: boolean }
  | { key: 'machine' }
  | { key: 'trusted' }
  | { key: 'popular'; downloads: number }
  | { key: 'usedBefore' }
  | { key: 'title'; good: boolean };

export type RankedResult = SubtitleResult & { score: number; reasons: RankReason[] };

export type ReleaseSource = 'web' | 'bluray' | 'tv' | 'dvd';
export type ReleaseCut = 'extended' | 'directors' | 'uncut' | 'theatrical' | 'imax';

/** Kinds of release, by the family their timing belongs to: files of one family usually fit each other. */
const SOURCE_FAMILIES: [ReleaseSource, RegExp][] = [
  ['web', /\b(?:web[-. ]?(?:dl|rip)?|amzn|nf|dsnp|hmax|atvp|hulu|pcok|cr|funi|itunes|stan)\b/i],
  ['bluray', /\b(?:blu[-. ]?ray|bd[-. ]?rip|br[-. ]?rip|bdremux|remux|bd|uhd)\b/i],
  ['tv', /\b(?:hdtv|pdtv|sdtv|dsr|tvrip|satrip|dvb)\b/i],
  ['dvd', /\b(?:dvd[-. ]?rip|dvd(?:scr|r|9|5)?|r5)\b/i],
];

const CUTS: [ReleaseCut, RegExp][] = [
  ['extended', /\bextended\b/i],
  ['directors', /\bdirector'?s[-. ]?cut\b|\bdc\b/i],
  ['uncut', /\b(?:uncut|unrated)\b/i],
  ['theatrical', /\btheatrical\b/i],
  ['imax', /\bimax\b/i],
];

const sourceFamily = (name: string) => SOURCE_FAMILIES.find(([, re]) => re.test(name))?.[0];
const cutOf = (name: string) => CUTS.find(([, re]) => re.test(name))?.[0];

/** The release group: the last word after a dash, before the extension ("…WEB-DL-NTb.srt" → "ntb"). */
export function releaseGroup(name: string): string | undefined {
  const base = name.replace(/\.(srt|ass|ssa|vtt|sub|zip|mkv|mp4|avi)$/i, '').replace(/\[[^\]]*\]$/, '').trim();
  const group = /-([a-z0-9]{2,15})$/i.exec(base)?.[1] ?? /^\[([^\]]{2,20})\]/.exec(name)?.[1];
  // A resolution or source is not a group.
  if (!group || /^\d{3,4}p$|^(?:dl|rip|x26[45]|h26[45]|hevc|aac)$/i.test(group)) return undefined;
  return group.toLowerCase();
}

const words = (s: string) =>
  s
    .normalize('NFKC')
    .toLowerCase()
    .replace(/['’]/g, '')
    .split(/[^\p{L}\p{N}]+/u)
    .filter(Boolean);

/** Where the title part of a release name ends: an episode or season mark, a year, a quality or source tag. */
const AFTER_TITLE = /^(?:s\d{1,2}(?:e\d{1,3})?|e\d{1,3}|\d{1,2}x\d{1,3}|(?:19|20)\d\d|\d{3,4}p|season|staffel|episode|folge|complete|web|webrip|webdl|hdtv|bluray|bdrip|dvdrip|x26[45]|h26[45]|hevc|german|english|deutsch|multi|dual|\d{1,3})$/;

/**
 * Whether a result's name is the searched title (true), another, longer title starting with it
 * (false: "Dark Desire 2020 S01E01" for "Dark"), or cannot be told (undefined: another script or
 * language, or no title in the name).
 */
export function titleMatches(name: string, title: string): boolean | undefined {
  const want = words(title).filter((w, i) => !(i === 0 && /^(?:the|a|an|der|die|das)$/.test(w)));
  if (!want.length) return undefined;
  const all = words(name.replace(/\.(srt|ass|ssa|vtt|sub|zip)$/i, ''));
  // "1 x 1" written with spaces or dashes ("dark-1-x-1-WEBRip").
  const got: string[] = [];
  for (let i = 0; i < all.length; i++) {
    const w = all[i]!;
    if (AFTER_TITLE.test(w) || (/^\d{1,2}$/.test(w) && all[i + 1] === 'x')) break;
    got.push(w);
  }
  const start = got[0] && /^(?:the|a|an|der|die|das)$/.test(got[0]) && got[1] === want[0] ? 1 : 0;
  const head = got.slice(start);
  if (!want.every((w, i) => head[i] === w)) return undefined;
  return head.length === want.length;
}

/** One result's score and its reasons. */
export function scoreResult(r: SubtitleResult, ctx: RankContext = {}): RankedResult {
  const reasons: RankReason[] = [];
  let score = 0;
  const release = ctx.release ?? '';
  if (release) {
    const want = releaseGroup(release);
    const group = releaseGroup(r.name);
    if (want && group === want) {
      score += 30;
      reasons.push({ key: 'group', group });
    }
    const wantSource = sourceFamily(release);
    const source = sourceFamily(r.name);
    if (wantSource && source) {
      const good = wantSource === source;
      score += good ? 20 : -15;
      reasons.push({ key: 'source', source, good });
    }
    const wantCut = cutOf(release);
    const cut = cutOf(r.name);
    if (wantCut !== cut && (wantCut || cut)) {
      score -= 20;
      reasons.push({ key: 'cut', cut: (cut ?? wantCut)!, good: false });
    } else if (cut) {
      score += 15;
      reasons.push({ key: 'cut', cut, good: true });
    }
  }
  if (ctx.title) {
    const match = titleMatches(r.name, ctx.title);
    if (match !== undefined) {
      score += match ? 8 : -30;
      reasons.push({ key: 'title', good: match });
    }
  }
  if (r.machineTranslated) {
    score -= 40;
    reasons.push({ key: 'machine' });
  }
  if (ctx.durationMs && r.durationMs) {
    const diff = r.durationMs - ctx.durationMs;
    // Subtitles end before the credits; a file much longer than the video is a different cut.
    const fits = diff <= ctx.durationMs * 0.02 && diff >= -ctx.durationMs * 0.12;
    score += fits ? 10 : -20;
    reasons.push({ key: 'duration', good: fits, minutes: Math.round(Math.abs(diff) / 60000) });
  }
  if (ctx.fps && r.fps) {
    const good = Math.abs(ctx.fps - r.fps) < 0.05;
    score += good ? 10 : -15;
    reasons.push({ key: 'fps', good, fps: r.fps });
  }
  if (r.hearingImpaired != null && r.hearingImpaired !== Boolean(ctx.preferHearingImpaired)) {
    score -= 8;
    reasons.push({ key: 'hearingImpaired', good: false });
  } else if (r.hearingImpaired && ctx.preferHearingImpaired) {
    reasons.push({ key: 'hearingImpaired', good: true });
  }
  if (r.trusted) {
    score += 3;
    reasons.push({ key: 'trusted' });
  }
  if (r.downloads) {
    score += Math.min(24, Math.log10(r.downloads + 1) * 4);
    if (r.downloads >= 1000) reasons.push({ key: 'popular', downloads: r.downloads });
  }
  if (ctx.provider && r.provider === ctx.provider) {
    score += 5;
    reasons.push({ key: 'usedBefore' });
  }
  return { ...r, score: Math.round(score * 10) / 10, reasons };
}

/** Results best first. Ties keep the order the sources gave. */
export function rankResults(results: SubtitleResult[], ctx: RankContext = {}): RankedResult[] {
  return results
    .map((r, i) => ({ r: scoreResult(r, ctx), i }))
    .sort((a, b) => b.r.score - a.r.score || (b.r.downloads ?? 0) - (a.r.downloads ?? 0) || a.i - b.i)
    .map(({ r }) => r);
}
