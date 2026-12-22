/** UX-10: what Settings → About and licences holds, for the settings search (see search/registry.ts). */
import { defineSettings } from '../search/registry.ts';

export const ABOUT_SETTINGS = defineSettings('about', [
  { id: 'about.packs', label: 'settings.about.packsTitle', hint: 'settings.about.packsNote', synonyms: 'setup.syn.packs' },
  { id: 'about.sources', label: 'settings.about.sourcesTitle', hint: 'settings.about.sourcesNote', synonyms: 'setup.syn.sources' },
  { id: 'about.software', label: 'settings.about.softwareTitle', hint: 'settings.about.software', synonyms: 'setup.syn.software' },
  { id: 'about.problems', label: 'problems.keep', hint: 'problems.keepHint', synonyms: 'problems.syn' }, // W74 (ENG-09)
]);
