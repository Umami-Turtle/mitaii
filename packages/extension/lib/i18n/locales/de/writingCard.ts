/** W73 (SRS-34): ein Zeichen aus dem Kopf schreiben, als Karte (siehe lib/i18n/en/writingCard.ts). */
import type { writingCard as en } from '../../en/writingCard.ts';
import type { Translation } from '../../types.ts';

export const writingCard: Translation<typeof en> = {
  'writingCard.kind': 'Schreiben',
  'writingCard.prompt': 'Schreib das fehlende Zeichen, hier oder auf Papier.',
  'writingCard.area': 'Schreib das Zeichen hier, Strich für Strich',
  'writingCard.noStrokes': 'Die Striche dieses Zeichens liegen nicht vor. Schreib es auf Papier und zeig dann die Antwort.',
  'writingCard.add': 'Beim Wiederholen schreiben',
  'writingCard.added': 'Eine Karte zum Schreiben ist in deinen Wiederholungen.',
  'writingCard.undo': 'Rückgängig',
  'writingCard.failed': 'Das hat nicht geklappt: {error}',
};
