/** UX-10: the settings of Settings → Your data, for the settings search (see search/registry.ts). */
import { defineSettings } from '../search/registry.ts';

export const DATA_SETTINGS = defineSettings('data', [
  { id: 'data.import', label: 'data.importTitle', hint: 'setup.hint.dataImport', synonyms: 'setup.syn.dataImport' },
  { id: 'data.anki', label: 'data.anki.title', hint: 'setup.hint.ankiImport', synonyms: 'setup.syn.anki' },
  { id: 'data.list', label: 'data.list.title', hint: 'data.list.hint', synonyms: 'setup.syn.wordList' },
  { id: 'data.listPaste', label: 'data.list.paste', hint: 'setup.hint.listPaste', synonyms: 'setup.syn.wordList' },
  { id: 'data.language', label: 'common.language', hint: 'setup.hint.dataLanguage', synonyms: 'setup.syn.dataLanguage' },
  { id: 'data.export', label: 'data.export.title', hint: 'setup.hint.export', synonyms: 'setup.syn.export' },
  { id: 'data.backup', label: 'data.backup.title', hint: 'data.backup.hint', synonyms: 'setup.syn.backup' },
  { id: 'data.backupAuto', label: 'data.backup.auto', hint: 'setup.hint.backupAuto', synonyms: 'setup.syn.backup' },
  { id: 'data.sync', label: 'sync.title', hint: 'sync.hint', synonyms: 'sync.syn' }, // W74
  { id: 'data.notes', label: 'data.notes.title', hint: 'data.notes.hint', synonyms: 'setup.syn.notes' },
  { id: 'data.notesSearch', label: 'data.notes.search', hint: 'setup.hint.notesSearch', synonyms: 'setup.syn.notes' },
  { id: 'data.media', label: 'data.media.title', hint: 'setup.hint.media', synonyms: 'setup.syn.media' },
  { id: 'data.profiles', label: 'profiles.title', hint: 'profiles.hint', synonyms: 'profiles.syn' }, // W74
]);
