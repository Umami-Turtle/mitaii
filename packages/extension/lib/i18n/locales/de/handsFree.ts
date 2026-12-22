/** W73 (SRS-20): Wiederholen nach Gehör (siehe lib/i18n/en/handsFree.ts). */
import type { handsFree as en } from '../../en/handsFree.ts';
import type { Translation } from '../../types.ts';

export const handsFree: Translation<typeof en> = {
  'handsFree.open': 'Nach Gehör wiederholen',
  'handsFree.title': 'Nach Gehör wiederholen',
  'handsFree.intro': 'Jede Zeile wird abgespielt, dann ist Zeit zum Nachdenken, dann hörst du sie noch einmal mit ihrer Bedeutung. Antworte mit einer Taste oder mit „Weiter“ und „Zurück“ an Kopfhörer oder Tastatur. Eine Karte ohne Antwort bleibt fällig.',
  'handsFree.none': 'Keine der heutigen Karten hat einen Ton. Karten aus Videos haben einen, und die anderen kann eine heruntergeladene Stimme vorlesen.',
  'handsFree.position': 'Karte {n} von {count}',
  'handsFree.listening': 'Hör zu',
  'handsFree.thinking': 'Was bedeutet es?',
  'handsFree.answer': 'Die Antwort',
  'handsFree.paused': 'Pause',
  'handsFree.pause': 'Anhalten',
  'handsFree.resume': 'Weiter',
  'handsFree.knew': 'Gewusst',
  'handsFree.forgot': 'Nicht gewusst',
  'handsFree.stop': 'Beenden',
  'handsFree.wait': 'Zeit zum Nachdenken',
  'handsFree.seconds': '{n} Sekunden',
  'handsFree.voice': 'Bedeutung vorlesen',
  'handsFree.noVoice': 'Dieses Gerät hat keine Stimme für die Sprache der Bedeutungen, darum werden sie nur gezeigt.',
  'handsFree.undone': 'Die letzte Antwort ist zurückgenommen.',
  'handsFree.done': { one: '{count} Karte beantwortet.', other: '{count} Karten beantwortet.' },
  'handsFree.left': { one: '{count} Karte ohne Antwort bleibt fällig.', other: '{count} Karten ohne Antwort bleiben fällig.' },
  'handsFree.close': 'Zurück zum Wiederholen',
  'handsFree.failed': 'Das hat nicht geklappt: {error}',
};
