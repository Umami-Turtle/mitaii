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
};
