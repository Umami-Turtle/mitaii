/**
 * Background messages for the learner's data:
 *
 * - `notes:get` {lang, key}, `notes:getMany` {lang, keys}, `notes:set` {note}, `notes:delete` {lang, key},
 *   `notes:search` {query}, `notes:tags` {lang?}: notes and tags on words (KNOW-23; client in notes.ts);
 * - `backup:list`, `backup:now`, `backup:restore` {id}, `backup:delete` {id}, `backup:settings`,
 *   `backup:saveSettings` {settings}: local backups (DATA-06).
 *
 * Imports and exports run in the settings page itself (they read and write files), on the same
 * database.
 */
import type { ModuleHandler, ModuleMessage } from '../modules/types.ts';
import { loadBackupSettings, saveBackupSettings } from './backup-schedule.ts';
import { deleteBackup, listBackups, prune, restoreBackup, takeBackup, type BackupSettings } from './backups.ts';
import { deleteNote, getNote, getNotes, searchNotes, setNote, tagCounts, type NoteInput, type NoteQuery } from './notes-db.ts';

const text = (m: ModuleMessage, field: string): string => {
  const value = m[field];
  if (typeof value !== 'string' || !value) throw new Error(`${m.type} needs "${field}"`);
  return value;
};

const id = (m: ModuleMessage): number => {
  if (typeof m.id !== 'number') throw new Error(`${m.type} needs a backup "id"`);
  return m.id;
};

async function handle(m: ModuleMessage): Promise<unknown> {
  switch (m.type) {
    case 'notes:get':
      return getNote(text(m, 'lang'), text(m, 'key'));
    case 'notes:getMany':
      return getNotes(text(m, 'lang'), Array.isArray(m.keys) ? (m.keys as unknown[]).filter((k): k is string => typeof k === 'string') : []);
    case 'notes:set':
      return setNote(m.note as NoteInput);
    case 'notes:delete':
      await deleteNote(text(m, 'lang'), text(m, 'key'));
      return null;
    case 'notes:search':
      return searchNotes((m.query as NoteQuery | undefined) ?? {});
    case 'notes:tags':
      return tagCounts(typeof m.lang === 'string' ? m.lang : undefined);
    case 'backup:list':
      return listBackups();
    case 'backup:now':
      return takeBackup('manual');
    case 'backup:restore':
      return restoreBackup(id(m));
    case 'backup:delete':
      await deleteBackup(id(m));
      return null;
    case 'backup:settings':
      return loadBackupSettings();
    case 'backup:saveSettings': {
      const settings = await saveBackupSettings(m.settings as Partial<BackupSettings>);
      await prune(settings);
      return settings;
    }
    default:
      throw new Error(`unknown message ${m.type}`);
  }
}

export const portabilityHandler: ModuleHandler = (message) =>
  message.type.startsWith('notes:') || message.type.startsWith('backup:') ? handle(message) : undefined;
