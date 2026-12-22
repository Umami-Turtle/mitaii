import type { mangaMore as en } from '../../en/mangaMore.ts';
import type { Translation } from '../../types.ts';

export const mangaMore: Translation<typeof en> = {
  'mangaMore.trainedOn': ', erstellt mit den Datensätzen {data}',

  'mangaMore.models.heading': 'Seiten aus ihren Bildern lesen',
  'mangaMore.models.intro': 'Seiten ohne Text können aus ihren Bildern gelesen werden, auf diesem Computer. Nichts wird verschickt.',
  'mangaMore.models.reader': 'Seitenleser',
  'mangaMore.models.readerWhat': 'Findet die Sprechblasen und liest Japanisch, Chinesisch, Deutsch und andere Sprachen in lateinischer Schrift.',
  'mangaMore.models.better': 'Besserer japanischer Text (manga-ocr)',
  'mangaMore.models.betterWhat': 'Liest den Text japanischer Sprechblasen mit viel weniger Fehlern. Jede Seite braucht länger.',
  'mangaMore.models.ready': 'Heruntergeladen. {licence}.',
  'mangaMore.models.notReady': 'Braucht einmalig einen Download von {size}. {licence}.',
  'mangaMore.models.download': 'Herunterladen ({size})',
  'mangaMore.models.downloadName': '{name} herunterladen',
  'mangaMore.models.progress': '{name} wird heruntergeladen',
  'mangaMore.models.cancel': 'Abbrechen',
  'mangaMore.models.cancelled': 'Download angehalten. Beim nächsten Mal geht er dort weiter.',
  'mangaMore.models.done': '{name} ist bereit.',
  'mangaMore.models.remove': 'Entfernen',
  'mangaMore.models.removeName': '{name} entfernen',
  'mangaMore.models.removed': '{name} wurde entfernt. Seiten behalten den schon gelesenen Text.',
  'mangaMore.models.removeFailed': 'Es konnte nicht entfernt werden.',

  'mangaMore.better.offer': 'Für besseren japanischen Text lade manga-ocr ({size}) in der Bibliothek herunter.',
  'mangaMore.again.button': { one: 'Eine Seite mit manga-ocr neu lesen', other: '{count} Seiten mit manga-ocr neu lesen' },
  'mangaMore.again.hint': 'Seiten, die vor dem Download von manga-ocr gelesen wurden, werden damit neu gelesen. Von dir korrigierte Seiten bleiben, wie sie sind.',

  'mangaMore.side.label': 'Soundeffekte und Randnotizen',
  'mangaMore.side.hint': 'Zeigt Text über den Zeichnungen, mit gestrichelter Linie markiert. Gedruckte Geräuschwörter und Notizen werden weniger sicher gelesen; von Hand gezeichnete fehlen oft oder sind falsch. Nicht in den Wortlisten.',
  'mangaMore.side.title': 'Soundeffekt oder Randnotiz: weniger sicher gelesen',

  'mangaMore.import.language': 'Sprache der Seiten',
  'mangaMore.import.languageAuto': 'Wie in den Dateien angegeben (sonst {language})',
  'mangaMore.import.read': 'Seiten beim Importieren lesen',
  'mangaMore.import.readHint': 'Liest den Text jeder Seite im Hintergrund. Du kannst es in der Bibliothek anhalten.',

  'mangaMore.job.reading': 'Seiten werden gelesen: {done} von {total}',
  'mangaMore.job.paused': 'Lesen angehalten: {done} von {total} Seiten',
  'mangaMore.job.resume': 'Weiter',
  'mangaMore.job.pauseName': 'Lesen von {title} anhalten',
  'mangaMore.job.resumeName': 'Lesen von {title} fortsetzen',

  'mangaMore.edit.language': 'Sprache',
  'mangaMore.edit.readAgain': { one: 'Die Seite in der neuen Sprache neu lesen', other: 'Die {count} Seiten in der neuen Sprache neu lesen' },
  'mangaMore.edit.readAgainHint': 'Aus Bildern gelesene Seiten werden neu gelesen. Mokuro-Text und von dir korrigierte Seiten bleiben, wie sie sind.',

  'mangaMore.scan.opening': 'Dieses PDF ist ein Scan. Es wird im Manga-Leser geöffnet, der Seiten aus ihren Bildern liest …',
  'mangaMore.scan.failed': 'Der Scan konnte nicht geöffnet werden: {error}',
};
