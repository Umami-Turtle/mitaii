/** UX-10: the settings of Settings → Dictionaries, for the settings search (see search/registry.ts). */
import { defineSettings } from '../search/registry.ts';

export const DICTIONARIES_SETTINGS = defineSettings('dictionaries', [
  { id: 'dict.import', label: 'dictSettings.importTitle', hint: 'setup.hint.dictImport', synonyms: 'setup.syn.dictImport' },
  { id: 'dict.importLanguage', label: 'dictSettings.importLanguage', hint: 'setup.hint.dictImportLanguage', synonyms: 'setup.syn.dictImport' },
  { id: 'audio.online', label: 'audio.settings.online', hint: 'setup.hint.audioOnline', synonyms: 'setup.syn.audioOnline' },
  { id: 'audio.order', label: 'audio.settings.order', hint: 'audio.settings.orderNote', synonyms: 'setup.syn.audioOrder' },
  { id: 'audio.custom', label: 'audio.settings.custom', hint: 'setup.hint.audioCustom', synonyms: 'setup.syn.audioCustom' },
  { id: 'tts.voices', label: 'tts.settings.title', hint: 'setup.hint.voices', synonyms: 'setup.syn.voices' },
  { id: 'tts.prefer', label: 'tts.settings.prefer', hint: 'tts.settings.preferNote', synonyms: 'setup.syn.voices' },
  { id: 'dict.pageLookup', label: 'dictSettings.pageLookup', hint: 'setup.hint.pageLookup', synonyms: 'setup.syn.pageLookup' },
  { id: 'dict.modifier', label: 'dictSettings.modifier', hint: 'setup.hint.modifier', synonyms: 'setup.syn.modifier' },
  { id: 'dict.alwaysOn', label: 'dictSettings.alwaysOn', hint: 'dictSettings.alwaysOnNote', synonyms: 'setup.syn.pageLookup' },
  { id: 'dict.links', label: 'dictLinks.title', hint: 'dictLinks.hint' }, // W45 (DICT-20)
]);
