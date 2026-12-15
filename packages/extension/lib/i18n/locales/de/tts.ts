import type { tts as en } from '../../en/tts.ts';
import type { Translation } from '../../types.ts';

export const tts: Translation<typeof en> = {
  'tts.label.builtIn': 'Computerstimme (eingebaut, {name}), keine Aufnahme',
  'tts.label.builtInCredit': 'Computerstimme (eingebaut, {name}), keine Aufnahme · {credit}',
  'tts.label.preparing': 'Die eingebaute Stimme wird vorbereitet …',
  'tts.label.none': 'Keine Computerstimme für diese Sprache auf diesem Gerät. Du kannst eine unter Einstellungen → Wörterbücher → Computerstimmen herunterladen.',
  'tts.label.failed': 'Die eingebaute Stimme konnte nicht sprechen: {reason}',

  'tts.settings.title': 'Computerstimmen',
  'tts.settings.note':
    'Hat dein Gerät keine Stimme für eine Sprache, kann mitaii Wörter und Sätze mit einer eigenen Stimme sprechen. Jede Stimme wird einmal von der Seite heruntergeladen, die sie veröffentlicht, und funktioniert danach offline.',
  'tts.settings.prefer': 'Eingebaute Stimme bevorzugen',
  'tts.settings.preferNote': 'Die heruntergeladene Stimme auch dann nehmen, wenn dein Gerät eine für die Sprache hat.',
  'tts.settings.language': '{language}: {name}',
  'tts.settings.details': '{size} · {source}',
  'tts.settings.licence': 'Lizenz: {licence}',
  'tts.settings.download': 'Herunterladen ({size})',
  'tts.settings.downloadLabel': 'Die Stimme für {language} herunterladen ({size})',
  'tts.settings.downloading': 'Wird heruntergeladen … {percent}',
  'tts.settings.installed': 'Heruntergeladen',
  'tts.settings.remove': 'Entfernen',
  'tts.settings.removeLabel': 'Die Stimme für {language} entfernen',
  'tts.settings.test': 'Testen',
  'tts.settings.testLabel': 'Die Stimme für {language} testen',
  'tts.settings.testing': 'Spricht …',
  'tts.settings.sample.de': 'Guten Tag! Wie geht es dir?',
  'tts.settings.sample.ja': 'こんにちは。今日はいい天気ですね。',
  'tts.settings.sample.zh': '你好！我们一起去看电影吧。',
  'tts.settings.plays': 'Es spricht: {what}',
  'tts.settings.playsSystem': 'die Stimme deines Geräts ({name})',
  'tts.settings.playsBuiltIn': 'die eingebaute Stimme ({name})',
  'tts.settings.playsNothing': 'noch nichts: Dieses Gerät hat keine Stimme für die Sprache',
  'tts.settings.denied': 'Ohne Zugriff auf Hugging Face kann die Stimme nicht heruntergeladen werden.',
  'tts.settings.removed': 'Entfernt.',

  'tts.error.http': 'Der Download ist fehlgeschlagen (HTTP {status}).',
  'tts.error.offline': 'Die Stimme konnte nicht heruntergeladen werden. Prüf deine Verbindung und versuch es noch einmal.',
  'tts.error.checksum': 'Die heruntergeladene Datei war beschädigt ({file}). Bitte versuch es noch einmal.',
  'tts.error.noAccess': 'mitaii braucht Zugriff auf Hugging Face, um die Stimme herunterzuladen.',
  'tts.error.unknownLanguage': 'Für diese Sprache gibt es noch keine eingebaute Stimme.',
  'tts.error.notDownloaded': 'Diese Stimme ist noch nicht heruntergeladen.',
  'tts.error.storage': 'Die Stimme wurde heruntergeladen, konnte aber nicht gespeichert werden: Vielleicht ist dein Speicher voll. Mach etwas Platz frei und versuch es noch einmal.',

  'tts.primer.builtIn': 'Gesprochen von mitaiis eingebauter Computerstimme: synthetisch, keine Aufnahme.',
  'tts.primer.download': 'Dieses Gerät hat keine Stimme für die Sprache. Lade unter Einstellungen → Wörterbücher mitaiis eingebaute Stimme herunter, um die Beispiele zu hören.',
};
