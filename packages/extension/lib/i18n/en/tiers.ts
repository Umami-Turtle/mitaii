/** How well mitaii supports a language (LANG-02), shown where the learner picks one. */
export const tiers = {
  'tier.full': 'Full support',
  'tier.good': 'Good support',
  'tier.basic': 'Basic support',
  'tier.fullHint': '<strong>Full support</strong>: words are split by a tool made for this language and explained by a curated dictionary.',
  'tier.goodHint': '<strong>Good support</strong>: words are split by a general method and explained by a dictionary built from Wiktionary.',
  'tier.basicHint': '<strong>Basic support</strong>: words are split at spaces or by matching known words, but there is no dictionary yet; AI help can explain them if you turn it on.',
  'tier.untilFull': 'Full support once its dictionary is downloaded.',
  'tier.untilGood': 'Good support once its dictionary is downloaded.',
} as const;
