/**
 * The learner's own notes and tags on words (KNOW-23), in the main database's `notes` store,
 * keyed like knowledge records by [lang, item key]. The background serves them to pages and
 * content scripts through the `notes:*` messages (see handler.ts and notes.ts).
 */
import { done, main, result } from '../db.ts';

export interface Note {
  lang: string;
  /** The word's knowledge-model key (`Token.itemKey`). */
  key: string;
  /** The word as the learner saw it, for showing the note in a list. */
  word?: string;
  text: string;
  tags: string[];
  created: number;
  updated: number;
}

export interface NoteInput {
  lang: string;
  key: string;
  word?: string;
  text: string;
  tags?: string[];
}

export interface NoteQuery {
  lang?: string;
  /** Matched, ignoring case, against the word, its key, the text and the tags. */
  query?: string;
  tag?: string;
  limit?: number;
}

/** Tags are kept as typed, without a leading `#`, once each whatever the case. */
export function cleanTags(tags: string[] = []): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of tags.flatMap((t) => t.split(','))) {
    const tag = raw.trim().replace(/^#+/, '').replace(/\s+/g, ' ');
    if (!tag || seen.has(tag.toLowerCase())) continue;
    seen.add(tag.toLowerCase());
    out.push(tag);
  }
  return out;
}

export async function getNote(lang: string, key: string): Promise<Note | null> {
  const db = await main();
  return (await result(db.transaction('notes').objectStore('notes').get([lang, key]) as IDBRequest<Note | undefined>)) ?? null;
}

/** Notes for several words at once; words without one are absent. */
export async function getNotes(lang: string, keys: string[]): Promise<Record<string, Note>> {
  const db = await main();
  const tx = db.transaction('notes');
  const store = tx.objectStore('notes');
  const out: Record<string, Note> = {};
  for (const key of new Set(keys)) {
    const req = store.get([lang, key]) as IDBRequest<Note | undefined>;
    req.onsuccess = () => {
      if (req.result) out[key] = req.result;
    };
  }
  await done(tx);
  return out;
}

/** Save a note; one with no text and no tags is removed, and null returned. */
export async function setNote(input: NoteInput, at = Date.now()): Promise<Note | null> {
  if (!input.lang || !input.key) throw new Error('a note needs a language and a word');
  const db = await main();
  const tx = db.transaction('notes', 'readwrite');
  const store = tx.objectStore('notes');
  const existing = await result(store.get([input.lang, input.key]) as IDBRequest<Note | undefined>);
  const text = input.text.trim();
  const tags = cleanTags(input.tags ?? existing?.tags);
  let note: Note | null = null;
  if (!text && !tags.length) {
    store.delete([input.lang, input.key]);
  } else {
    note = { lang: input.lang, key: input.key, word: input.word ?? existing?.word, text, tags, created: existing?.created ?? at, updated: at };
    if (note.word === undefined) delete note.word;
    store.put(note);
  }
  await done(tx);
  return note;
}

export async function deleteNote(lang: string, key: string): Promise<void> {
  const db = await main();
  const tx = db.transaction('notes', 'readwrite');
  tx.objectStore('notes').delete([lang, key]);
  await done(tx);
}

export async function allNotes(): Promise<Note[]> {
  const db = await main();
  return result(db.transaction('notes').objectStore('notes').getAll() as IDBRequest<Note[]>);
}

/** Matching notes, most recently changed first. */
export async function searchNotes(q: NoteQuery = {}): Promise<Note[]> {
  const db = await main();
  const store = db.transaction('notes').objectStore('notes');
  let notes: Note[];
  if (q.tag) {
    // Tags match ignoring case; the index is exact, so fall back to a scan when the case differs.
    notes = await result(store.index('tags').getAll(q.tag) as IDBRequest<Note[]>);
    if (!notes.length) notes = (await result(store.getAll() as IDBRequest<Note[]>)).filter((n) => n.tags.some((t) => t.toLowerCase() === q.tag!.toLowerCase()));
  } else {
    notes = await result(store.getAll() as IDBRequest<Note[]>);
  }
  const needle = q.query?.trim().toLowerCase();
  const out = notes
    .filter((n) => !q.lang || n.lang === q.lang)
    .filter((n) => !needle || [n.word ?? '', n.key, n.text, ...n.tags].some((field) => field.toLowerCase().includes(needle)))
    .sort((a, b) => b.updated - a.updated);
  return q.limit ? out.slice(0, q.limit) : out;
}

/** Every tag in use, with how many notes carry it, most used first. */
export async function tagCounts(lang?: string): Promise<{ tag: string; count: number }[]> {
  const counts = new Map<string, { tag: string; count: number }>();
  for (const note of await searchNotes({ lang })) {
    for (const tag of note.tags) {
      const entry = counts.get(tag.toLowerCase()) ?? { tag, count: 0 };
      entry.count++;
      counts.set(tag.toLowerCase(), entry);
    }
  }
  return [...counts.values()].sort((a, b) => b.count - a.count || a.tag.localeCompare(b.tag));
}
