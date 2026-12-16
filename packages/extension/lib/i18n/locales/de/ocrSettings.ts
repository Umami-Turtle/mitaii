import type { ocrSettings as en } from '../../en/ocrSettings.ts';
import type { Translation } from '../../types.ts';

export const ocrSettings: Translation<typeof en> = {
  'ocrSettings.intro': 'Viele Videos, vor allem chinesische, haben ihre Untertitel ins Bild gezeichnet. mitaii kann sie lesen, damit du Wörter nachschlagen, Karten speichern und das Transkript sehen kannst wie bei allen anderen Untertiteln.',
  'ocrSettings.switch': 'Untertitel aus dem Bild lesen',
  'ocrSettings.switchHint': 'Lädt einmal einen Texterkenner herunter ({size}). Er liest Chinesisch, Japanisch, Deutsch und andere Sprachen in lateinischer Schrift.',
  'ocrSettings.downloading': 'Der Texterkenner wird geladen: {percent}',
  'ocrSettings.downloaded': 'Der Texterkenner ist heruntergeladen ({size}). Er bleibt, bis du ihn entfernst.',
  'ocrSettings.remove': 'Texterkenner entfernen',
  'ocrSettings.removed': 'Der Texterkenner wurde entfernt.',
  'ocrSettings.auto': 'Von selbst starten, wenn ein Video keine Untertitel hat',
  'ocrSettings.autoHint': 'Sonst wähle „Aus dem Bild gelesen“ in der Untertitelliste, wenn du es möchtest.',
  'ocrSettings.band': 'Wo die Untertitel stehen',
  'ocrSettings.band.auto': 'Von selbst finden',
  'ocrSettings.band.bottom': 'Unten im Bild',
  'ocrSettings.band.top': 'Oben im Bild',
  'ocrSettings.delay': 'Vorausgelesene Zeilen erscheinen genau dann, wenn sie im Video zu sehen sind; live gelesen erscheint eine Zeile etwa eine Viertelsekunde danach. Das Lesen braucht etwas Rechenleistung, während das Video läuft. Was gelesen wurde, bleibt gespeichert: Zurückspulen oder nochmal Schauen liest nichts neu.',
  'ocrSettings.language': 'Deine Sprache, {language}, kann gelesen werden.',
  'ocrSettings.languageMissing': '{language} aus dem Bild zu lesen gibt es noch nicht.',
  'ocrSettings.forget': 'Gelesenes vergessen',
  'ocrSettings.forgotten': 'Alles, was bisher aus Bildern gelesen wurde, ist vergessen.',
  'ocrSettings.licence': 'Der Texterkenner ist PaddleOCR von PaddlePaddle (Lizenz Apache-2.0), heruntergeladen von Hugging Face.',
};
