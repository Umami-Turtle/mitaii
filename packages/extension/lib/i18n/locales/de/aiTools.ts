import type { aiTools as en } from '../../en/aiTools.ts';
import type { Translation } from '../../types.ts';

export const aiTools: Translation<typeof en> = {
  'aiTools.capReached': 'Das KI-Ausgabenlimit für diesen Monat ist erreicht. Die KI-Hilfe pausiert bis zum nächsten Monat oder bis du das Limit in den Einstellungen erhöhst.',
  'aiTools.capNear': '{share} des KI-Ausgabenlimits für diesen Monat sind verbraucht.',
  'aiTools.noQuestion': 'Schreib zuerst eine Frage.',

  'aiTools.chat.toggle': 'Eine Frage stellen',
  'aiTools.chat.toggleWith': { one: 'Eine Frage stellen ({count} gestellt)', other: 'Eine Frage stellen ({count} gestellt)' },
  'aiTools.chat.question': 'Deine Frage zu dieser Zeile',
  'aiTools.chat.placeholder': 'Warum sagt man das so?',
  'aiTools.chat.send': 'Fragen',
  'aiTools.chat.you': 'Du:',
  'aiTools.chat.thinking': 'Wird gefragt …',

  'aiTools.machine.browser': 'Maschinelle Übersetzung',
  'aiTools.machine.ai': 'KI-Übersetzung',
  'aiTools.machine.browserHint': 'Von deinem Browser auf diesem Computer übersetzt. Kein offizieller Untertitel.',
  'aiTools.machine.aiHint': 'Von deinem KI-Dienst übersetzt. Kein offizieller Untertitel.',
  'aiTools.machine.offer': 'Zeilen auf diesem Computer übersetzen (einmaliger Download)',
  'aiTools.machine.downloading': 'Übersetzer wird geladen … {share}',

  'aiTools.literal.marker': 'Die Übersetzung weicht vom Gesagten ab',
  'aiTools.literal.label': 'Wörtlich',
  'aiTools.literal.said': 'Wörtlich:',
  'aiTools.literal.hint': 'Von der KI-Hilfe mit der angezeigten Übersetzung verglichen.',

  'aiTools.batch.open': 'Ganzes Video vorbereiten …',
  'aiTools.batch.title': 'Ganzes Video vorbereiten',
  'aiTools.batch.intro': 'Die KI-Hilfe geht jetzt alle Zeilen durch, damit Bedeutungen und Übersetzungen beim Schauen sofort da sind.',
  'aiTools.batch.reading': 'Zeilen werden gelesen …',
  'aiTools.batch.estimating': 'Kosten werden berechnet …',
  'aiTools.batch.lines': { one: '{count} Zeile vorzubereiten', other: '{count} Zeilen vorzubereiten' },
  'aiTools.batch.cached': { one: '{count} Zeile ist schon fertig.', other: '{count} Zeilen sind schon fertig.' },
  'aiTools.batch.size': { one: 'Etwa {count} Anfrage und {tokens} Tokens mit {model}.', other: 'Etwa {count} Anfragen und {tokens} Tokens mit {model}.' },
  'aiTools.batch.cost': 'Etwa {cost}.',
  'aiTools.batch.free': 'Mit diesem Modell kostenlos.',
  'aiTools.batch.costUnknown': 'Der Preis von {model} ist unbekannt, daher lassen sich die Kosten nicht berechnen. Du kannst den Preis in den Einstellungen eintragen.',
  'aiTools.batch.month': 'Diesen Monat ausgegeben: {spent} von {cap}.',
  'aiTools.batch.monthNoCap': 'Diesen Monat ausgegeben: {spent}.',
  'aiTools.batch.overCap': 'Das ginge über das Limit dieses Monats: Die Vorbereitung hält beim Limit an.',
  'aiTools.batch.nothing': 'Hier ist schon alles vorbereitet.',
  'aiTools.batch.start': 'Starten',
  'aiTools.batch.notNow': 'Nicht jetzt',
  'aiTools.batch.stop': 'Anhalten',
  'aiTools.batch.close': 'Schließen',
  'aiTools.batch.progress': 'Wird vorbereitet: {done} von {total} Zeilen',
  'aiTools.batch.progressLabel': 'Video wird vorbereitet',
  'aiTools.batch.done': { one: 'Fertig: {count} Zeile vorbereitet.', other: 'Fertig: {count} Zeilen vorbereitet.' },
  'aiTools.batch.stopped': 'Angehalten. Was schon vorbereitet ist, bleibt.',
  'aiTools.batch.failed': 'Vorbereitung angehalten: {reason}',

};
