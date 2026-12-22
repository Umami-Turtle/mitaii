/** W59 (wave 11): manga accuracy and comfort: manga-ocr, side text, reading on import, a volume's language, scanned PDFs. */
export const mangaMore = {
  /** Added after “manga-ocr by …, Apache-2.0 licence”. */
  'mangaMore.trainedOn': ', made with the {data} datasets',

  'mangaMore.models.heading': 'Reading pages from their pictures',
  'mangaMore.models.intro': 'Pages without text can be read from their pictures, on this computer. Nothing is sent anywhere.',
  'mangaMore.models.reader': 'Page reader',
  'mangaMore.models.readerWhat': 'Finds the bubbles and reads Japanese, Chinese, German and other languages written in Latin letters.',
  'mangaMore.models.better': 'Better Japanese text (manga-ocr)',
  'mangaMore.models.betterWhat': 'Reads the text of Japanese bubbles with far fewer mistakes. Each page takes longer to read.',
  'mangaMore.models.ready': 'Downloaded. {licence}.',
  'mangaMore.models.notReady': 'Needs a one-time download of {size}. {licence}.',
  'mangaMore.models.download': 'Download ({size})',
  'mangaMore.models.downloadName': 'Download {name}',
  'mangaMore.models.progress': 'Downloading {name}',
  'mangaMore.models.cancel': 'Cancel',
  'mangaMore.models.cancelled': 'Download stopped. It goes on from where it stopped next time.',
  'mangaMore.models.done': '{name} is ready.',
  'mangaMore.models.remove': 'Remove',
  'mangaMore.models.removeName': 'Remove {name}',
  'mangaMore.models.removed': '{name} was removed. Pages keep the text already read.',
  'mangaMore.models.removeFailed': 'It could not be removed.',

  'mangaMore.better.offer': 'For better Japanese text, download manga-ocr ({size}) in the library.',
  'mangaMore.again.button': { one: 'Read one page again with manga-ocr', other: 'Read {count} pages again with manga-ocr' },
  'mangaMore.again.hint': 'Pages read before manga-ocr was downloaded are read again with it. Pages you corrected stay as they are.',

  'mangaMore.side.label': 'Sound effects and side notes',
  'mangaMore.side.hint': 'Shows text over the art, marked with a dashed line. Printed sound effects and notes are read with less certainty; hand-drawn ones are often missed or wrong. Left out of word lists.',
  'mangaMore.side.title': 'Sound effect or side note: read with less certainty',

  'mangaMore.import.language': 'Language of the pages',
  'mangaMore.import.languageAuto': 'As the files say (else {language})',
  'mangaMore.import.read': 'Read the pages as they are imported',
  'mangaMore.import.readHint': 'Reads the text of every page in the background. You can pause it in the library.',

  'mangaMore.job.reading': 'Reading pages: {done} of {total}',
  'mangaMore.job.paused': 'Reading paused: {done} of {total} pages',
  'mangaMore.job.resume': 'Go on',
  'mangaMore.job.pauseName': 'Pause reading {title}',
  'mangaMore.job.resumeName': 'Go on reading {title}',

  'mangaMore.edit.language': 'Language',
  'mangaMore.edit.readAgain': { one: 'Read the page again in the new language', other: 'Read the {count} pages again in the new language' },
  'mangaMore.edit.readAgainHint': 'Pages read from their pictures are read again. Mokuro text and pages you corrected stay as they are.',

  'mangaMore.scan.opening': 'This PDF is a scan. Opening it in the manga reader, which reads pages from their pictures…',
  'mangaMore.scan.failed': 'The scan could not be opened: {error}',
} as const;
