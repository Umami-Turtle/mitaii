/**
 * SRS-32 (W64): example sentences for starter-deck cards, from Tatoeba (CC BY 2.0 FR, some CC0),
 * chosen and marked by `scripts/examples.ts` and published as extra files beside a language's pack:
 * the sentences with English translations, one file per other meaning language, and a file of
 * recordings where the speaker's own licence lets them be passed on. They are fetched when a starter
 * deck is made (well under a megabyte without recordings), and kept with the pack. Without them (no
 * file for the language, offline) the deck is made as before, each card holding the word alone.
 *
 * Every author is named on the card: `Scene.credit`, with the sentence's page.
 */
import type { AudioClip } from '../capture/clip.ts';
import type { Scene } from '../cards.ts';
import { packExtra } from '../packs/extras.ts';

/** Tatoeba's number, the text, its author, and 1 when it is CC0 rather than CC BY. */
export type ExampleSentence = [id: number, text: string, author: string, cc0?: 1];
export type ExampleTranslation = [id: number, text: string, author: string];

export interface ExampleFile {
  format: number;
  lang: string;
  sentences: ExampleSentence[];
  /** Item key → up to two of `[sentence, start, end, …more marks]`, the best first. */
  words: Record<string, number[][]>;
  /** By sentence index. */
  translations: Record<string, ExampleTranslation>;
  /** By sentence index: where the recording is in `examples.audio`, its length in ms, the speaker and the licence. */
  audio?: Record<string, [at: number, length: number, ms: number, speaker: string, licence: string]>;
}

export interface ExampleTranslations {
  format: number;
  glossLang: string;
  translations: Record<string, ExampleTranslation>;
}

/** The newest layout this version reads. */
const FORMAT = 1;
export const EXAMPLES_FILE = 'examples.json';
export const EXAMPLES_AUDIO = 'examples.audio';
export const translationsFile = (glossLang: string) => `examples-${glossLang}.json`;

/** One sentence for a card: what its scene shows, and whom it credits. */
export interface Example {
  sentence: string;
  marks: [number, number][];
  translation?: string;
  credit: NonNullable<Scene['credit']>;
  /** The recording: its place in the audio file. */
  recording?: { at: number; length: number; ms: number };
}

export interface Examples {
  /** Sentences for a word, the best first; none when there is none. */
  of(key: string): Example[];
  /** The recording of an example, as a card keeps it. */
  clip(example: Example): AudioClip | undefined;
  size: number;
  recordings: number;
}

const sentencePage = (id: number) => `https://tatoeba.org/sentences/show/${id}`;

/** The marks of an entry, or undefined when they do not fit the text (a damaged file marks nothing). */
function marksOf(entry: readonly number[], text: string): [number, number][] | undefined {
  const marks: [number, number][] = [];
  for (let i = 1; i + 1 < entry.length; i += 2) {
    const start = entry[i]!;
    const end = entry[i + 1]!;
    if (!(start >= 0 && end > start && end <= text.length)) return undefined;
    marks.push([start, end]);
  }
  return marks.length ? marks.sort((a, b) => a[0] - b[0]) : undefined;
}

function base64(bytes: Uint8Array): string {
  let s = '';
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
}

/** The sentences ready to be asked for by word. `own` holds translations into the learner's language; English stands in where it has none. */
export function readExamples(file: ExampleFile, own?: ExampleTranslations, audio?: Uint8Array): Examples | undefined {
  if (!file || file.format > FORMAT || !Array.isArray(file.sentences) || !file.words) return undefined;
  const of = (key: string): Example[] =>
    (Object.hasOwn(file.words, key) ? file.words[key]! : []).flatMap((entry) => {
      const index = entry[0]!;
      const s = file.sentences[index];
      const marks = s && marksOf(entry, s[1]);
      if (!s || !marks) return [];
      const translation = own?.translations[index] ?? file.translations?.[index];
      const rec = audio && file.audio?.[index];
      const recording = rec && rec[0] + rec[1] <= audio.length ? { at: rec[0], length: rec[1], ms: rec[2] } : undefined;
      return [
        {
          sentence: s[1],
          marks,
          ...(translation && { translation: translation[1] }),
          credit: {
            source: 'Tatoeba',
            author: s[2],
            url: sentencePage(s[0]),
            license: s[3] ? 'CC0 1.0' : 'CC BY 2.0 FR',
            ...(translation && translation[2] !== s[2] && { translator: translation[2] }),
            ...(recording && { speaker: rec![3], speakerLicense: rec![4] }),
          },
          ...(recording && { recording }),
        },
      ];
    });
  return {
    of,
    size: file.sentences.length,
    recordings: audio && file.audio ? Object.keys(file.audio).length : 0,
    clip: ({ recording }) => {
      if (!recording || !audio) return undefined;
      return {
        data: `data:audio/ogg;base64,${base64(audio.subarray(recording.at, recording.at + recording.length))}`,
        mime: 'audio/ogg; codecs=opus',
        durationMs: recording.ms,
        clipStartMs: 0,
        clipEndMs: recording.ms,
        lineStartMs: 0,
        lineEndMs: recording.ms,
        speech: true,
        gainDb: 0,
        loudness: -20,
        playbackRate: 1,
        origin: 'voice',
      };
    },
  };
}

const json = <T>(bytes: Uint8Array | undefined): T | undefined => {
  try {
    return bytes && (JSON.parse(new TextDecoder().decode(bytes)) as T);
  } catch {
    return undefined;
  }
};

/** The language's example sentences with translations into `own`; undefined when it has none or they cannot be reached. */
export async function loadExamples(lang: string, own: string): Promise<Examples | undefined> {
  const file = json<ExampleFile>(await packExtra(lang, EXAMPLES_FILE));
  if (!file) return undefined;
  const [translations, audio] = await Promise.all([
    own && own !== 'en' && own !== lang ? packExtra(lang, translationsFile(own)).then((b) => json<ExampleTranslations>(b)) : undefined,
    file.audio ? packExtra(lang, EXAMPLES_AUDIO) : undefined,
  ]);
  return readExamples(file, translations, audio);
}

/** Where a credit's licence is explained. */
export function licenceUrl(license: string): string | undefined {
  if (license === 'CC BY 2.0 FR') return 'https://creativecommons.org/licenses/by/2.0/fr/';
  if (license === 'CC BY 4.0') return 'https://creativecommons.org/licenses/by/4.0/';
  if (license === 'CC BY-SA 4.0') return 'https://creativecommons.org/licenses/by-sa/4.0/';
  if (license === 'CC0 1.0') return 'https://creativecommons.org/publicdomain/zero/1.0/';
  return undefined;
}
