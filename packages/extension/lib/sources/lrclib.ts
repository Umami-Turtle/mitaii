/**
 * SUB-50: timed song lyrics from LRCLIB, a free and open lyrics database (no key; lrclib.net/docs, read on
 * 2026-12-22, and searched live that day). Only asked for songs, which are the only thing it knows.
 */
import { guessLanguage, sameLanguage } from '../language-guess.ts';
import { bytesToBase64, expectOk, USER_AGENT, type SubtitleProvider, type SubtitleResult } from './types.ts';

interface Song {
  id: number;
  trackName: string;
  artistName: string;
  albumName?: string | null;
  duration?: number;
  instrumental?: boolean;
  syncedLyrics?: string | null;
}

const STAMP = /\[(\d{1,3}):(\d{2})(?:[.:](\d{1,3}))?\]/g;

/** The lines of an LRC file with their times; one line can come back several times (a chorus). */
export function lrcLines(lrc: string): { ms: number; text: string }[] {
  const offset = Number(/^\[offset:\s*([+-]?\d+)\s*\]/im.exec(lrc)?.[1] ?? 0);
  const lines: { ms: number; text: string }[] = [];
  for (const line of lrc.split(/\r?\n/)) {
    const stamps = [...line.matchAll(STAMP)];
    if (!stamps.length) continue;
    // `<00:01.00>` before each word: the words' own times, which the line does not need.
    const text = line.replace(STAMP, '').replace(/<\d+:\d+(?:[.:]\d+)?>/g, '').replace(/\s+/g, ' ').trim();
    // A positive offset shows the words earlier.
    for (const [, m, s, f] of stamps) lines.push({ ms: Math.max(0, Number(m) * 60000 + Number(s) * 1000 + Number((f ?? '0').padEnd(3, '0')) - offset), text });
  }
  return lines.sort((a, b) => a.ms - b.ms);
}

const clock = (ms: number) => `${String(Math.floor(ms / 3600000)).padStart(2, '0')}:${String(Math.floor(ms / 60000) % 60).padStart(2, '0')}:${String(Math.floor(ms / 1000) % 60).padStart(2, '0')},${String(ms % 1000).padStart(3, '0')}`;
/** A sung line stays until the next one, but not through a long solo. */
const LONGEST_MS = 10_000;

/** LRC as SRT, which the rest of mitaii reads. */
export function lrcToSrt(lrc: string): string {
  const lines = lrcLines(lrc);
  return lines
    .flatMap((l, i) => (l.text ? [`${clock(l.ms)} --> ${clock(Math.min(lines[i + 1]?.ms ?? Infinity, l.ms + LONGEST_MS))}\n${l.text}`] : []))
    .map((cue, i) => `${i + 1}\n${cue}\n`)
    .join('\n');
}

const words = (lrc: string) => lrcLines(lrc).map((l) => l.text).join('\n').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();

export const lrclib: SubtitleProvider = {
  id: 'lrclib',
  name: 'LRCLIB',
  hosts: ['lrclib.net'],
  key: 'none',
  songs: true,
  supports: (q) => Boolean(q.song && q.title),
  async search(q, { fetch }) {
    const { artist, seconds } = q.song!;
    const res = await expectOk(await fetch(`https://lrclib.net/api/search?${new URLSearchParams({ track_name: q.title, artist_name: artist })}`, { headers: { 'user-agent': USER_AGENT } }), 'LRCLIB');
    const off = (s: Song) => (seconds && s.duration ? Math.abs(s.duration - seconds) : 0);
    const seen = new Set<string>();
    const found = ((await res.json()) as Song[])
      .filter((s) => s.syncedLyrics && !s.instrumental)
      // Another length is another recording, and its times do not fit; the same text once is enough.
      .filter((s) => off(s) <= 8)
      .sort((a, b) => off(a) - off(b))
      .flatMap((s) => {
        const text = words(s.syncedLyrics!);
        const lang = guessLanguage(text);
        // Songs are often there in Latin letters too, and translated.
        if ((lang ? !sameLanguage(lang, q.lang) : ['ja', 'zh', 'yue', 'ko'].includes(q.lang)) || seen.has(text)) return [];
        seen.add(text);
        return [{ s, sure: Boolean(lang) }];
      });
    // A text too short to tell its language counts only when there is no better one.
    const sure = found.filter((f) => f.sure);
    return (sure.length ? sure : found)
      .map(({ s }) => s)
      .slice(0, 6)
      .map((s): SubtitleResult => ({ provider: 'lrclib', id: String(s.id), name: `${s.trackName} – ${s.artistName}`, title: s.albumName ?? undefined, lang: q.lang, format: 'lrc' }));
  },
  async download(r, { fetch }) {
    const song = (await (await expectOk(await fetch(`https://lrclib.net/api/get/${encodeURIComponent(r.id)}`, { headers: { 'user-agent': USER_AGENT } }), 'LRCLIB')).json()) as Song;
    return { name: `${r.name}.srt`, base64: await bytesToBase64(new TextEncoder().encode(lrcToSrt(song.syncedLyrics ?? '')).buffer as ArrayBuffer) };
  },
};
