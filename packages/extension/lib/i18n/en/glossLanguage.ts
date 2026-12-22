/** The learner's own language for meanings (lib/gloss-language.ts, lib/gloss-language-setting.tsx). */
export const glossLanguage = {
  'gloss.label': 'Your language',
  'gloss.description': 'Meanings are shown in this language where the dictionary has them, and in English otherwise.',
  'gloss.browserDefault': 'Same as the browser ({language})',
  'gloss.monolingualLabel': 'Definitions in the language you are learning',
  'gloss.monolingualDescription': 'Where the dictionary has them (German today), show definitions written in the language itself instead of translations.',
  // W75 (LANG-13)
  'gloss.throughLabel': 'Learn {language} through',
  'gloss.throughDescription': 'Practise two languages at once: meanings and the second subtitle line come in this language.',
  'gloss.throughOwn': 'Your language ({language})',
} as const;
