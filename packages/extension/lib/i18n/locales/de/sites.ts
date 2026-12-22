import type { sites as en } from '../../en/sites.ts';
import type { Translation } from '../../types.ts';

export const sites: Translation<typeof en> = {
  'sites.sharedKeys': '* Diese Taste benutzt auch die Seite selbst. Solange Untertitel zu sehen sind, geht mitaii vor; in den Einstellungen lässt sie sich für diese Seite abschalten.',
  'sites.sound.left': 'Karte ohne Ton gespeichert: Das Video läuft auf {language}. Stell den Ton auf die Sprache um, die du lernst, dann kommt auch die Stimme mit.',
  'sites.sound.card': 'Als du diese Karte gemacht hast, lief das Video in einer anderen Sprache, deshalb fehlt der Ton. Wechsle die Tonspur des Videos und speichere die Zeile noch einmal, dann kommt die Stimme dazu.',
  'overlay.shortcut.couchMode': 'Sofamodus: größere Schrift, für Fernbedienung oder Controller',
  'sites.couch.on': 'Sofamodus. ← → Zeilen, ↓ Wörter, ↑ Übersetzung, OK spielt ab oder öffnet das Wort. {key} (Start am Controller) beendet ihn.',
  'sites.couch.off': 'Der Sofamodus ist aus.',
  'sites.archive.locked': 'Dieses Archiv ist mit einem Passwort geschützt, mitaii kann es nicht lesen.',
  'sites.archive.parts': 'Das ist ein Teil eines Archivs aus mehreren Dateien. Entpacke es selbst und lade die Untertiteldatei.',
  'sites.archive.broken': 'Dieses Archiv ist beschädigt und lässt sich nicht entpacken.',
  'sites.archive.tooBig': 'Dieses Archiv ist zu groß für Untertitel. Entpacke es selbst und lade die Untertiteldatei.',
};
