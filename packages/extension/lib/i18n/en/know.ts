/**
 * Knowing words over time, inside video pages (W35): the fading note in a word's reason (KNOW-22)
 * and the post-watch summary on the end card (DISC-04). A content-script area (see content.ts).
 */
export const know = {
  'know.fading': { one: 'You have not met it for about a month, so it may be fading.', other: 'You have not met it for about {count} months, so it may be fading.' },
  'know.why.watching': 'Taken as known from watching.',
  'know.why.vocabCheck': 'Taken as known from your vocabulary check. Look it up and it stops counting as known.',
  'know.end.time': { one: '{count} minute watched', other: '{count} minutes watched' },
  'know.end.newWords': { one: '{count} new word met', other: '{count} new words met' },
  'know.end.mined': { one: '{count} card saved', other: '{count} cards saved' },
  'know.end.nowKnown': { one: '{count} word now looks known', other: '{count} words now look known' },
  'know.end.progress': 'See your progress',
} as const;
