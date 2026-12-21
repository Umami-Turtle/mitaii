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
 *
 * W59 (MANGA-18): `MANGA_OCR` is an optional second download for Japanese: manga-ocr (Maciej Budyś,
 * kha-white; Apache-2.0; trained with the Manga109-s and CC-100 datasets), which reads each block's
 * text far better than the general recogniser. onnx-community's ONNX export, the vocabulary from
 * kha-white's own repository, both pinned to commits on Hugging Face and checked by SHA-256. Which
 * quantisation: measured in docs/manga-ocr.md, section 9.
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
  licence: { models: string; licence: string; by: string; url: string; data?: string };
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

// ------------------------------------------------------------------ manga-ocr (W59, MANGA-18)

const MOCR_ONNX = 'https://huggingface.co/onnx-community/manga-ocr-base-ONNX/resolve/f9023406bb2f6b17df67bc4a327c56ecd20611f0/onnx';
const MOCR_VOCAB = 'https://huggingface.co/kha-white/manga-ocr-base/resolve/aa6573bd10b0d446cbf622e29c3e084914df9741/vocab.txt';

/** The exports measured (docs/manga-ocr.md, section 9): encoder and decoder of each. */
export const MOCR_EXPORTS = {
  int8: {
    encoder: { sha256: 'ddd1af56963093795705fa38da6ce7e6567d1658e7c7359db7e13fcd37dbf279', size: 86967767 },
    decoder: { sha256: '2e7177d2b0a59f1c612b694ed70c13971bee765cc2b2bc7bc9376e4753652f27', size: 29627936 },
  },
  q4: {
    encoder: { sha256: '76090259d3e3eefa4cde6390f054ba48339725f2ecbdd3cfb7a2e4be0ad8d1d7', size: 56733349 },
    decoder: { sha256: '607a4af139c61896149f38d0e91650c43fba3f2ef4325bae347287e64167ced1', size: 35832077 },
  },
  q4f16: {
    encoder: { sha256: 'f491a4507ee9f4306b882abb13362a025439afef52a5f9c07d26623aea3bccd1', size: 49758716 },
    decoder: { sha256: 'e4074ed66fae74104a95dae8e74360efe6d695ea2df27ebb2f90e3dacc4d8dc6', size: 24052350 },
  },
} as const;

export type MocrExport = keyof typeof MOCR_EXPORTS;
/** The export shipped (measured: docs/manga-ocr.md, section 9). */
export const MOCR_EXPORT: MocrExport = 'int8';

function mocrSet(variant: MocrExport): MangaModelSet {
  const e = MOCR_EXPORTS[variant];
  return {
    id: `manga-ocr-${variant}`,
    langs: ['ja'],
    files: {
      id: `manga-ocr-${variant}`,
      langs: ['ja'],
      licence: 'Apache-2.0 (manga-ocr, kha-white)',
      files: [
        { role: 'vocab', url: MOCR_VOCAB, sha256: '344fbb6b8bf18c57839e924e2c9365434697e0227fac00b88bb4899b78aa594d', size: 24072 },
        { role: 'decoder', url: `${MOCR_ONNX}/decoder_model_${variant}.onnx`, ...e.decoder },
        { role: 'encoder', url: `${MOCR_ONNX}/encoder_model_${variant}.onnx`, ...e.encoder },
      ],
    },
    licence: {
      models: 'manga-ocr',
      licence: 'Apache-2.0',
      by: 'Maciej Budyś (kha-white)',
      url: 'https://github.com/kha-white/manga-ocr',
      data: 'Manga109-s, CC-100',
    },
  };
}

/** manga-ocr, the optional download that reads Japanese blocks' text (MANGA-18). */
export const MANGA_OCR: MangaModelSet = mocrSet(MOCR_EXPORT);

/** manga-ocr's set for a language, or undefined (it reads Japanese only). */
export function mocrModelFor(lang: string): MangaModelSet | undefined {
  return lang.split('-')[0]!.toLowerCase() === 'ja' ? MANGA_OCR : undefined;
}
