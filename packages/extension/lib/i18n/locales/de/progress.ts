import type { progress as en } from '../../en/progress.ts';
import type { Translation } from '../../types.ts';

export const progress: Translation<typeof en> = {
  'progress.title': 'Dein Fortschritt',
  'progress.learning': 'Du lernst {language}',
  'progress.loading': 'Wird geladen…',
  'progress.error': 'Dein Fortschritt konnte nicht geladen werden: {error}',

  'progress.sweep.title': 'Wörter, die bekannt wirken',
  'progress.sweep.intro': { one: 'Dieses Wort wirkt, als würdest du es kennen. Kennst du es?', other: 'Diese {count} Wörter wirken, als würdest du sie kennen. Geh sie durch, eine Taste pro Wort.' },
  'progress.sweep.none': 'Nichts zu prüfen. Wörter, die du oft triffst, ohne sie nachzuschlagen, erscheinen hier, damit du sie bestätigen kannst.',
  'progress.sweep.done': 'Alles geprüft. Die nächste Prüfung ist in einer Woche.',
  'progress.sweep.position': 'Wort {n} von {count}',
  'progress.sweep.fading': { one: 'Als bekannt angenommen, aber du hast es seit etwa einem Monat nicht mehr gesehen.', other: 'Als bekannt angenommen, aber du hast es seit etwa {count} Monaten nicht mehr gesehen.' },
  'progress.sweep.watched': 'Vom Zuschauen als bekannt angenommen: {times} in {sessions} gesehen.',
  'progress.sweep.know': 'Kenne ich',
  'progress.sweep.notYet': 'Noch nicht',
  'progress.sweep.skip': 'Überspringen',
  'progress.sweep.keys': 'Tasten: <kbd>K</kbd> kenne ich, <kbd>N</kbd> noch nicht, <kbd>S</kbd> überspringen.',
  'progress.sweep.saidKnown': '„{word}“ ist bekannt.',
  'progress.sweep.saidNotYet': '„{word}“ bleibt ein Wort zum Lernen.',
  'progress.sweep.more': { one: '{count} weiteres Wort wartet auf die nächste Prüfung.', other: '{count} weitere Wörter warten auf die nächste Prüfung.' },
  'progress.sweep.failed': 'Diese Antwort wurde nicht gespeichert: {error}',

  'progress.totals.title': 'Bisher',
  'progress.totals.known': { one: '{count} Wort bekannt', other: '{count} Wörter bekannt' },
  'progress.totals.confirmed': { one: 'davon {count} von dir bestätigt', other: 'davon {count} von dir bestätigt' },
  'progress.totals.seenOften': { one: '{count} beim Schauen als bekannt angenommen, wartet auf deine Prüfung', other: '{count} beim Schauen als bekannt angenommen, warten auf deine Prüfung' },
  'progress.totals.fading': { one: '{count} seit Monaten nicht gesehen, verblasst vielleicht', other: '{count} seit Monaten nicht gesehen, verblassen vielleicht' },
  'progress.totals.watched': 'Geschaut: {time}',

  'progress.chart.title': 'Die letzten 12 Wochen',
  'progress.chart.known': 'Bekannte Wörter',
  'progress.chart.watched': 'Geschaut',
  'progress.chart.note': 'Wörter, die du jetzt kennst, gezählt ab der Woche, in der sie bekannt wurden.',
  'progress.chart.week': 'Woche vom {date}: {known}, {time}',

  'progress.sessions.title': 'Letzte Sitzungen',
  'progress.sessions.none': 'Schau ein Video mit Untertiteln, dann erscheint hier eine Zusammenfassung.',
  'progress.sessions.untitled': 'Ein Video auf {host}',
  'progress.sessions.new': { one: '{count} neues Wort', other: '{count} neue Wörter' },
  'progress.sessions.mined': { one: '{count} Karte', other: '{count} Karten' },
  'progress.sessions.nowKnown': { one: '{count} wirkt jetzt bekannt', other: '{count} wirken jetzt bekannt' },
  'progress.sessions.newWords': 'Neue Wörter: {words}',
  'progress.sessions.nowKnownWords': 'Jetzt als bekannt angenommen: {words}',
  'progress.sessions.minedWords': 'Gespeicherte Karten: {words}',
  'progress.sessions.hard': 'Schwierige Zeilen',
  'progress.sessions.lookups': { one: '{count} Wort nachgeschlagen', other: '{count} Wörter nachgeschlagen' },
  'progress.sessions.replays': { one: 'einmal wiederholt', other: '{count}-mal wiederholt' },

  'progress.time.minutes': { one: '{count} Minute', other: '{count} Minuten' },
  'progress.time.underMinute': 'weniger als eine Minute',
  'progress.time.hours': '{hours} Std. {minutes} Min.',

  'progress.popup.open': 'Dein Fortschritt',
  'progress.popup.sweep': { one: '{count} Wort wirkt bekannt: prüf es', other: '{count} Wörter wirken bekannt: prüf sie' },
};
