import type { onboarding as en } from '../../en/onboarding.ts';
import type { Translation } from '../../types.ts';

export const onboarding: Translation<typeof en> = {
  'onboarding.documentTitle': 'Willkommen · mitaii',
  'onboarding.pageTitle': 'Willkommen bei mitaii',
  'onboarding.skipAll': 'Einrichtung überspringen',
  'onboarding.skipStep': 'Diesen Schritt überspringen',
  'onboarding.next': 'Weiter',
  'onboarding.finish': 'Fertig',
  'onboarding.steps': 'Schritte der Einrichtung',
  'onboarding.step.languages': 'Sprachen',
  'onboarding.step.check': 'Wortschatztest',
  'onboarding.step.result': 'Dein Ergebnis',

  'onboarding.welcome': 'Lern eine Sprache mit den Videos, die du sowieso schaust. Drei kurze Schritte, alle freiwillig.',
  'onboarding.targetLabel': 'Ich möchte lernen',

  'onboarding.checkTitle': 'Wie viele Wörter kennst du?',
  'onboarding.checkIntro':
    'Du siehst etwa 50 Wörter, eins nach dem anderen. Sag bei jedem, ob du es kennst: Das dauert ungefähr eine Minute. Einige sind erfunden, sag also nur Ja, wenn du dir sicher bist.',
  'onboarding.checkStart': 'Test starten',
  'onboarding.beginnerChoice': 'Ich fange ganz von vorn an',
  'onboarding.beginnerChoiceHint': 'Lern zuerst die Laute und die Schrift, mit einem kleinen Stapel der häufigsten Wörter.',
  'onboarding.know': 'Kenne ich',
  'onboarding.dontKnow': 'Kenne ich nicht',
  'onboarding.keysHint': 'Tasten: <kbd>→</kbd> oder <kbd>J</kbd> für Ja, <kbd>←</kbd> oder <kbd>N</kbd> für Nein.',
  'onboarding.progress': 'Wort {n} von {total}',
  'onboarding.preparing': 'Wörter werden vorbereitet …',
  'onboarding.noPack': 'Das Wörterbuch für diese Sprache ist noch nicht auf diesem Computer. Der Test braucht es.',
  'onboarding.downloadPack': 'Wörterbuch herunterladen',
  'onboarding.downloading': 'Wörterbuch wird heruntergeladen …',
  'onboarding.downloadingPercent': 'Wörterbuch wird heruntergeladen … {percent}',
  'onboarding.downloadFailed': 'Der Download ist fehlgeschlagen. Du kannst es noch einmal versuchen oder diesen Schritt überspringen.',
  'onboarding.stopEarly': 'Aufhören und Ergebnis zeigen',

  'onboarding.resultTitle': 'Dein Ergebnis',
  'onboarding.resultKnown': 'Du kennst etwa {known} der 10.000 häufigsten Wörter.',
  'onboarding.resultCoverage': 'Das sind ungefähr {percent} der Wörter in einem typischen Video.',
  'onboarding.resultUnreliable':
    'Du hast bei mehreren erfundenen Wörtern Ja gesagt, das Ergebnis ist also vielleicht zu hoch. Mach den Test jederzeit noch einmal über den Button in der Symbolleiste.',
  'onboarding.resultRough': 'Die Zahl ist nur ein grober Anhaltspunkt. Läuft ein Video, zeigt der Button in der Symbolleiste, wie viel du von genau diesem Video kennst.',
  'onboarding.seeding': 'Die Wörter, die du kennst, werden markiert …',
  'onboarding.seeded': {
    one: '{count} häufiges Wort gilt jetzt als bekannt und wird nicht mehr unterstrichen. Schlägst du es nach, zählt es wieder als neu.',
    other: '{count} häufige Wörter gelten jetzt als bekannt und werden nicht mehr unterstrichen. Schlägst du eins nach, zählt es wieder als neu.',
  },
  'onboarding.suggestionTitle': 'Ein guter Einstieg',
  'onboarding.suggestionBeginner': 'Du stehst noch am Anfang. Der Einstieg für Anfänger bringt dir die Laute und die ersten Wörter bei.',
  'onboarding.suggestionSearch': 'Videos auf deinem Niveau finden',
  'onboarding.suggestionSearchHint': 'Öffnet eine YouTube-Suche nach Videos für Lernende auf ungefähr deinem Niveau. Schalt die Untertitel ein, den Rest macht mitaii.',

  'onboarding.primerTitle': 'Hier geht’s los',
  'onboarding.deckTitle': 'Deine ersten Wörter',
  'onboarding.deckIntro': 'Die häufigsten Wörter als Karteikarten, ohne Bilder und Ton. Wiederhol jeden Tag ein paar, dann wird das Schauen schnell leichter.',
  'onboarding.deckSize': 'Wie viele Wörter',
  'onboarding.deckAdd': 'Diese Karten hinzufügen',
  'onboarding.deckAdding': 'Karten werden hinzugefügt …',
  'onboarding.deckAdded': { one: '{count} Karte zu deinen Wiederholungen hinzugefügt.', other: '{count} Karten zu deinen Wiederholungen hinzugefügt.' },
  'onboarding.deckSkipped': {
    one: '{count} Wort wurde ausgelassen, weil du es kennst oder es schon eine Karte hat.',
    other: '{count} Wörter wurden ausgelassen, weil du sie kennst oder sie schon eine Karte haben.',
  },
  'onboarding.deckOpen': 'Wiederholungen öffnen',
  'onboarding.doneTitle': 'Du bist startklar',
  'onboarding.doneText':
    'Öffne ein Video mit Untertiteln in der Sprache, die du lernst. Zeig mit der Maus auf ein Wort, um seine Bedeutung zu sehen; über den Button in der Symbolleiste findest du mehr.',
  'onboarding.error': 'Etwas ist schiefgelaufen: {message}',
};
