/**
 * Local video files (MINE-07): which dropped or picked files are videos and which subtitles,
 * which subtitle file belongs to which video, and the language a subtitle file's name gives.
 *
 * `Show.S01E02.mkv` ↔ `Show.S01E02.de.srt`, `Show.S01E02.German.forced.ass`, `Show - 1x02 [ger].srt`.
 * Pure functions, no browser APIs.
 */
import { normalizeLanguage } from '../language-guess.ts';
import { guessFromText } from '../title-guess.ts';

/** Containers browsers may play; whether one actually plays is found out by trying (see state.ts). */
export const VIDEO_EXTENSIONS = ['.mp4', '.m4v', '.webm', '.mkv', '.mov', '.ogv', '.ogg', '.avi', '.ts', '.m2ts'] as const;
/** What the session's file reader understands (the engine's formats and archives). */
export const SUBTITLE_EXTENSIONS = ['.srt', '.vtt', '.ass', '.ssa', '.ttml', '.dfxp', '.xml', '.sbv', '.sub', '.txt', '.zip', '.gz'] as const;

const extensionOf = (name: string): string => /\.[^./\\]+$/.exec(name)?.[0]?.toLowerCase() ?? '';

/** The name without its extension (and without a folder, if a browser gives one). */
export function stem(name: string): string {
  const base = name.split(/[/\\]/).pop() ?? name;
  const ext = extensionOf(base);
  return ext ? base.slice(0, -ext.length) : base;
}

export function isVideoFile(file: { name: string; type?: string }): boolean {
  if (file.type?.startsWith('video/')) return true;
  return (VIDEO_EXTENSIONS as readonly string[]).includes(extensionOf(file.name));
}

export function isSubtitleFile(file: { name: string; type?: string }): boolean {
  if (file.type === 'text/vtt' || file.type === 'application/x-subrip') return true;
  return (SUBTITLE_EXTENSIONS as readonly string[]).includes(extensionOf(file.name));
}

/** Release tags that are not languages, even where they look like one ("hi" for hearing-impaired). */
const NOT_LANGUAGE = new Set(['forced', 'sdh', 'cc', 'hi', 'full', 'default', 'signs', 'songs', 'web', 'dl', 'hd', 'sd', 'bd', 'tv', 'dvd', 'rip', 'sub', 'subs', 'dub', 'raw', 'final']);
/** Two-letter English words that are also language codes: trusted only right after the video's own name. */
const WORDS = new Set(['am', 'an', 'as', 'be', 'by', 'he', 'is', 'my', 'no', 'or', 'so', 'to']);

/** Language names and three-letter codes seen in subtitle file names, besides two-letter codes. */
const NAMED = /^(ger|deu|german|deutsch|jpn|jap|japanese|chi|zho|chinese|chs|cht|cmn|yue|eng|english|fre|fra|french|spa|spanish|ita|italian|por|portuguese|kor|korean|rus|russian|dut|nld|dutch)$/;
/** zh-Hans, zh-TW, pt-BR, en-US… */
const WITH_REGION = /^([a-z]{2})-([a-z]{2}|hans|hant|latn|cyrl)$/;

let languageNames: Intl.DisplayNames | undefined;
function knownCode(code: string): boolean {
  try {
    languageNames ??= new Intl.DisplayNames(['en'], { type: 'language', fallback: 'none' });
    return Boolean(languageNames.of(code));
  } catch {
    return false;
  }
}

/** The language one name part stands for, or undefined: "de", "ger", "German", "pt-BR", "zh-Hans". */
export function languageOfToken(raw: string, loose = false): string | undefined {
  const token = raw.toLowerCase().replace('_', '-');
  if (!token || NOT_LANGUAGE.has(token) || (loose && WORDS.has(token))) return undefined;
  if (NAMED.test(token)) return normalizeLanguage(token);
  const region = WITH_REGION.exec(token);
  if (region) return knownCode(region[1]!) ? (token.startsWith('zh') || token.startsWith('pt') ? normalizeLanguage(token) : region[1]) : undefined;
  if (/^[a-z]{2}$/.test(token) && knownCode(token)) return token;
  return undefined;
}

/** Name parts: dots, underscores, spaces, brackets and dashes between words split them; "pt-BR" stays whole. */
function tokens(text: string): string[] {
  return text
    .split(/[.\s_[\](){}]+|\s-\s/)
    .flatMap((part) => (WITH_REGION.test(part.toLowerCase()) ? [part] : part.split('-')))
    .filter(Boolean);
}

/**
 * The language a subtitle file's name gives. With the video's name, only what follows it counts
 * (`Show.S01E02` + `.de.forced`); without, only the last two parts, so a title such as
 * "Le.Fabuleux.Destin.de.Amelie" is not read as German.
 */
export function languageFromName(subtitleName: string, videoName?: string): string | undefined {
  const sub = stem(subtitleName);
  const video = videoName ? stem(videoName) : undefined;
  const rest = video && sub.toLowerCase().startsWith(video.toLowerCase()) ? sub.slice(video.length) : undefined;
  const parts = rest !== undefined ? tokens(rest) : tokens(sub).slice(-2);
  for (let i = parts.length - 1; i >= 0; i--) {
    const lang = languageOfToken(parts[i]!, rest === undefined);
    if (lang) return lang;
  }
  return undefined;
}

/** The show's name: what comes before the episode number, without [group] tags, in lower-case words. */
function showWords(name: string): string {
  const text = stem(name).replace(/\[[^\]]*\]|\([^)]*\)/g, ' ').replace(/[._]+/g, ' ');
  const episode = /\bS\d{1,2}\s*E\d{1,3}\b|\b\d{1,2}x\d{1,3}\b|\b(?:Episode|Ep|Folge|E)\s*\d{1,3}\b/i.exec(text);
  return (episode ? text.slice(0, episode.index) : text).toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
}

/** How well a subtitle file's name fits a video's: 3 same name, 2 same episode and show, 1 same episode, 0 none. */
export function nameMatch(videoName: string, subtitleName: string): 0 | 1 | 2 | 3 {
  const video = stem(videoName).toLowerCase();
  const sub = stem(subtitleName).toLowerCase();
  if (sub === video || (sub.startsWith(video) && /^[.\s_\-[(]/.test(sub.slice(video.length)))) return 3;
  const v = guessFromText(video.replace(/[._]+/g, ' '));
  const s = guessFromText(sub.replace(/[._]+/g, ' '));
  if (v.episode == null || s.episode == null || v.episode !== s.episode || (v.season ?? 1) !== (s.season ?? 1)) return 0;
  const vt = showWords(videoName);
  const st = showWords(subtitleName);
  return vt && st && (vt.startsWith(st) || st.startsWith(vt)) ? 2 : 1;
}

export interface SortedFiles<F> {
  videos: F[];
  subtitles: F[];
  /** Neither: said so, never opened. */
  other: F[];
}

/** Split what was dropped or picked; videos in name order, so episodes play in order. */
export function sortFiles<F extends { name: string; type?: string }>(files: Iterable<F>): SortedFiles<F> {
  const out: SortedFiles<F> = { videos: [], subtitles: [], other: [] };
  for (const file of files) (isVideoFile(file) ? out.videos : isSubtitleFile(file) ? out.subtitles : out.other).push(file);
  out.videos.sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }));
  return out;
}

export interface MatchedSubtitle<F> {
  file: F;
  /** From the name; the text is read for a language when the name gives none. */
  lang?: string;
}

/**
 * The subtitle files that belong to one video of those dropped together. With one video, every
 * subtitle file is its own. With several, a file goes to the video whose name it fits best (the same
 * name, else the same episode); a file that fits none goes nowhere and is offered by hand.
 */
export function subtitlesFor<V extends { name: string }, S extends { name: string }>(video: V, videos: V[], subtitles: S[]): MatchedSubtitle<S>[] {
  const out: MatchedSubtitle<S>[] = [];
  for (const file of subtitles) {
    if (videos.length > 1) {
      const scores = videos.map((v) => nameMatch(v.name, file.name));
      const best = Math.max(...scores);
      // The best fit, and only if no other video fits as well.
      if (best === 0 || scores[videos.indexOf(video)] !== best || scores.filter((s) => s === best).length > 1) continue;
    }
    out.push({ file, lang: languageFromName(file.name, nameMatch(video.name, file.name) === 3 ? video.name : undefined) });
  }
  return out;
}

/** Subtitle files that fit none of the videos (only possible with several videos). */
export function unmatchedSubtitles<V extends { name: string }, S extends { name: string }>(videos: V[], subtitles: S[]): S[] {
  if (videos.length < 2) return [];
  const taken = new Set(videos.flatMap((v) => subtitlesFor(v, videos, subtitles).map((m) => m.file)));
  return subtitles.filter((s) => !taken.has(s));
}
