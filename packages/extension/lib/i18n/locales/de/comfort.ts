import type { comfort as en } from '../../en/comfort.ts';
import type { Translation } from '../../types.ts';

export const comfort: Translation<typeof en> = {
  'comfort.panel.more': 'Mehr',
  'comfort.touch.more': 'hier tippen für mehr',
  'comfort.touch.save': 'Karte speichern',
  'comfort.touch.saveExpression': '„{text}“ speichern',
  'comfort.touch.known': 'Bekannt',
  'comfort.touch.ignore': 'Ignorieren',
  'comfort.touch.unknown': 'Unbekannt',
  'comfort.touch.close': 'Schließen',
  'comfort.touch.phrase': 'Tippe auf ein weiteres Wort, um alles bis dorthin nachzuschlagen',
  'comfort.pace.slowed': 'Diese schwere Zeile läuft etwas langsamer',
  'comfort.hide.told': 'Du kennst hier jedes Wort, darum ist die Zeile verborgen. {key} zeigt sie.',
  // PLAT-14
  'overlay.shortcut.smallWindow': 'Kleines Fenster im Vordergrund, mit der Zeile von mitaii',
  'comfort.pip.on': '{key} holt das Video zurück. Ein Klick aufs Bild hält an.',
  'comfort.pip.refused': 'Dieser Browser kann hier kein Video mit der Zeile von mitaii in ein kleines Fenster legen.',
  'comfort.pip.native': 'Das kleine Fenster des Browsers zeigt nur das Bild. {key} macht eines mit der Zeile von mitaii.',
};
