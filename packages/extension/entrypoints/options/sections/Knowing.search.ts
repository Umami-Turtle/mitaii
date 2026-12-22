/** UX-10: the settings of Settings → Knowing words (W54), for the settings search (see search/registry.ts). */
import { defineSettings } from '../search/registry.ts';

export const KNOWING_SETTINGS = defineSettings('knowing', [
  { id: 'knowing.inference', label: 'knowingPages.settings.inference', hint: 'knowingPages.settings.inferenceHint', synonyms: 'knowingPages.syn.inference' },
  { id: 'knowing.dueDots', label: 'knowingPages.settings.dueDots', hint: 'knowingPages.settings.dueDotsHint', synonyms: 'knowingPages.syn.dueDots' },
  { id: 'knowing.wildReview', label: 'knowingPages.settings.wildReview', hint: 'knowingPages.settings.wildReviewHint', synonyms: 'knowingPages.syn.wildReview' },
  { id: 'knowing.nudge', label: 'knowingPages.settings.nudge', hint: 'knowingPages.settings.nudgeHint', synonyms: 'knowingPages.syn.nudge' },
  { id: 'knowing.grammarLens', label: 'lensPages.setting', hint: 'lensPages.settingHint', synonyms: 'lensPages.syn' }, // W73
  { id: 'knowing.history', label: 'knowingPages.settings.history', hint: 'knowingPages.settings.historyHint', synonyms: 'knowingPages.syn.history' },
]);
