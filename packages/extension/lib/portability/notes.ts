/**
 * Notes and tags on words (KNOW-23), for pages and content scripts: the word popup shows and edits
 * a word's note with these. Each call is a `notes:*` message the background answers from the
 * learner's database (handler.ts).
 *
 *   const note = await getNote('de', token.itemKey);           // Note | null
 *   await saveNote({ lang: 'de', key, word: 'gehen', text, tags: ['verbs'] });  // empty text and tags delete it
 */
import { callModule } from '../modules/types.ts';
import type { Note, NoteInput, NoteQuery } from './notes-db.ts';

export type { Note, NoteInput, NoteQuery } from './notes-db.ts';

export const getNote = (lang: string, key: string) => callModule<Note | null>({ type: 'notes:get', lang, key });

/** Notes for many words at once (to mark the words that have one), by key. */
export const getNotes = (lang: string, keys: string[]) => callModule<Record<string, Note>>({ type: 'notes:getMany', lang, keys });

/** Saves a note; returns null when it was emptied and so removed. */
export const saveNote = (note: NoteInput) => callModule<Note | null>({ type: 'notes:set', note });

export const deleteNote = (lang: string, key: string) => callModule<null>({ type: 'notes:delete', lang, key });

export const searchNotes = (query: NoteQuery = {}) => callModule<Note[]>({ type: 'notes:search', query });

export const noteTags = (lang?: string) => callModule<{ tag: string; count: number }[]>({ type: 'notes:tags', lang });
