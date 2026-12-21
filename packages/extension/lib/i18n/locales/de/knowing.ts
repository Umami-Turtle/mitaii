import type { knowing as en } from '../../en/knowing.ts';
import type { Translation } from '../../types.ts';

export const knowing: Translation<typeof en> = {
  'overlay.shortcut.gotIt': 'Gewusst: die heute fällige Karte eines Worts bestehen',
  'knowing.gotIt.none': 'Kein Wort in dieser Zeile hat heute eine fällige Karte.',
  'knowing.gotIt.off': '„Gewusst“ ist aus. Schalte es unter Einstellungen → Wörter kennen ein.',
  'knowing.gotIt.done': 'Karte von „{word}“ bestanden.',
  'knowing.gotIt.failed': 'Das konnte nicht gespeichert werden.',
  'knowing.due': 'Karte heute fällig',
  'knowing.channels': '{reading}; {ear}.',
  'knowing.read.well': 'Du liest es gut',
  'knowing.read.some': 'Du liest es recht gut',
  'knowing.read.notYet': 'Beim Lesen noch nicht',
  'knowing.ear.well': 'nach Gehör gut',
  'knowing.ear.some': 'nach Gehör recht gut',
  'knowing.ear.notYet': 'nach Gehör noch nicht',
  'knowing.ear.guess': 'Das Hören ist geschätzt, bis du es öfter hörst.',
  'knowing.family': 'Du kennst {words}.',
};
