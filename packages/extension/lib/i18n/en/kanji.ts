/** The facts of a kanji in the word panel's character breakdown, from KANJIDIC2 (DICT-04). */
export const kanji = {
  'kanji.strokes': { one: '{count} stroke', other: '{count} strokes' },
  'kanji.grade': 'school year {grade}',
  'kanji.gradeJoyo': 'everyday kanji (secondary school)',
  'kanji.gradeNames': 'used in names',
  'kanji.jlpt': 'old JLPT level {level}',
  'kanji.frequency': 'no. {rank} in newspapers',
  'kanji.on': 'On reading',
  'kanji.kun': 'Kun reading',
} as const;
