/**
 * W54, knowing words (wave 11), inside video pages and the word panel: the got-it key for due
 * words (SRS-16), reading and listening knowledge (KNOW-19) and word families (KNOW-20).
 * A content-script area (see content.ts).
 */
export const knowing = {
  'overlay.shortcut.gotIt': 'Got it: pass the card of a word due today',
  'knowing.gotIt.none': 'No word in this line has a card due today.',
  'knowing.gotIt.off': '“Got it” is off. Turn it on in Settings → Knowing words.',
  'knowing.gotIt.done': 'Card of “{word}” passed.',
  'knowing.gotIt.failed': 'That could not be saved.',
  'knowing.due': 'Card due today',
  'knowing.channels': '{reading}; {ear}.',
  'knowing.read.well': 'You read it well',
  'knowing.read.some': 'You read it fairly well',
  'knowing.read.notYet': 'Reading it, not yet',
  'knowing.ear.well': 'by ear, well',
  'knowing.ear.some': 'by ear, fairly well',
  'knowing.ear.notYet': 'by ear, not yet',
  'knowing.ear.guess': 'The ear part is a guess until you hear it more.',
  'knowing.family': 'You know {words}.',
} as const;
