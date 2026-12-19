/** UX-10: the settings of Settings → AI help, for the settings search (see search/registry.ts). */
import { defineSettings } from '../search/registry.ts';

export const AI_SETTINGS = defineSettings('ai', [
  { id: 'ai.enable', label: 'settings.ai.enable', hint: 'setup.hint.aiEnable', synonyms: 'setup.syn.ai' },
  { id: 'ai.provider', label: 'settings.ai.provider', hint: 'setup.hint.aiProvider', synonyms: 'setup.syn.aiProvider', parent: 'ai.enable' },
  { id: 'ai.address', label: 'settings.ai.address', hint: 'setup.hint.aiAddress', synonyms: 'setup.syn.aiAddress', parent: 'ai.provider' },
  { id: 'ai.key', label: 'settings.ai.key', hint: 'settings.ai.keyHint', synonyms: 'setup.syn.aiKey', parent: 'ai.enable' },
  { id: 'ai.wordModel', label: 'settings.ai.wordModel', hint: 'settings.ai.wordModelHint', synonyms: 'setup.syn.aiModel', parent: 'ai.enable' },
  { id: 'ai.explainModel', label: 'settings.ai.explainModel', hint: 'settings.ai.explainModelHint', synonyms: 'setup.syn.aiModel', parent: 'ai.enable' },
  { id: 'ai.precompute', label: 'settings.ai.precompute', hint: 'settings.ai.precomputeHint', synonyms: 'setup.syn.aiPrecompute', parent: 'ai.enable' },
  { id: 'ai.dailyLimit', label: 'settings.ai.dailyLimit', hint: 'settings.ai.dailyLimitHint', synonyms: 'setup.syn.aiLimit', parent: 'ai.enable' },
]);
