import type { ocr as en } from '../../en/ocr.ts';
import type { Translation } from '../../types.ts';

export const ocr: Translation<typeof en> = {
  'ocr.source': 'Aus dem Bild gelesen',
  'ocr.starting': 'Die Untertitel werden aus dem Bild gelesen. Jede Zeile erscheint einen Moment, nachdem sie im Video zu sehen ist.',
  'ocr.finding': 'Das Bild wird gelesen …',
  'ocr.nothing': 'Im Bild wurden keine Untertitel gefunden, darum liest mitaii es nicht mehr.',
  'ocr.unreadable': 'Das Bild dieses Videos kann nicht gelesen werden: Es kommt von einer anderen Seite, die das nicht erlaubt.',
  'ocr.protected': 'Diese Seite schützt ihr Video, darum kann mitaii keine Untertitel aus dem Bild lesen.',
  'ocr.failed': 'Das Lesen des Bildes wurde beendet: {error}',
  'ocr.notAvailable': 'Untertitel aus dem Bild zu lesen gibt es für {language} noch nicht.',
  'ocr.offerTitle': 'Dieses Video hat keine eigenen Untertitel.',
  'ocr.offerSetup': 'Wenn seine Untertitel Teil des Bildes sind, kann mitaii sie lesen. Schalte das in den Einstellungen ein (einmal {size} herunterladen).',
  'ocr.offerRead': 'Wenn seine Untertitel Teil des Bildes sind, kann mitaii sie lesen.',
  'ocr.offerOpenSettings': 'Einstellungen öffnen',
  'ocr.offerStart': 'Bild lesen',
  'ocr.error.http': 'Das Herunterladen ist fehlgeschlagen (HTTP {status}).',
  'ocr.error.offline': 'Der Texterkenner konnte nicht heruntergeladen werden. Prüfe deine Verbindung und versuche es noch einmal.',
  'ocr.error.checksum': 'Die heruntergeladene Datei war beschädigt ({file}). Bitte versuche es noch einmal.',
  'ocr.error.noAccess': 'mitaii braucht die Erlaubnis, Hugging Face zu erreichen, um den Texterkenner herunterzuladen.',
  'ocr.error.storage': 'Der Texterkenner wurde heruntergeladen, konnte aber nicht gespeichert werden: Vielleicht ist dein Speicher voll. Mach etwas Platz frei und versuche es noch einmal.',
  'ocr.error.notInstalled': 'Der Texterkenner ist nicht heruntergeladen. Schalte „Untertitel aus dem Bild lesen“ in den Einstellungen ein.',
  'ocr.error.language': 'Für diese Sprache gibt es noch keinen Texterkenner.',
  'ocr.error.noAnswer': 'Der Texterkenner hat nicht geantwortet.',
};
