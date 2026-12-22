/**
 * Wave 12 (W63): the watching tools inside video pages.
 */
export const watchMore = {
  // DISC-03
  'watchMore.ready.label': 'Get ready for this video',
  'watchMore.ready.text': 'Two minutes on the words that matter most here, before you start?',
  'watchMore.ready.open': 'Get ready',
  'watchMore.ready.notNow': 'Not now',
  'watchMore.ready.never': 'Don’t offer for this series',
  'watchMore.ready.neverDone': 'Not offered for this series any more. The subtitle manager turns it back on.',
  'watchMore.ready.failed': 'Getting ready did not open',
  // SUB-68
  'watchMore.video.again': 'Subtitles on the video you chose here before',
  // ACQ-23
  'watchMore.sync.heard': 'Compared with what is said in the video',
  'watchMore.sync.cut': 'From here on the subtitles were {how}; fixed',
  'watchMore.sync.unrelated': 'These subtitles don’t seem to go with this video',
  'watchMore.sync.unrelatedHint': 'They don’t match when people speak. {key} shows other ones.',
  // ACQ-14
  'watchMore.sound.other': 'The sound is {playing} now, the subtitles are {language}',
  'watchMore.sound.otherHint': 'This video has {language} sound too. Choose it in the player to hear what you read.',
  'watchMore.sound.dubbed': 'The sound is dubbed: the subtitles may say it in other words',
  'watchMore.sound.dubbedHint': 'Dub and subtitles are often translated separately. The original sound, or closed captions (CC), fit better.',
  'watchMore.sound.dubbedBetter': 'This video also has subtitles written from the sound.',
  'watchMore.sound.use': 'Use them',
  // PLAT-12
  'watchMore.site.stopped': 'No subtitles from {site}, though they used to come',
  'watchMore.site.stoppedHint': 'Probably our fault, not yours: sites change, and an update of mitaii fixes it. Until then try loading the page again, or {key} to search or load a file.',
} as const;
