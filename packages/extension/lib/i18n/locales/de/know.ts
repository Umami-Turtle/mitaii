import type { know as en } from '../../en/know.ts';
import type { Translation } from '../../types.ts';

export const know: Translation<typeof en> = {
  'know.fading': { one: 'Du hast es seit etwa einem Monat nicht mehr gesehen, vielleicht verblasst es.', other: 'Du hast es seit etwa {count} Monaten nicht mehr gesehen, vielleicht verblasst es.' },
  'know.why.watching': 'Vom Zuschauen als bekannt angenommen.',
  'know.why.vocabCheck': 'Aus deinem Wortschatztest als bekannt angenommen. Schlägst du es nach, zählt es nicht mehr als bekannt.',
  'know.end.time': { one: '{count} Minute geschaut', other: '{count} Minuten geschaut' },
  'know.end.newWords': { one: '{count} neues Wort getroffen', other: '{count} neue Wörter getroffen' },
  'know.end.mined': { one: '{count} Karte gespeichert', other: '{count} Karten gespeichert' },
  'know.end.nowKnown': { one: '{count} Wort scheint jetzt bekannt', other: '{count} Wörter scheinen jetzt bekannt' },
  'know.end.progress': 'Deinen Fortschritt ansehen',
};
