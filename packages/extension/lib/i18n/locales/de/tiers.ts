import type { tiers as en } from '../../en/tiers.ts';
import type { Translation } from '../../types.ts';

export const tiers: Translation<typeof en> = {
  'tier.full': 'Volle Unterstützung',
  'tier.good': 'Gute Unterstützung',
  'tier.basic': 'Grundlegende Unterstützung',
  'tier.fullHint': '<strong>Volle Unterstützung</strong>: Wörter werden mit einem Werkzeug speziell für diese Sprache getrennt und mit einem sorgfältig gepflegten Wörterbuch erklärt.',
  'tier.goodHint': '<strong>Gute Unterstützung</strong>: Wörter werden mit einem allgemeinen Verfahren getrennt und mit einem Wörterbuch aus Wiktionary erklärt.',
  'tier.basicHint': '<strong>Grundlegende Unterstützung</strong>: Wörter werden an Leerzeichen oder anhand bekannter Wörter getrennt, aber es gibt noch kein Wörterbuch; die KI-Hilfe kann sie erklären, wenn du sie einschaltest.',
  'tier.untilFull': 'Volle Unterstützung, sobald das Wörterbuch heruntergeladen ist.',
  'tier.untilGood': 'Gute Unterstützung, sobald das Wörterbuch heruntergeladen ist.',
  // W62: what the languages with rules of their own can do, and what they cannot yet.
  'tier.good.es': '<strong>Gute Unterstützung</strong>: Das Wortfenster nennt die Form jedes Wortes (tuviera: Konjunktiv der Vergangenheit von tener), trennt angehängte Pronomen vom Verb (dámelo) und zeigt das Geschlecht der Nomen. Die Bedeutungen stammen aus Wiktionary. Passt eine Form zu mehreren Personen (tuviera: ich, er, sie), stehen alle da.',
  'tier.good.fr': '<strong>Gute Unterstützung</strong>: Das Wortfenster nennt die Form jedes Wortes (irait: Konditional von aller), hält l’ und qu’ vom nächsten Wort getrennt und zeigt das Geschlecht der Nomen. Die Bedeutungen stammen aus Wiktionary. Gleich aussehende Formen werden manchmal falsch benannt.',
  'tier.good.ru': '<strong>Gute Unterstützung</strong>: Wörter zeigen ihre Betonung und ё, den Fall, in dem sie stehen, und Verben ihren Partner mit dem anderen Aspekt. Die Bedeutungen stammen aus Wiktionary. Sehen mehrere Fälle gleich aus, stehen alle da; der Satz entscheidet noch nicht zwischen ihnen.',
  'tier.good.ko': '<strong>Gute Unterstützung</strong>: Endungen und Partikeln werden vom Wort getrennt und erklärt (먹었습니다: 먹다, Vergangenheit, förmlich), und dein Wissen gilt für das Wort, nicht für jede Endung. Die Bedeutungen stammen aus Wiktionary. Etwa jedes zwölfte Wort wird noch falsch oder gar nicht erklärt, meist kurze Wörter mit mehreren Bedeutungen.',
  'tier.good.ar': '<strong>Gute Unterstützung</strong>: Angehängte Wörter werden getrennt (وكتابه: und, Buch, sein), noch unbekannte Wörter zeigen ihre Vokale und Verben ihre Wurzel und ihren Stamm. Die Bedeutungen stammen aus Wiktionary. Es kennt geschriebenes Hocharabisch; Dialekte, wie sie in Filmen gesprochen werden, fehlen größtenteils.',
  'tier.good.th': '<strong>Gute Unterstützung</strong>: Wörter werden nach Häufigkeit getrennt, Zusammensetzungen zeigen ihre Teile, Silben ihre Töne, und Partikeln wie ครับ und นะ werden erklärt. Die Bedeutungen stammen aus Wiktionary. Namen und Umgangssprache werden oft falsch getrennt.',
};
