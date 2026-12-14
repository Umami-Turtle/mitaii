import type { glossLanguage as en } from '../../en/glossLanguage.ts';
import type { Translation } from '../../types.ts';

export const glossLanguage: Translation<typeof en> = {
  'gloss.label': 'Deine Sprache',
  'gloss.description': 'Bedeutungen werden in dieser Sprache gezeigt, wo das Wörterbuch sie hat, sonst auf Englisch.',
  'gloss.browserDefault': 'Wie der Browser ({language})',
  'gloss.monolingualLabel': 'Erklärungen in der Sprache, die du lernst',
  'gloss.monolingualDescription': 'Wo das Wörterbuch sie hat (heute für Deutsch), Erklärungen in der Sprache selbst statt Übersetzungen zeigen.',
};
