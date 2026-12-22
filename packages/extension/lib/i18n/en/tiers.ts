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
  // W62: what the languages with rules of their own can do, and what they cannot yet.
  'tier.good.es': '<strong>Good support</strong>: the panel names the form of each word (tuviera: past subjunctive of tener), splits off pronouns joined to verbs (dámelo) and gives nouns their gender. Meanings come from Wiktionary. A form that fits several people (tuviera: I, he, she) is shown with all of them.',
  'tier.good.fr': '<strong>Good support</strong>: the panel names the form of each word (irait: conditional of aller), keeps l’ and qu’ apart from the word after them and gives nouns their gender. Meanings come from Wiktionary. Forms that sound and look alike are sometimes named wrongly.',
  'tier.good.ru': '<strong>Good support</strong>: words show their stress and ё, the case they stand in, and verbs their partner of the other aspect. Meanings come from Wiktionary. Where several cases look the same, all are listed; the sentence does not decide between them yet.',
  'tier.good.ko': '<strong>Good support</strong>: endings and particles are split from the word and explained (먹었습니다: 먹다, past, formal), and what you know is kept for the word, not for each ending. Meanings come from Wiktionary. About one word in twelve is still explained wrongly or not at all, mostly short words with several meanings.',
  'tier.good.ar': '<strong>Good support</strong>: attached words are split off (وكتابه: and, book, his), words not known yet show their vowels, and verbs their root and form. Meanings come from Wiktionary. It knows written standard Arabic; dialects as spoken in films are mostly missing.',
  'tier.good.th': '<strong>Good support</strong>: words are split by frequency, compounds show their parts, syllables their tones, and particles such as ครับ and นะ are explained. Meanings come from Wiktionary. Names and slang are often split wrongly.',
} as const;
