/**
 * Home media servers (SUB-48, W71): Jellyfin, and Emby, which it grew out of and whose answers have the same shape.
 * Their web player asks the server how to play an item (`…/Items/<id>/PlaybackInfo`), and the answer lists every
 * subtitle and sound track with its address. mitaii reads the answer the page got anyway; subtitle files are asked
 * for only when one is chosen, from inside the page, like the player's own.
 *
 * Checked against the real Jellyfin 12.4 (packages/e2e/wave13-sites.mjs); Emby from its API documentation only.
 * Plex answers differently and needs an account even at home: its page gets the any-site treatment.
 */
import type { TitleGuess } from '../title-guess.ts';
import type { AudioTrack } from '../watch/dubbed.ts';

export interface ServerTrack {
  url: string;
  lang?: string;
  label?: string;
}

export interface ServerPlayback {
  /** The item's id on the server. */
  id: string;
  /** The server's address, without the final slash. */
  base: string;
  tracks: ServerTrack[];
  audio: AudioTrack[];
}

/** What is playing, for the learner's memory of it and for finding subtitles. */
export interface Playing {
  id: string;
  /** The item's own page: every film is played at one address. */
  url: string;
  name?: string;
  guess?: TitleGuess;
}

const PLAYBACK = /^(https?:\/\/.+?)\/Items\/([0-9a-zA-Z-]{1,40})\/PlaybackInfo(?:$|\?)/i;
/** A subtitle file of such a server, which the list above already has. */
export const SERVER_SUBTITLE = /\/Videos\/[^/]+\/[^/]+\/Subtitles\/\d+\/(?:\d+\/)?Stream\./i;

export function isPlaybackInfo(url: string): boolean {
  return PLAYBACK.test(url);
}

interface Stream {
  Type?: string;
  Index?: number;
  Language?: string;
  Title?: string;
  DisplayTitle?: string;
  DeliveryUrl?: string;
  IsExternalUrl?: boolean;
  IsTextSubtitleStream?: boolean;
  IsDefault?: boolean;
}
interface Source {
  Id?: string;
  MediaStreams?: Stream[];
  DefaultAudioStreamIndex?: number;
  TranscodingUrl?: string;
}

/** `deu` and `ger` are both German: the short code, where there is one. */
export function shortLanguage(code: string | undefined): string | undefined {
  if (!code) return undefined;
  try {
    const short = Intl.getCanonicalLocales(code)[0];
    return short && !/^(und|zxx|mis|mul)\b/.test(short) ? short : undefined;
  } catch {
    return undefined;
  }
}

/** “German - SUBRIP - External” → “German”: the file's format says nothing to a learner. */
const plainLabel = (s: Stream) => (s.DisplayTitle ?? s.Title ?? '').replace(/\s+-\s+(?:subrip|srt|webvtt|vtt|ass|ssa|mov_text|ttml|external|default|undefined)\b/gi, '').trim() || undefined;

/** The tracks in a server's answer; undefined when it is no such answer. */
export function readPlayback(url: string, text: string): ServerPlayback | undefined {
  const at = PLAYBACK.exec(url);
  if (!at) return undefined;
  let source: Source | undefined;
  try {
    source = (JSON.parse(text) as { MediaSources?: Source[] }).MediaSources?.[0];
  } catch {
    return undefined;
  }
  if (!source || !Array.isArray(source.MediaStreams)) return undefined;
  const [, base, id] = at as unknown as [string, string, string];
  const streams = source.MediaStreams;
  const subtitles = streams.filter((s) => s.Type === 'Subtitle' && s.IsTextSubtitleStream);
  // A track the server would draw into the picture has no address, though it can be asked for like the others.
  const key = [source.TranscodingUrl, ...streams.map((s) => s.DeliveryUrl)].map((u) => /[?&](?:api_?key)=([^&]+)/i.exec(u ?? '')?.[1]).find(Boolean);
  const address = (s: Stream) => (s.DeliveryUrl ? (s.IsExternalUrl ? s.DeliveryUrl : base + s.DeliveryUrl) : source.Id && key ? `${base}/Videos/${id}/${source.Id}/Subtitles/${s.Index ?? 0}/0/Stream.vtt?api_key=${key}` : undefined);
  const asked = Number(new URL(url).searchParams.get('AudioStreamIndex') ?? NaN);
  const sound = streams.filter((s) => s.Type === 'Audio');
  const on = [asked, source.DefaultAudioStreamIndex].find((i) => sound.some((s) => (s.Index ?? 0) === i)) ?? sound.find((s) => s.IsDefault)?.Index ?? sound[0]?.Index;
  return {
    id,
    base,
    tracks: subtitles.flatMap((s) => {
      const address_ = address(s);
      return address_ ? [{ url: address_, lang: shortLanguage(s.Language), label: plainLabel(s) }] : [];
    }),
    audio: sound.map((s) => ({ name: s.Title || s.DisplayTitle || '', lang: shortLanguage(s.Language), on: s.Index === on })),
  };
}

/** The item's own page in the server's web player. */
export const itemPage = (page: string, id: string) => `${page.split('#')[0]}${page.includes('#!') ? `#!/item?id=${id}` : `#/details?id=${id}`}`; // `#!`: Emby

interface Item {
  Name?: string;
  Type?: string;
  SeriesName?: string;
  ParentIndexNumber?: number;
  IndexNumber?: number;
  ProductionYear?: number;
}

/** The name of what is playing, as the server's own description of it has it. */
export function readItem(item: Item): Pick<Playing, 'name' | 'guess'> {
  if (item.Type === 'Episode' && item.SeriesName) {
    const [season, episode] = [item.ParentIndexNumber, item.IndexNumber];
    const number = season != null && episode != null ? ` S${String(season).padStart(2, '0')}E${String(episode).padStart(2, '0')}` : '';
    return { name: `${item.SeriesName}${number}`, guess: { title: item.SeriesName, ...(season != null && { season }), ...(episode != null && { episode }) } };
  }
  return item.Name ? { name: item.Name, guess: { title: item.Name, ...(item.ProductionYear && { year: item.ProductionYear }) } } : {};
}
