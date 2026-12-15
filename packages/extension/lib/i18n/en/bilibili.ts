/** What the Bilibili adapter says inside Bilibili's player (lib/adapters/bilibili.ts, SUB-43). */
export const bilibili = {
  'bilibili.track.uploader': 'Bilibili: {language}',
  'bilibili.track.speech': 'Bilibili: {language} (machine-made from the speech)',
  'bilibili.track.translation': 'Bilibili: {language} (machine translation)',
  'bilibili.noTrack': 'This video has no subtitle track on Bilibili. Its subtitles are probably part of the picture. Drop a subtitle file onto the video, or press {key} to search online.',
  'bilibili.noTrackInLanguage': 'This video has no {language} subtitle track on Bilibili. Drop a subtitle file onto the video, or press {key} to search online.',
  'bilibili.listFailed': 'Bilibili’s list of subtitles could not be read (Bilibili may have changed; an update of mitaii will fix it). Drop a subtitle file onto the video, or press {key} to search online.',
} as const;
