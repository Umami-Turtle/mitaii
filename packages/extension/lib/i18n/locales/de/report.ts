import type { report as en } from '../../en/report.ts';
import type { Translation } from '../../types.ts';

/** W75 (DICT-25): einen Fehler im Wörterbuch melden. */
export const report: Translation<typeof en> = {
  'report.title': 'Fehler melden',
  'report.noEntry': 'Hier gibt es keinen Wörterbucheintrag. Öffne das Fenster des Wortes und wähle dort „Fehler melden“.',
  'report.what': 'Was stimmt nicht?',
  'report.kind.meaning': 'Eine Bedeutung ist falsch',
  'report.kind.missing': 'Eine Bedeutung fehlt',
  'report.kind.reading': 'Die Lesung ist falsch',
  'report.kind.remove': 'Dieses Wort gibt es nicht',
  'report.kind.other': 'Etwas anderes',
  'report.which': 'Welche Bedeutung?',
  'report.should': 'Was sollte dort stehen?',
  'report.why': 'Woher weißt du das? (freiwillig)',
  'report.whyHint': 'Ein Wörterbuch, eine Grammatik oder „Muttersprache“ genügt.',
  'report.send': 'An mitaii senden',
  'report.sendHint': 'Öffnet GitHub in einem neuen Tab mit dem Text oben. Gesendet wird erst, wenn du dort auf den Knopf drückst; dafür brauchst du ein GitHub-Konto. Meldungen dort sind öffentlich.',
  'report.preview': 'Das steht in der Meldung',
  'report.copy': 'Meldung kopieren',
  'report.copied': 'Kopiert',
  'report.source': 'An der Quelle verbessern',
  'report.sourceHint': 'Dieser Eintrag stammt aus diesen freien Wörterbüchern. Eine Verbesserung dort hilft allen und kommt mit einer späteren Aktualisierung des Wörterbuchs auch zu mitaii.',
  'report.incomplete': 'Schreib zuerst, was dort stehen sollte.',
};
