/**
 * W31 (SUB-44): reading burned-in subtitles from the picture, as shown inside video pages (the
 * overlay's notes, the subtitle list's track) and the background's download errors. Content-script
 * area (en/content.ts). The settings page's texts are in ocrSettings.ts.
 */
export const ocr = {
  /** The track in the subtitle list. */
  'ocr.source': 'Read from the picture',
  'ocr.starting': 'Reading the subtitles from the picture. Each line appears a moment after it is shown in the video.',
  'ocr.finding': 'Reading the picture…',
  'ocr.nothing': 'No subtitles were found in the picture, so mitaii stopped reading it.',
  'ocr.unreadable': 'This video’s picture can’t be read: it comes from another site that doesn’t allow it.',
  'ocr.protected': 'This site protects its video, so mitaii can’t read subtitles from its picture.',
  'ocr.failed': 'Reading the picture stopped: {error}',
  'ocr.notAvailable': 'Reading subtitles from the picture isn’t available for {language} yet.',
  'ocr.offerTitle': 'This video has no subtitles of its own.',
  'ocr.offerSetup': 'If its subtitles are part of the picture, mitaii can read them. Turn this on in Settings (a one-time download of {size}).',
  'ocr.offerRead': 'If its subtitles are part of the picture, mitaii can read them.',
  'ocr.offerOpenSettings': 'Open Settings',
  'ocr.offerStart': 'Read the picture',
  'ocr.error.http': 'The download failed (HTTP {status}).',
  'ocr.error.offline': 'The text reader could not be downloaded. Check your connection and try again.',
  'ocr.error.checksum': 'The downloaded file was damaged ({file}). Please try again.',
  'ocr.error.noAccess': 'mitaii needs permission to reach Hugging Face to download the text reader.',
  'ocr.error.storage': 'The text reader was downloaded but could not be saved: your disk may be full. Free some space and try again.',
  'ocr.error.notInstalled': 'The text reader is not downloaded. Turn on “Read subtitles from the picture” in Settings.',
  'ocr.error.language': 'There is no text reader for this language yet.',
  'ocr.error.noAnswer': 'The text reader did not answer.',
} as const;
