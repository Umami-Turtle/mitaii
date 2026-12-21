/**
 * The recogniser models the burned-in subtitle reader downloads (not bundled: 23 MB). PaddleOCR's
 * official ONNX exports on Hugging Face, Apache-2.0, pinned to a commit and checked by SHA-256 like the
 * voices (lib/tts/catalog.ts). Measured choice: docs/burned-in-subtitles.md (sections 4 and 10).
 *
 * The set is chosen by the subtitles' language (`ocrModelFor`). Measured per language on 469 checked
 * lines (W40, section 10), the v6 small recogniser is the best that can ship for each of Chinese,
 * Japanese and German: v6 medium (76.5 MB) is not more accurate overall and 3.5 times slower, the
 * Latin and English v5 recognisers read German worse (0.6 % against 0.06 % character errors), v5
 * mobile and v6 tiny read Chinese and Japanese worse. So one pair serves Chinese (simplified and
 * traditional), Japanese, English and the Latin-script languages; Korean, Cyrillic, Arabic and
 * others have their own PaddleOCR recognisers and can be added as further entries, listed before
 * this one for their languages.
 */

/** W59: `encoder`, `decoder` and `vocab` are manga-ocr's (lib/ocr/manga/catalog.ts), stored in the same database. */
export type OcrFileRole = 'det' | 'rec' | 'recConfig' | 'encoder' | 'decoder' | 'vocab';

export interface OcrFile {
  role: OcrFileRole;
  url: string;
  sha256: string;
  size: number;
}

export interface OcrModelSet {
  id: string;
  /**
   * Languages (BCP 47 primary tags, plus zh-Hant) it reads. Measured: zh, zh-Hant, ja, de (real
   * videos and synthetic, section 10); the rest only because the alphabet holds their letters (é, ñ, ç, å…).
   */
  langs: readonly string[];
  licence: string;
  files: readonly OcrFile[];
}

const HF = 'https://huggingface.co/PaddlePaddle';
const DET = `${HF}/PP-OCRv6_tiny_det_onnx/resolve/2ba1506c0380b8f0b03dd142459aac66d4421f6c`;
const REC = `${HF}/PP-OCRv6_small_rec_onnx/resolve/b8f84f0b80c529de40b4fbb3544b84fa7233a513`;

export const OCR_MODELS: readonly OcrModelSet[] = [
  {
    id: 'ppocr-v6-small',
    langs: ['zh', 'zh-Hant', 'ja', 'en', 'de', 'fr', 'es', 'it', 'pt', 'nl'],
    licence: 'Apache-2.0 (PaddleOCR, PaddlePaddle)',
    files: [
      { role: 'det', url: `${DET}/inference.onnx`, sha256: '193bab7a04fca699a6c82e6abb5b81bdb28177f0abd4062552b04908dafb19f8', size: 1780590 },
      { role: 'rec', url: `${REC}/inference.onnx`, sha256: '5435fd747c9e0efe15a96d0b378d5bd157e9492ed8fd80edf08f30d02fa24634', size: 21159378 },
      { role: 'recConfig', url: `${REC}/inference.yml`, sha256: 'ab078671bb49f06228eadccd34f1bb501e157f7a047095ffb943ba81512c77d1', size: 150579 },
    ],
  },
];

/** The host the files come from: the permission the download asks for, like the voices'. */
export const OCR_ORIGINS = ['https://huggingface.co/*', 'https://*.hf.co/*'];

export function ocrModelFor(lang: string): OcrModelSet | undefined {
  return OCR_MODELS.find((m) => m.langs.includes(lang) || m.langs.includes(lang.split('-')[0]!));
}

export function ocrModelSize(set: OcrModelSet): number {
  return set.files.reduce((sum, f) => sum + f.size, 0);
}

/** Detection thresholds from the detector's inference.yml (PP-OCRv6 det: thresh 0.2, box 0.45, unclip 1.4). */
export const DET_SETTINGS = { thresh: 0.2, boxThresh: 0.45, unclipRatio: 1.4 } as const;
