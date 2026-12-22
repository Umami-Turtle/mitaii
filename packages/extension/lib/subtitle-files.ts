/**
 * Reading subtitle files in the background: bytes to text, text to timed lines.
 *
 * Decoding (byte-order marks, UTF-16, UTF-8, otherwise the legacy encoding Mozilla's detector
 * finds), the formats (SRT, WebVTT, YouTube, ASS/SSA, TTML, SBV, SubViewer, MPL2, MicroDVD) and
 * archives (zip, gzip, tar) are the Rust engine's; RAR and 7-Zip are `subtitle-rar.ts`'s; this module only
 * chooses the file in an archive.
 * Call after `engineReady()`.
 */
import { archiveKind, extractArchive, listArchive, parseSubtitles, parseVttOrSrt, readSubtitleFile, type ArchiveEntry, type Cue } from '@mitaii/engine';
import { guessLanguage } from './language-guess.ts';
import type { ParsedSubtitles } from './protocol.ts';
import { isRar, readRar } from './subtitle-rar.ts'; // W71 (ACQ-28)

export function fromBase64(base64: string): Uint8Array {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

/** What the caller knows about the file wanted, to choose inside a season pack and to break encoding ties. */
export interface FileHints {
  /** Language the subtitles are expected in (decides e.g. between GBK and Big5). */
  lang?: string;
  season?: number;
  episode?: number;
}

const textLang = (cues: Cue[]): string | undefined => guessLanguage(cues.slice(0, 300).map((c) => c.text).join('\n'));

export function parseText(text: string, name?: string): ParsedSubtitles {
  const parsed = parseSubtitles(text, name);
  return { cues: parsed.cues, format: parsed.format, notes: parsed.notes, lang: textLang(parsed.cues) };
}

/** Whether a file name is this episode: S01E02, 1x02, "Episode 2", or a bare "- 02" for anime releases. */
export function namesEpisode(name: string, season: number | undefined, episode: number): boolean {
  const base = name.split('/').pop() ?? name;
  const e = `0*${episode}(?!\\d)`;
  if (season != null && new RegExp(`(?<!\\d)s?0*${season}\\s*[ex.]\\s*${e}`, 'i').test(base)) return true;
  if (new RegExp(`(?:\\be(?:p(?:isode)?)?\\s*\\.?|第)\\s*${e}`, 'i').test(base)) return true;
  // Anime releases name episodes by number alone ("[Group] Title - 02 [1080p]"), never a season.
  return !/s\d+\s*e\d+|\d+x\d+/i.test(base) && new RegExp(`(?:^|[\\s_\\-\\[])${e}(?:v\\d)?(?:[\\s_\\]\\.]|$)`).test(base.replace(/\.[^.]+$/, ' '));
}

const FORMAT_PREFERENCE = ['srt', 'ass', 'ssa', 'vtt', 'ttml', 'dfxp', 'sbv', 'sub', 'txt'];
const extension = (name: string): string => /\.([a-z0-9]+)$/i.exec(name)?.[1]?.toLowerCase() ?? '';

/** The archive entry to load: this episode when known, then the most readable format, then the biggest. */
export function chooseEntry(entries: ArchiveEntry[], hints: FileHints = {}): ArchiveEntry | undefined {
  let candidates = entries.filter((e) => e.isSubtitle);
  if (hints.episode != null) {
    const matching = candidates.filter((e) => namesEpisode(e.name, hints.season, hints.episode!));
    if (matching.length > 0) candidates = matching;
    else if (candidates.length > 1) return undefined;
  }
  const rank = (e: ArchiveEntry) => {
    const i = FORMAT_PREFERENCE.indexOf(extension(e.name));
    return i < 0 ? FORMAT_PREFERENCE.length : i;
  };
  return [...candidates].sort((a, b) => rank(a) - rank(b) || b.size - a.size)[0];
}

/** The entry `chooseEntry` picks, or an error that says why there is none. */
function pick(entries: ArchiveEntry[], name: string, hints: FileHints): ArchiveEntry {
  const entry = chooseEntry(entries, hints);
  if (entry) return entry;
  const subtitles = entries.filter((e) => e.isSubtitle).length;
  throw new Error(subtitles === 0 ? `no subtitle file in ${name}` : `${name} holds ${subtitles} subtitle files and none is named for episode ${hints.episode}`);
}

export function readBytes(bytes: Uint8Array, name: string, hints: FileHints = {}, depth = 0): ParsedSubtitles & { name: string } {
  const kind = archiveKind(bytes);
  if (kind) {
    if (depth > 2) throw new Error('archives nested too deeply');
    const entries = listArchive(bytes); // throws a readable error for bzip2 and xz
    // A gzip file without a stored name holds one file: name it after the archive.
    if (kind === 'gzip' && entries.length === 1 && !entries[0]!.isSubtitle) {
      return readBytes(extractArchive(bytes, entries[0]!.name), name.replace(/\.gz$/i, ''), hints, depth + 1);
    }
    const entry = pick(entries, name, hints);
    return readBytes(extractArchive(bytes, entry.name), entry.name, hints, depth + 1);
  }
  const file = readSubtitleFile(bytes, name, { lang: hints.lang });
  const notes = [...file.notes];
  if (file.framerateAssumed) notes.push(`frame-timed file read at ${file.framerate} fps: if lines drift, set the timing`);
  return { cues: file.cues, format: file.format, encoding: file.encoding, notes, lang: textLang(file.cues), name };
}

export async function readFile(base64: string, name: string, hints: FileHints = {}): Promise<ParsedSubtitles & { name: string }> {
  const bytes = fromBase64(base64);
  // W71 (ACQ-28): RAR and 7-Zip, which the engine does not unpack; what is inside is read as usual.
  if (isRar(bytes)) {
    const file = await readRar(bytes, (entries) => pick(entries, name, hints));
    return readBytes(file.bytes, file.name, hints, 1);
  }
  return readBytes(bytes, name, hints);
}

/** Pieces of a segmented track, each moved onto the video's clock and joined without repeats. */
export function parseSegments(segments: { text: string; shiftMs: number }[]): ParsedSubtitles {
  const seen = new Set<string>();
  const cues: Cue[] = [];
  for (const segment of segments) {
    for (const c of parseVttOrSrt(segment.text)) {
      const cue = { ...c, startMs: c.startMs + segment.shiftMs, endMs: c.endMs + segment.shiftMs };
      // A line that spans two segments is repeated in both.
      const key = `${cue.startMs}|${cue.text}`;
      if (seen.has(key)) continue;
      seen.add(key);
      cues.push(cue);
    }
  }
  cues.sort((a, b) => a.startMs - b.startMs);
  return { cues, format: 'hls', lang: textLang(cues) };
}
