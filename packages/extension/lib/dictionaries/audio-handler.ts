/**
 * Background messages for word audio (`audio:*`), listed in `lib/modules/index.ts`.
 *
 * - `audio:find` `{lang, term, reading?, files?}` → `AudioFound`: every recording from the sources the
 *   learner keeps on, in their order (`audio-sources.ts`).
 * - `audio:credits` `{files}` → `CommonsCredit[]`: author and licence of Commons files (one request, remembered).
 * - `audio:enable` → `WordAudioSettings`: turns looking recordings up online on, from the word panel's offer
 *   (one click; no browser permission is needed, see `audio.ts`).
 */
import type { ModuleHandler, ModuleMessage } from '../modules/types.ts';
import { commonsCredits } from './audio.ts';
import { loadWordAudio, updateWordAudio } from './audio-settings.ts';
import { findWordAudio } from './audio-sources.ts';

const str = (v: unknown): string => (typeof v === 'string' ? v : '');
const strings = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : []);

export const audioHandler: ModuleHandler = (message: ModuleMessage) => {
  switch (message.type) {
    case 'audio:find':
      return loadWordAudio().then((settings) =>
        findWordAudio({ lang: str(message.lang), term: str(message.term), reading: str(message.reading) || undefined, files: strings(message.files).slice(0, 8) }, settings),
      );
    case 'audio:credits':
      return commonsCredits(strings(message.files).slice(0, 50));
    case 'audio:enable':
      return updateWordAudio(() => ({ online: true }));
    default:
      return undefined;
  }
};
