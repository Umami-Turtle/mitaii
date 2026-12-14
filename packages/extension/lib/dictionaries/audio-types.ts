/**
 * Shapes of word audio (DICT-09), shared by the background search (`audio.ts`, `audio-sources.ts`),
 * the settings (`audio-settings.ts`) and the word panel (`audio-player.ts`, `audio-view.ts`).
 */

/**
 * Where a sound comes from, in the order the learner can rearrange in Settings → Dictionaries.
 * - `wiktionary`: recordings Wiktionary uses (names kept in the language pack, or found on Commons by name).
 * - `lingualibre`: Lingua Libre's recordings on Wikimedia Commons, found by a search.
 * - `custom`: the learner's own URL sources (a local audio server, a service they use).
 * - `tatoeba`: recordings of example sentences that contain the word (listed, never played as the word).
 * - `voice`: the computer voice (`speak.ts`).
 */
export type AudioSourceId = 'wiktionary' | 'lingualibre' | 'custom' | 'tatoeba' | 'voice';

export const AUDIO_SOURCE_IDS: readonly AudioSourceId[] = ['wiktionary', 'lingualibre', 'custom', 'tatoeba', 'voice'];

/** One sound that can be played for a word. */
export interface AudioClip {
  source: AudioSourceId;
  /** `word`: the word said on its own; `sentence`: an example sentence with it. */
  kind: 'word' | 'sentence';
  url: string;
  /** The Commons file name, for Commons sources; the credit is looked up by it. */
  file?: string;
  /** The page that states the licence and who made it. */
  page?: string;
  /** Who speaks (or uploaded) it. */
  author?: string;
  license?: string;
  licenseUrl?: string;
  /** Region of the speaker when the file name says (`De-at-Hund.ogg`: Austria), as a region code. */
  region?: string;
  /** For sentence recordings: the sentence. */
  text?: string;
  /** For custom sources: the name the learner (or the source) gave. */
  name?: string;
}

/** What the background found for a word. */
export interface AudioFound {
  /** `off`: the learner has not allowed looking recordings up online. */
  status: 'ok' | 'off';
  clips: AudioClip[];
}

/** A learner's own audio source, as in Yomitan: a URL with `{term}`, `{reading}` and `{language}`. */
export interface CustomAudioSource {
  id: string;
  name: string;
  url: string;
  /** `audio`: the URL is the sound; `json`: it answers Yomitan's `{"type":"audioSourceList","audioSources":[{name,url}]}`. */
  type: 'audio' | 'json';
}

/** A Commons file's credit, read from its page. */
export interface CommonsCredit {
  file: string;
  author?: string;
  license?: string;
  licenseUrl?: string;
  page: string;
}
