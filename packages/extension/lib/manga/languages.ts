/** The languages a volume's pages can be in, and whether its text turned out to be in another one. */
import { guessLanguage } from '../language-guess.ts';
import { mangaModelFor } from '../ocr/manga/catalog.ts';
import { LANGUAGES } from '../protocol.ts';
import type { MangaVolume } from './library.ts';
import type { MangaPageText } from './types.ts';

/**
 * W59 (MANGA-16): the languages a volume can be in: those mitaii teaches, those the page reader
 * reads, and the volume's own.
 */
export function volumeLanguages(...more: (string | undefined)[]): string[] {
  const own = [...LANGUAGES.map((l) => l.code), 'zh-Hant', ...(mangaModelFor('ja')?.langs ?? []), ...more.filter((x): x is string => Boolean(x))];
  return [...new Set(own)];
}

const base = (lang: string) => lang.toLowerCase().split('-')[0]!;

/**
 * W65 (READ-24): the language the text read from a volume's pictures is really in, when that is
 * another one than the volume's: the page reader reads letters of every language, so its text shows
 * a wrong choice. Undefined when they agree or the text is too short to tell.
 */
export function otherLanguage(volume: Pick<MangaVolume, 'lang'>, texts: Iterable<MangaPageText>): string | undefined {
  let sample = '';
  for (const text of texts) {
    if (text.source !== 'ocr') continue;
    for (const b of text.blocks) if (!b.side) sample += `${(b.corrected ?? b.lines).join(' ')}\n`;
    if (sample.length > 4000) break;
  }
  const found = guessLanguage(sample);
  if (!found || base(found) === base(volume.lang)) return undefined;
  // short Japanese text may be kanji alone
  if (found === 'zh' && base(volume.lang) === 'ja' && sample.replace(/\s/g, '').length < 60) return undefined;
  return volumeLanguages().includes(found) ? found : undefined;
}
