/** W49: the manga page reader (lib/ocr/manga): the licence shown before its download, and its errors. */
export const mangaOcr = {
  /** Inside “Reading pages needs a one-time download of {size} ({licence}).” (manga.ocr.needsDownload). */
  'mangaOcr.licence': '{models} by {by}, {licence} licence',
  'mangaOcr.error.notInstalled': 'The page reader is not downloaded yet.',
  'mangaOcr.error.language': 'Pages in this language cannot be read from pictures yet.',
  'mangaOcr.error.stopped': 'The page reader stopped unexpectedly. Please try again.',
} as const;
