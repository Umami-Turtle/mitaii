import type { cardLayout as en } from '../../en/cardLayout.ts';
import type { Translation } from '../../types.ts';

/** W73 (SRS-26): das Aussehen der Antwort einer Karte. */
export const cardLayout: Translation<typeof en> = {
  'layout.open': 'Kartenlayout',
  'layout.title': 'Kartenlayout',
  'layout.intro': 'So sieht die Antwort einer Karte aus. Die Frage bleibt gleich.',
  'layout.meaning': 'Bedeutung zuerst',
  'layout.meaningHint': 'Das Wort und seine Bedeutung, dann die Szene mit kleinem Bild.',
  'layout.picture': 'Bild zuerst',
  'layout.pictureHint': 'Die Szene groß oben, dann die Zeile und die Bedeutung.',
  'layout.beside': 'Nebeneinander',
  'layout.besideHint': 'Links das Bild, rechts die Wörter.',
  'layout.short': 'Kurz',
  'layout.shortHint': 'Nur das Wort, seine Bedeutung, die Übersetzung und deine Notizen.',
  'layout.more': 'Szene zeigen',
  'layout.sample.gloss': 'Hund',
  'layout.sample.translation': 'Der Hund schläft im Garten.',
  'layout.sample.title': 'Ein Beispiel',
};
