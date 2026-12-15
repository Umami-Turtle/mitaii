import type { removals as en } from '../../en/removals.ts';
import type { Translation } from '../../types.ts';

export const removals: Translation<typeof en> = {
  'removals.pack': 'Das Sprachpaket {name} wurde entfernt.',
  'removals.packBundled': 'Das Sprachpaket {name} wurde entfernt; das mit mitaii mitgelieferte wird wieder verwendet.',
  'removals.dictionary': '„{title}“ wurde entfernt.',
  'removals.failed': 'Das ließ sich nicht entfernen: {error}',
};
