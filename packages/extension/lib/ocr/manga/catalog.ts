/**
 * The models the manga page reader downloads (MANGA-02). Measured choice: docs/manga-ocr.md.
 *
 * The reader uses the subtitle reader's own PaddleOCR set (`ppocr-v6-small` in lib/ocr/catalog.ts:
 * PP-OCRv6 tiny detector and small recogniser, Apache-2.0, 23.1 MB from PaddlePaddle's Hugging Face
 * repositories, pinned to a commit and checked by SHA-256). The files are stored once, in the subtitle
 * reader's database (lib/ocr/store.ts), so a learner who already reads subtitles from the picture
 * downloads nothing more, and the reverse.
 *
 * Languages: Japanese (vertical and horizontal, furigana read apart), Chinese (simplified and
 * traditional, vertical and horizontal), German and the other Latin-script languages of that set
 * (horizontal). Measured: ja, zh-Hans, zh-Hant, de (synthetic pages and Pepper&Carrot).
 */
import { OCR_MODELS, OCR_ORIGINS, ocrModelSize, type OcrFile, type OcrModelSet } from '../catalog.ts';

export interface MangaModelSet {
  /** The id stored pages carry in `engine`, with the layout's version (reader.ts `MANGA_ENGINE`). */
  id: string;
  /** Languages (BCP 47) it reads. */
  langs: readonly string[];
  /** The subtitle reader's model set whose files it uses (stored under the same id). */
  files: OcrModelSet;
  /** Who made the models and under which licence, shown before the download. */
  licence: { models: string; licence: string; by: string; url: string };
}

const PPOCR = OCR_MODELS.find((m) => m.id === 'ppocr-v6-small')!;

export const MANGA_MODELS: readonly MangaModelSet[] = [
  {
    id: 'ppocr-v6-small',
    langs: PPOCR.langs,
    files: PPOCR,
    licence: {
      // the tiny text detector and the small text recogniser
      models: 'PaddleOCR PP-OCRv6',
      licence: 'Apache-2.0',
      by: 'PaddlePaddle',
      url: 'https://huggingface.co/PaddlePaddle',
    },
  },
];

/** The download's host: the same permission as the voices and the subtitle reader. */
export const MANGA_ORIGINS = OCR_ORIGINS;

/** The set that reads a language (`ja`, `zh-Hant`, `de-AT`…), or undefined. */
export function mangaModelFor(lang: string): MangaModelSet | undefined {
  const primary = lang.split('-')[0]!.toLowerCase();
  return MANGA_MODELS.find((m) => m.langs.some((l) => l.toLowerCase() === lang.toLowerCase() || l.toLowerCase() === primary));
}

export function mangaModelSize(set: MangaModelSet): number {
  return ocrModelSize(set.files);
}

/** Its files, in download order. */
export function mangaFiles(set: MangaModelSet): readonly OcrFile[] {
  return set.files.files;
}
