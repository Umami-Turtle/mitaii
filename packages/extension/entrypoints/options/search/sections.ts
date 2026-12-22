/**
 * The sections of the settings page as data: address, title and the settings each declares for the
 * search (UX-10). Apart from the components (`Options.tsx` has those), so the toolbar popup can
 * search the settings (UX-08) without loading the settings page.
 *
 * A new section: one entry here, and its component in `Options.tsx`.
 */
import type { Key } from '../../../lib/i18n/index.ts';
import { ABOUT_SETTINGS } from '../sections/About.search.ts';
import { AI_SETTINGS } from '../sections/Ai.search.ts';
import { DATA_SETTINGS } from '../sections/Data.search.ts';
import { DICTIONARIES_SETTINGS } from '../sections/Dictionaries.search.ts';
import { GENERAL_SETTINGS } from '../sections/General.search.ts';
import { KNOWING_SETTINGS } from '../sections/Knowing.search.ts'; // W54
import { LEVEL_SETTINGS } from '../sections/Level.search.ts';
import { MINING_SETTINGS } from '../sections/Mining.search.ts'; // W51
import { PICTURE_SETTINGS } from '../sections/Picture.search.ts';
import { REVIEW_SETTINGS } from '../sections/Review.search.ts';
import type { SectionSettings } from './registry.ts';

export type SectionId = 'general' | 'review' | 'mining' | 'dictionaries' | 'picture' | 'ai' | 'data' | 'level' | 'knowing' | 'about';

export const SECTION_LIST: readonly { id: SectionId; title: Key; settings: SectionSettings }[] = [
  { id: 'general', title: 'settings.section.general', settings: GENERAL_SETTINGS },
  { id: 'review', title: 'settings.section.review', settings: REVIEW_SETTINGS },
  { id: 'mining', title: 'mining.settings.section', settings: MINING_SETTINGS }, // W51 (MINE-08, MINE-09, SUB-78, MINE-21)
  { id: 'dictionaries', title: 'settings.section.dictionaries', settings: DICTIONARIES_SETTINGS },
  { id: 'picture', title: 'settings.section.picture', settings: PICTURE_SETTINGS }, // W31 (SUB-44)
  { id: 'ai', title: 'settings.section.ai', settings: AI_SETTINGS },
  { id: 'data', title: 'settings.section.data', settings: DATA_SETTINGS },
  { id: 'level', title: 'setup.section.level', settings: LEVEL_SETTINGS }, // W47 (ONB-08, ONB-11)
  { id: 'knowing', title: 'knowingPages.settings.section', settings: KNOWING_SETTINGS }, // W54 (KNOW-08, KNOW-26, SRS-15/16/17)
  { id: 'about', title: 'settings.section.about', settings: ABOUT_SETTINGS },
];

export const SETTINGS_INDEX: readonly SectionSettings[] = SECTION_LIST.map((s) => s.settings);
