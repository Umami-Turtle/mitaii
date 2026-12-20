import type { subTools as en } from '../../en/subTools.ts';
import type { Translation } from '../../types.ts';

export const subTools: Translation<typeof en> = {
  'overlay.shortcut.fixLine': 'Die gezeigte Zeile berichtigen: Wörter oder Zeiten',
  'overlay.shortcut.skipSilences': 'Stille Stellen zwischen den Zeilen überspringen (nochmal: aus)',
  'overlay.shortcut.coverBar': 'Ein Balken über den Untertiteln des Videos (nochmal: weg)',
  'overlay.shortcut.verticalLine': 'Japanische und chinesische Zeilen von oben nach unten, am Rand',
  'overlay.shortcut.ownFullscreen': 'Vollbild mit der Zeile von mitaii',

  // In the subtitle manager next to W34's clean-up switches, whose keys share the content area's `subs.` prefix.
  'subs.cleanup.joinBroken': 'Einen Satz verbinden, der auf zwei Zeilen verteilt ist',
  'subs.cleanup.splitLong': 'Sehr lange Zeilen an Komma oder Punkt teilen (ihre Zeiten werden geschätzt)',
  'subs.cleanup.cjkSpaces': 'Leerzeichen in japanischen und chinesischen Zeilen aufräumen',

  'subTools.cover.label': 'Balken über den Untertiteln des Videos',
  'subTools.cover.hint': 'Ziehen verschiebt ihn, Ziehen an der Ecke ändert die Größe. Pfeiltasten verschieben ihn, Umschalt und Pfeile ändern die Größe, Entf nimmt ihn weg.',
  'subTools.cover.on': 'Balken über den Untertiteln ({key} nimmt ihn weg)',
  'subTools.cover.off': 'Balken weg',

  'subTools.map.label': 'Schwere Stellen in diesem Video',
  'subTools.map.hint': 'Orange: Zeilen mit vielen Wörtern, die du noch nicht kennst. Klicken springt hin.',
  'subTools.map.spot': { one: '{time}: {count} Wort, das du noch nicht kennst', other: '{time}: {count} Wörter, die du noch nicht kennst' },

  'subTools.silences.on': 'Stille Stellen werden übersprungen ({key} hört auf)',
  'subTools.silences.fastOn': 'Stille Stellen laufen schnell ({key} hört auf)',
  'subTools.silences.off': 'Stille Stellen laufen normal',
  'subTools.silences.skipped': { one: '{count} Sekunde ohne Sprache übersprungen', other: '{count} Sekunden ohne Sprache übersprungen' },
  'subTools.silences.back': 'Zurück',

  'subTools.vertical.on': 'Zeilen von oben nach unten',
  'subTools.vertical.off': 'Zeilen quer',
  'subTools.vertical.notHere': 'Nur japanische und chinesische Zeilen können von oben nach unten laufen',

  'subTools.fullscreen.bare': 'Im Vollbild des Browsers ist nur das Video zu sehen, die Zeile von mitaii kann dort nicht erscheinen. {key} macht ein Vollbild mit der Zeile.',
  'subTools.fullscreen.on': 'Vollbild mit der Zeile von mitaii ({key} oder Esc beendet es)',
  'subTools.fullscreen.refused': 'Der Browser hat hier kein Vollbild erlaubt',

  'subTools.drm.title': 'Kopiergeschütztes Video',
  'subTools.drm.chromium': 'Zeilen, Nachschlagen und Karten gehen wie immer. Kartenbilder kommen vom Vorschaubild der Seite, und das Bild kann nicht nach Untertiteln gelesen werden. Für Ton auf Karten wähle „Ton dieses Tabs für Karten aufnehmen“ beim mitaii-Knopf in der Symbolleiste.',
  'subTools.drm.firefox': 'Zeilen, Nachschlagen und Karten gehen wie immer. Kartenbilder kommen vom Vorschaubild der Seite, das Bild kann nicht nach Untertiteln gelesen werden, und Firefox kann den Ton geschützter Videos nicht für Karten aufnehmen.',

  'subTools.machine.speech': 'Auto',
  'subTools.machine.picture': 'Gelesen',
  'subTools.machine.speechLong': 'Von Spracherkennung gemacht: Wörter können falsch gehört sein',
  'subTools.machine.pictureLong': 'Aus dem Bild gelesen: Zeichen können falsch sein',
  'subTools.doubtful': 'Die Spracherkennung war sich bei diesem Wort nicht sicher',

  'subTools.edit.button': 'Diese Zeile berichtigen',
  'subTools.edit.title': 'Zeile berichtigen',
  'subTools.edit.text': 'Wörter',
  'subTools.edit.start': 'Beginnt',
  'subTools.edit.end': 'Endet',
  'subTools.edit.startNow': 'Beginnt jetzt',
  'subTools.edit.endNow': 'Endet jetzt',
  'subTools.edit.save': 'Speichern',
  'subTools.edit.split': 'Am Cursor teilen',
  'subTools.edit.merge': 'Mit der nächsten Zeile verbinden',
  'subTools.edit.cancel': 'Abbrechen',
  'subTools.edit.hint': 'Strg+Enter speichert, Esc bricht ab. Zeiten sehen so aus: 1:02,5.',
  'subTools.edit.badTime': 'Schreib die Zeit so: 1:02,5',
  'subTools.edit.badOrder': 'Die Zeile muss nach ihrem Beginn enden',
  'subTools.edit.empty': 'Eine Zeile braucht Wörter',
  'subTools.edit.noSplit': 'Setz den Cursor zuerst zwischen zwei Wörter',
  'subTools.edit.saved': 'Zeile berichtigt',
  'subTools.edit.split.done': 'Zeile in zwei geteilt',
  'subTools.edit.merged': 'Zeilen verbunden',
  'subTools.edit.undone': 'Berichtigung zurückgenommen',
  'subTools.edit.missing': { one: '{count} Berichtigung passt nicht mehr zu dieser Spur', other: '{count} Berichtigungen passen nicht mehr zu dieser Spur' },
  'subTools.fixedMark': 'Von dir berichtigt',

  'subTools.export.srt': 'Als SRT speichern',
  'subTools.export.vtt': 'Als VTT speichern',
  'subTools.export.label': 'Die Zeilen als Datei speichern, mit deinen Berichtigungen und der Zeit',
  'subTools.export.done': 'Gespeichert als {name}',
  'subTools.export.none': 'Es sind keine Untertitelzeilen zu sehen.',

  'subTools.notes.show': 'Mit Hinweisen',
  'subTools.notes.hint': 'Die Spur, wie sie geschrieben ist, mit Hinweisen wie [Musik], die die Zeile weglässt',
};
