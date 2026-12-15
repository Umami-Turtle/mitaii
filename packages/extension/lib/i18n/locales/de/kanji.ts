import type { kanji as en } from '../../en/kanji.ts';
import type { Translation } from '../../types.ts';

export const kanji: Translation<typeof en> = {
  'kanji.strokes': { one: '{count} Strich', other: '{count} Striche' },
  'kanji.grade': '{grade}. Schuljahr',
  'kanji.gradeJoyo': 'Alltagskanji (weiterführende Schule)',
  'kanji.gradeNames': 'in Namen verwendet',
  'kanji.jlpt': 'alte JLPT-Stufe {level}',
  'kanji.frequency': 'Nr. {rank} in Zeitungen',
  'kanji.on': 'On-Lesung',
  'kanji.kun': 'Kun-Lesung',
};
