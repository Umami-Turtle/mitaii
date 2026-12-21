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
  // W58
  { id: 'ai.depth', label: 'aiToolsPages.depth', hint: 'aiToolsPages.depth.autoHint', synonyms: 'aiToolsPages.syn.depth', parent: 'ai.enable' },
  { id: 'ai.inTarget', label: 'aiToolsPages.inTarget', hint: 'aiToolsPages.inTargetHint', synonyms: 'aiToolsPages.syn.inTarget', parent: 'ai.depth' },
  { id: 'ai.machine', label: 'aiToolsPages.machine', hint: 'aiToolsPages.machineHint', synonyms: 'aiToolsPages.syn.machine', parent: 'ai.enable' },
  { id: 'ai.machineAi', label: 'aiToolsPages.machineAi', hint: 'aiToolsPages.machineHint', synonyms: 'aiToolsPages.syn.machine', parent: 'ai.machine' },
  { id: 'ai.literal', label: 'aiToolsPages.literal', hint: 'aiToolsPages.literalHint', synonyms: 'aiToolsPages.syn.literal', parent: 'ai.enable' },
  { id: 'ai.monthlyCap', label: 'aiToolsPages.cap', hint: 'aiToolsPages.capHint', synonyms: 'aiToolsPages.syn.cap', parent: 'ai.enable' },
  { id: 'ai.spend', label: 'aiToolsPages.spend', hint: 'aiToolsPages.capHint', synonyms: 'aiToolsPages.syn.cap', parent: 'ai.monthlyCap' },
  { id: 'ai.accuracy', label: 'aiToolsPages.accuracy', hint: 'aiToolsPages.accuracyHint', synonyms: 'aiToolsPages.syn.accuracy', parent: 'ai.enable' },
]);
