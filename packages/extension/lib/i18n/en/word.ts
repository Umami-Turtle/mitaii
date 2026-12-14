/**
 * The word popup and full panel (lib/word-popup.ts), over videos and on web pages, and why a word is
 * in its state (KNOW-14). The reasons come from the engine in English; lib/overlay/explain-text.ts
 * says them again in the interface language with these texts.
 */
export const word = {
  'word.notInDictionary': 'Not in the dictionary',
  'word.aiPick': 'AI’s pick for this line',
  'word.aiPickSense': 'Meaning {n} in the built-in dictionary below.',
  'word.translate': 'Translate with AI',
  'word.translateLabel': 'Translate these meanings into {language} with AI',
  'word.translating': 'Translating…',
  /** Before the original of a meaning AI translated: "English: dog". */
  'word.original': '{language}:',
  'word.undo': 'Undo',
  'word.undoLabel': 'Undo this automatic change',
  'word.undoing': 'Undoing…',
  'word.undoFailed': 'The change could not be undone.',
  'word.state.new': 'new',
  'word.state.seen': 'seen before',
  'word.state.lookedUp': 'looked up before',
  'word.state.learning': 'learning',
  'word.state.known': 'known',
  'word.state.ignored': 'ignored',

  // Why a word is in its state. Sentences are joined with a space.
  'word.why.notMet': 'You have not met this word yet.',
  'word.why.times': { one: 'once', other: '{count} times' },
  'word.why.twice': 'twice',
  'word.why.sessions': { one: 'one session', other: '{count} sessions' },
  'word.why.lookedUp': 'Looked up {times}.',
  'word.why.seen': 'Seen {times}, never looked up.',
  'word.why.seenLookedUp': 'Seen {times}, looked up {looked}.',
  'word.why.glancedKnown': 'It was taken as known, but you checked it in the quick popup.',
  'word.why.lookedUpKnown': 'It was taken as known, but you looked it up.',
  'word.why.assumed': 'Seen {times} in {sessions}, never looked up.',
  'word.why.assumedSince': 'Seen {times} in {sessions} since you last looked it up.',
  'word.why.markedKnown': 'You marked it known.',
  'word.why.markedIgnored': 'You chose to ignore it.',
  'word.why.markedNew': 'You marked it as new.',
  'word.why.lapses': 'You have looked it up again {times} since.',
  'word.why.cardAdded': 'You made a flashcard for it.',
  'word.why.cardMatured': 'You know its flashcard well.',
  'word.why.cardForgotten': 'You forgot its flashcard in a review.',
  'word.why.cardRemoved': 'Its flashcard was removed before you knew it well.',
  'word.why.undoKnown': 'You said you do not know it yet.',
  'word.why.undo': 'You took back the last automatic change.',
  'word.why.name': 'It looks like a name, so it is not counted in how much you understand.',
  'word.why.number': 'It is a number, so it is not counted in how much you understand.',
  'word.why.interjection': 'It is an exclamation or a sound, so it is not counted in how much you understand.',
  'word.why.junk': 'It does not look like a word, so it is not counted in how much you understand.',
} as const;
