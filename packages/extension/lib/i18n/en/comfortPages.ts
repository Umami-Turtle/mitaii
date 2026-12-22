/** Wave 13 (W70), texts of the extension's own pages: settings per language, text size, fonts, missing access. */
export const comfortPages = {
  // UX-13
  'comfortPages.lang.font': 'Subtitle font for this language',
  'comfortPages.lang.fontHint': 'Fonts made for the language come first, so every character has the right shape.',
  'comfortPages.lang.same': 'Same as all languages ({value})',
  'comfortPages.font.textbook': 'Textbook (as written by hand)',
  'comfortPages.lang.fontName': 'Another font on this computer',
  'comfortPages.lang.fontNameHint': 'Type its name as your text editor shows it. If it is not installed, the font above is used.',
  'comfortPages.lang.fontNameNone': 'Font name',
  'comfortPages.lang.size': 'Text size for this language',
  'comfortPages.lang.sizeHint': 'Compared with your other languages. Characters with many strokes are easier to read larger.',
  'comfortPages.lang.autoPause': 'Pause automatically for this language',
  'comfortPages.lang.hoverDelay': 'Wait before a word opens, for this language',
  'comfortPages.syn.language': 'font, size, CJK, kanji, hanzi, Japanese font, Chinese font, mincho, gothic, kyokasho, kaiti, larger',
  // UX-04
  'comfortPages.panelText': 'Text size in the word panel',
  'comfortPages.panelTextHint': 'Everywhere a word opens: over videos, in the reader, on manga and on web pages.',
  'comfortPages.syn.panelText': 'larger, bigger, zoom, popup, small text, accessibility, eyesight',
  // SUB-19
  'comfortPages.slowDense': 'Play hard lines a little slower',
  'comfortPages.slowDenseHint': 'Lines full of new words, or said very fast, play 10 to 15% slower; the rest stays as it is. For comfort: studies found no gain in understanding.',
  'comfortPages.syn.slowDense': 'speed, slow down, fast speech, adaptive, tempo',
  // SUB-09
  'comfortPages.hideKnown': 'Hide lines I know (experiment)',
  'comfortPages.hideKnownHint': 'A line stays blurred when you know every word of it and would probably catch them by ear. Pointing at it or <kbd>{key}</kbd> shows it. mitaii guesses what you catch, so it will sometimes be wrong.',
  'comfortPages.hideKnownShort': 'Lines stay blurred when you know every word and would probably catch them by ear.',
  'comfortPages.syn.hideKnown': 'adaptive, listening, blur, hide subtitles, experiment, beta',
  // UX-12
  'comfortPages.about.font': 'the font for “Easier to read”',
  // UX-06: in place of the keys, on a screen without a mouse
  'comfortPages.touch.keys': 'Tap a word for its meaning. Hold it for more.',
  // PLAT-20
  'comfortPages.access.title': 'mitaii has lost its access',
  'comfortPages.access.why': 'Access was switched off in the browser, so mitaii shows no subtitles on:',
  'comfortPages.access.all': 'all sites you turned it on for',
  'comfortPages.access.allow': 'Allow again',
  'comfortPages.access.leave': 'Leave it off',
} as const;
