/** UX-10: the settings of Settings → Cards and Anki (W51), for the settings search (see search/registry.ts). */
import { defineSettings } from '../search/registry.ts';

export const MINING_SETTINGS = defineSettings('mining', [
  { id: 'mining.around', label: 'mining.settings.around', hint: 'mining.settings.aroundHint', synonyms: 'mining.syn.around' },
  { id: 'mining.clip', label: 'mining.settings.clip', hint: 'mining.settings.clipHint', synonyms: 'mining.syn.clip' },
  { id: 'mining.clipSpace', label: 'mining.settings.clipSpace', hint: 'mining.settings.clipSpaceHint', synonyms: 'mining.syn.space', parent: 'mining.clip' },
  { id: 'mining.moments', label: 'mining.settings.moments', hint: 'mining.settings.momentsHint', synonyms: 'mining.syn.moments' },
  { id: 'mining.momentSpace', label: 'mining.settings.momentSpace', hint: 'mining.settings.momentSpaceHint', synonyms: 'mining.syn.space', parent: 'mining.moments' },
  { id: 'mining.readerVoice', label: 'mining.settings.readerVoice', hint: 'mining.settings.readerVoiceHint', synonyms: 'mining.syn.reader' },
  { id: 'mining.readerCover', label: 'mining.settings.readerCover', hint: 'mining.settings.readerCoverHint', synonyms: 'mining.syn.reader' },
  { id: 'mining.autoMine', label: 'mining.settings.autoMine', hint: 'mining.settings.autoMineHint', synonyms: 'mining.syn.autoMine' },
  { id: 'mining.ankiKey', label: 'mining.anki.key', hint: 'mining.anki.keyHint', synonyms: 'mining.syn.anki' },
  { id: 'mining.ankiLanguage', label: 'common.language', hint: 'mining.anki.languageHint' },
  { id: 'mining.ankiDeck', label: 'mining.anki.deck', hint: 'mining.anki.deckHint', synonyms: 'mining.syn.anki' },
  { id: 'mining.ankiModel', label: 'mining.anki.model', hint: 'mining.anki.modelHint', synonyms: 'mining.syn.anki' },
  { id: 'mining.ankiAuto', label: 'mining.anki.auto', hint: 'mining.anki.autoHint', synonyms: 'mining.syn.anki' },
  { id: 'mining.ankiTags', label: 'mining.anki.tags', hint: 'mining.anki.tagsHint' },
  { id: 'mining.ankiReadField', label: 'mining.anki.readField', hint: 'mining.anki.readHint', synonyms: 'mining.syn.ankiRead' },
  { id: 'mining.ankiPort', label: 'anki.port', hint: 'anki.portHint', synonyms: 'anki.portSyn' }, // W74 (MINE-29)
  { id: 'mining.ankiReadAuto', label: 'anki.readAuto', hint: 'anki.readAutoHint', synonyms: 'mining.syn.ankiRead' }, // W74 (ONB-13)
  { id: 'mining.ankiTwoWay', label: 'anki.twoWay', hint: 'anki.twoWayHint', synonyms: 'anki.twoWaySyn' }, // W74 (ONB-10)
]);
