import type { watchTools as en } from '../../en/watchTools.ts';
import type { Translation } from '../../types.ts';

export const watchTools: Translation<typeof en> = {
  'overlay.shortcut.missedLine': 'Nicht verstanden: zurück zur letzten Zeile, mit Text (zweimal: eine weiter zurück)',
  'overlay.shortcut.bookmarkLine': 'Diese Zeile merken, um später ein Wort zu wählen (nochmal: wieder weg)',
  'watchTools.missed': 'Noch einmal, mit Text',
  'watchTools.missedBack': { one: '{count} Sekunde zurück', other: '{count} Sekunden zurück' },
  'watchTools.bookmarked': 'Zeile gemerkt ({key} nochmal nimmt sie wieder weg)',
  'watchTools.unbookmarked': 'Gemerkte Zeile entfernt',
  'watchTools.bookmarkFailed': 'Die Zeile wurde nicht gemerkt',
  'watchTools.soundOnly': 'Diese Zeile ist nur ein Geräusch, keine Wörter',
  'watchTools.held': 'Erst hören: Der Text kommt am Ende der Zeile ({key} zeigt ihn jetzt)',
  'watchTools.speaker': '{name}:',
  'watchTools.bookmarkMark': 'Gemerkt',
  'watchTools.transcript.saved': 'Nur gemerkte Zeilen',
  'watchTools.transcript.noSaved': 'In diesem Video ist noch keine Zeile gemerkt.',
  'watchTools.phrase.letGo': 'Loslassen, um „{text}“ nachzuschlagen',
  'watchTools.phrase.failed': 'Diese Wortgruppe ließ sich nicht nachschlagen',
};
