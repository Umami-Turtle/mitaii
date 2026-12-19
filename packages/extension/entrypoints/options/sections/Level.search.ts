/** UX-10: the settings of Settings → What you know, for the settings search (see search/registry.ts). */
import { defineSettings } from '../search/registry.ts';

export const LEVEL_SETTINGS = defineSettings('level', [
  { id: 'level.language', label: 'setup.known.language', hint: 'setup.known.languageHint', synonyms: 'setup.syn.knownLanguage' },
  { id: 'level.check', label: 'setup.known.checkTitle', hint: 'setup.known.checkHint', synonyms: 'setup.syn.check' },
  { id: 'level.preset', label: 'setup.level.label', hint: 'setup.level.hint', synonyms: 'setup.syn.level' },
  { id: 'level.paste', label: 'setup.paste.label', hint: 'setup.paste.hint', synonyms: 'setup.syn.paste' },
]);
