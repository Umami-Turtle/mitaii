/** W73: der monatliche Hörtest (siehe lib/i18n/en/listeningCheck.ts). */
import type { listeningCheck as en } from '../../en/listeningCheck.ts';
import type { Translation } from '../../types.ts';

export const listeningCheck: Translation<typeof en> = {
  'bench.title': 'Monatlicher Hörtest',
  'bench.intro': 'Du hörst {count} Zeilen aus dem, was du gesehen hast, ohne Text, und kreuzt an, was darin vorkam. Jeden Monat kommen dieselben Zeilen, damit du siehst, wie viel mehr du verstehst.',
  'bench.start': 'Test starten',
  'bench.starting': 'Zeilen werden ausgewählt…',
  'bench.position': 'Zeile {n} von {count}',
  'bench.question': 'Was davon kam in der Zeile vor? Kreuze nichts an, wenn du nichts verstanden hast.',
  'bench.again': 'Noch einmal abspielen',
  'bench.next': 'Nächste Zeile',
  'bench.finish': 'Fertig',
  'bench.stop': 'Abbrechen',
  'bench.stopped': 'Abgebrochen. Es wurde nichts gespeichert; du kannst neu anfangen.',
  'bench.noLines': 'Für einen Test gibt es noch nicht genug Zeilen. Schau erst noch etwas mehr.',
  'bench.noSound': 'Diese Zeile ließ sich nicht abspielen.',
  'bench.changed': 'Die Zeilen wurden inzwischen geändert, deshalb zählt dieser Test nicht.',
  'bench.failed': 'Das hat nicht geklappt: {error}',
  'bench.result': 'Du hast {percent} von dem verstanden, was gefragt war.',
  'bench.known': 'Du kennst {percent} der Wörter in diesen Zeilen.',
  'bench.due': 'Nächster Test ab {date}.',
  'bench.curve.score': 'Beim Hören verstanden',
  'bench.curve.known': 'Bekannte Wörter dieser Zeilen',
  'bench.curve.point': '{date}: {percent}',
  'bench.easy': 'Du verstehst diese Zeilen fast ganz. Andere Zeilen würden dir mehr sagen.',
  'bench.how': 'So funktioniert es',
  'bench.explain': 'Zwei der vier Bedeutungen kommen in der Zeile vor. Falsche Kreuze werden von richtigen abgezogen, Raten bringt also nichts. Ein einzelner Test kann um etwa 15 Punkte danebenliegen: Schau auf mehrere Monate. Der Test ändert nicht, welche Wörter als bekannt gelten.',
  'bench.voices': 'Zeilen ohne gespeicherten Ton liest eine Computerstimme vor.',
  'bench.fresh': 'Andere Zeilen nehmen',
  'bench.freshHint': 'Damit beginnt eine neue Kurve.',
  'bench.earlier': { one: '{count} Test mit früheren Zeilen', other: '{count} Tests mit früheren Zeilen' },
};
