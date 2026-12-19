/**
 * Wave 9 (W44): the watching tools inside video pages: "Didn't catch that" (SUB-16), bookmarked lines
 * (SUB-18), speaker names and sound-only lines (SUB-20), listen-first (SUB-08) and Shift-drag phrases
 * (SUB-17). The shortcut labels keep the `overlay.shortcut.` prefix every shortcut label has.
 */
export const watchTools = {
  'overlay.shortcut.missedLine': 'Didn’t catch that: back to the last line, with its text shown (twice: one more)',
  'overlay.shortcut.bookmarkLine': 'Bookmark this line, to choose a word later (again to remove)',
  'watchTools.missed': 'Once more, with the text',
  'watchTools.missedBack': { one: 'Back {count} second', other: 'Back {count} seconds' },
  'watchTools.bookmarked': 'Line bookmarked ({key} again removes it)',
  'watchTools.unbookmarked': 'Bookmark removed',
  'watchTools.bookmarkFailed': 'The line was not bookmarked',
  'watchTools.soundOnly': 'That line is only a sound, not words',
  'watchTools.held': 'Listening first: the text comes when the line ends ({key} shows it now)',
  'watchTools.speaker': '{name}:',
  'watchTools.bookmarkMark': 'Bookmarked',
  'watchTools.transcript.saved': 'Bookmarked lines only',
  'watchTools.transcript.noSaved': 'No bookmarked lines in this video yet.',
  'watchTools.phrase.letGo': 'Let go to look up “{text}”',
  'watchTools.phrase.failed': 'That phrase could not be looked up',
} as const;
