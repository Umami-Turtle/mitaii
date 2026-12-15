/**
 * SUB-76: one track found by several routes (a `<track>` element, the same file seen on the
 * network, a player's own list) is one entry in the subtitle manager.
 *
 * Two tracks are copies when they come from the same address, or once both are loaded, when
 * their lines are the same: same language, the same number of lines at the same times, and the
 * same words in the first lines (translations of one series often share their timing, so the
 * times alone are not enough).
 */
import type { Cue } from '@mitaii/engine/view';
import { sameLanguage } from '../language-guess.ts';
import type { SourceOrigin } from '../protocol.ts';

/** Query parameters that only stop caching or carry a session; they do not change the file. */
const NOISE = /^(?:_|t|ts|time|timestamp|cb|cachebust(?:er)?|nocache|rnd|rand|random|r|v|ver|token|sig|signature|expires|exp|hdnts|hdntl|policy|key-pair-id|x-amz-[a-z-]+)$/i;

/** An address without its fragment and cache-busting parameters, the rest sorted. */
export function normalizeAddress(address: string): string {
  try {
    const url = new URL(address);
    const params = [...url.searchParams.entries()].filter(([k]) => !NOISE.test(k)).sort(([a], [b]) => a.localeCompare(b));
    const query = params.length ? `?${new URLSearchParams(params).toString()}` : '';
    return `${url.protocol}//${url.host.toLowerCase()}${url.pathname}${query}`;
  } catch {
    return address.split('#')[0]!;
  }
}

export const sameAddress = (a?: string, b?: string): boolean => Boolean(a && b && normalizeAddress(a) === normalizeAddress(b));

const letters = (text: string) => text.toLowerCase().replace(/<[^>]*>/g, '').replace(/[^\p{L}\p{N}]+/gu, '');

/** What the comparison of loaded tracks looks at. */
export function cueFingerprint(cues: Cue[]): string {
  if (!cues.length) return '';
  const times = [...cues.slice(0, 5), cues[cues.length - 1]!].map((c) => Math.round(c.startMs / 100));
  const words = cues.slice(0, 3).map((c) => letters(c.text)).join('|');
  return `${cues.length}#${times.join(',')}#${words}`;
}

export function sameLines(a: { lang?: string; cues: Cue[] }, b: { lang?: string; cues: Cue[] }): boolean {
  if (a.lang && b.lang && !sameLanguage(a.lang, b.lang)) return false;
  const fa = cueFingerprint(a.cues);
  return fa !== '' && fa === cueFingerprint(b.cues);
}

const ORIGIN_RANK: Record<SourceOrigin, number> = { site: 0, page: 1, network: 2, online: 3, file: 4, picture: 5 };

/** Of two copies, the entry to keep: the site's own list over a page track over the network; then the one listed first. */
export function keeper<T extends { origin: SourceOrigin }>(first: T, second: T): T {
  return ORIGIN_RANK[second.origin] < ORIGIN_RANK[first.origin] ? second : first;
}
