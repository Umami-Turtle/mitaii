import type { errors as en } from '../../en/errors.ts';
import type { Translation } from '../../types.ts';

export const errors: Translation<typeof en> = {
  'errors.failure': 'mitaii: {what}. {detail}',
  'errors.restarted': 'mitaii wurde aktualisiert oder neu gestartet. Lade diese Seite neu, um weiterzumachen.',
  'errors.offline': 'Die Verbindung ist fehlgeschlagen. Prüfe, ob du online bist, und versuch es noch einmal.',
  'errors.quota': 'Der Browser hat keinen Platz mehr für die Daten von mitaii. Gib Speicherplatz frei oder entferne alte Sicherungen in den Einstellungen von mitaii.',
  'errors.engine': 'Die Wortanalyse ist unerwartet stehen geblieben. Sie startet von selbst neu; wenn das öfter passiert, lade die Seite neu.',
  'errors.timeout': 'Das hat zu lange gedauert. Versuch es gleich noch einmal.',
  'errors.permission': 'mitaii darf das hier nicht. Prüfe die Berechtigung der Seite über den mitaii-Knopf in der Symbolleiste.',

  'errors.pack.noHost': 'mitaii braucht die Erlaubnis, Wörterbücher von github.com herunterzuladen.',
  'errors.pack.notPublished': 'Für {language} gibt es noch kein Wörterbuch zum Herunterladen.',
  'errors.pack.badChecksum': 'Die heruntergeladene Datei {path} war beschädigt. Bitte versuch es noch einmal.',
  'errors.pack.http': 'Der Download ist fehlgeschlagen (Fehler {status}). Bitte versuch es später noch einmal.',
  'errors.pack.offline': 'Der Download ist fehlgeschlagen. Prüfe deine Verbindung und versuch es noch einmal.',
  'errors.pack.newer': 'Die Wörterbücher auf dem Server brauchen eine neuere Version von mitaii.',

  'errors.source.refused': '{source} hat die Anfrage abgelehnt: Prüfe den Schlüssel ({detail})',
  'errors.source.tooMany': '{source}: gerade zu viele Anfragen; versuch es später noch einmal',
  'errors.source.http': '{source}: HTTP {status}',
  'errors.source.httpDetail': '{source}: HTTP {status} ({detail})',
  'errors.source.failed': '{source}: Die Suche ist fehlgeschlagen',
  'errors.source.failedDetail': '{source}: {detail}',
  'errors.source.slow': '{source} hat nicht rechtzeitig geantwortet',
  'errors.source.unknown': 'mitaii kennt die Untertitelquelle „{source}“ nicht.',

  'errors.list.notJson': 'Diese Datei ist kein gültiges JSON und lässt sich daher nicht als {format}-Datei lesen.',
};
