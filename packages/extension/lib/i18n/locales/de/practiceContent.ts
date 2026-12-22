/** W64 (DICT-13): Bedeutung zuerst raten, im Wortfenster (siehe lib/i18n/en/practiceContent.ts). */
import type { practiceContent as en } from '../../en/practiceContent.ts';
import type { Translation } from '../../types.ts';

export const practiceContent: Translation<typeof en> = {
  'practiceContent.guess.label': 'Welche Bedeutung passt?',
  'practiceContent.guess.loading': 'Welche Bedeutung passt? …',
  'practiceContent.guess.choose': 'wählen',
  'practiceContent.guess.show': 'Antwort zeigen',
  'practiceContent.guess.right': 'Richtig.',
  'practiceContent.guess.wrong': 'Nicht „{meaning}“.',
};
