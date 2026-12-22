/**
 * W63 (ACQ-14): whether the subtitles shown are the words said.
 *
 * Dubbed sound and subtitles are two separate translations of the same film: reading along then trains the
 * eye against the ear. Lines and dubbed speech keep the same times, so listening (`sync.ts`) cannot tell; the
 * names of the sound tracks can. Two cases are worth a note, each once per title:
 *
 * - `otherSound`: the video plays in another language, and has sound in the language being learned too;
 * - `dubbed`: the sound is a dub, and the subtitles are neither closed captions nor speech recognition (which
 *   are written from the sound). When the video has such a track, it is offered.
 */
import { sameLanguage } from '../language-guess.ts';
import type { SourceInfo } from '../protocol.ts';

/** A sound track as the site's player lists it. */
export interface AudioTrack {
  name: string;
  lang?: string;
  /** The one playing. */
  on: boolean;
  /** Said by the player, not guessed from the name. */
  original?: boolean;
  dubbed?: boolean;
}

export type SoundNote = { kind: 'otherSound'; playing: string | undefined } | { kind: 'dubbed'; better?: SourceInfo };

const DUBBED = /\bdub(?:bed|bing)?\b|synchron(?:isiert|fassung)?\b|\bdoublage|\bdoublé|\bdoblad|\bdoblaje|\bdoppiat|\bdublado|dublagem|дубл|吹き?替|配音|더빙/i;
const ORIGINAL = /\boriginal\b|\borigine\b|\bv\.?o\.?\b|originalton|originalfassung|原声|原聲|原音|오리지널/i;
/** Tracks written from the sound itself follow it word for word. */
const fromTheSound = (s: Pick<SourceInfo, 'kind'>) => s.kind === 'cc' || s.kind === 'auto';

export function soundNote(audio: readonly AudioTrack[], shown: SourceInfo | undefined, sources: readonly SourceInfo[], lang: string): SoundNote | undefined {
  const playing = audio.find((a) => a.on);
  if (!playing || !shown || !sameLanguage(shown.lang, lang)) return undefined;
  if (playing.lang && !sameLanguage(playing.lang, lang)) {
    // A single foreign track is simply a foreign film with subtitles: nothing the learner can change.
    return audio.some((a) => a !== playing && sameLanguage(a.lang, lang)) ? { kind: 'otherSound', playing: playing.lang } : undefined;
  }
  if (!playing.lang) return undefined;
  const isOriginal = (a: AudioTrack) => a.original ?? (ORIGINAL.test(a.name) && !DUBBED.test(a.name));
  const dubbed = !isOriginal(playing) && (playing.dubbed ?? (DUBBED.test(playing.name) || audio.some((a) => a !== playing && isOriginal(a) && !sameLanguage(a.lang, lang))));
  if (!dubbed || fromTheSound(shown)) return undefined;
  return { kind: 'dubbed', better: sources.find((s) => s.id !== shown.id && !s.error && fromTheSound(s) && sameLanguage(s.lang, lang)) };
}
