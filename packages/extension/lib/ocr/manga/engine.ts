/**
 * What `engine` says on pages the page reader read (reader.ts): the models and the layout's version.
 * Apart from reader.ts so the manga page can tell which pages to read again without loading the reader.
 */
export const MANGA_ENGINE = 'ppocr-v6-small+manga-2';
/** W59 (MANGA-18): the same, with Japanese blocks read again by manga-ocr. */
export const MANGA_ENGINE_MOCR = 'ppocr-v6-small+manga-ocr+manga-2';
