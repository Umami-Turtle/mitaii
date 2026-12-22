/**
 * Wave 13 (W70), texts shown inside web pages: the word panel's "More", what a finger does in place of
 * the pointer and the keys (UX-06), and the picture-in-picture window (PLAT-14).
 */
export const comfort = {
  'comfort.panel.more': 'More',
  'comfort.touch.more': 'tap here for more',
  'comfort.touch.save': 'Save card',
  'comfort.touch.saveExpression': 'Save “{text}”',
  'comfort.touch.known': 'Known',
  'comfort.touch.ignore': 'Ignore',
  'comfort.touch.unknown': 'Not known',
  'comfort.touch.close': 'Close',
  /** SUB-80, after a long press on a word of the line. */
  'comfort.touch.phrase': 'Tap another word to look up everything up to it',
  /** SUB-19, once per video, with Undo. */
  'comfort.pace.slowed': 'This hard line plays a little slower',
  /** SUB-09, once per video. */
  'comfort.hide.told': 'You know every word here, so the line is hidden. {key} shows it.',
  // PLAT-14
  'overlay.shortcut.smallWindow': 'Small window on top, with mitaii’s line',
  'comfort.pip.on': '{key} brings the video back. Click the picture to pause.',
  'comfort.pip.refused': 'This browser can’t put a video with mitaii’s line into a small window here.',
  'comfort.pip.native': 'The browser’s small window shows only the picture. {key} makes one with mitaii’s line.',
} as const;
