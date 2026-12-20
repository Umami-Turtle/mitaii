/**
 * MINE-21 and ONB-06 (W51): the learner's AnkiConnect choices, per language, under their own
 * `storage.local` key (`ankiConnect`).
 */
import { browser } from 'wxt/browser';
import type { FieldMapping } from './mapping.ts';

export interface AnkiSendTarget {
  deck: string;
  model: string;
  /** Anki field → what it holds. */
  fields: FieldMapping;
  /** Send each new card as it is saved (otherwise only "Send now"). */
  auto: boolean;
  /** Tags given to every note sent (space-separated, as Anki writes them). */
  tags: string;
}

export interface AnkiReadSource {
  decks: string[];
  /** The field holding the word. */
  field: string;
  /** When the words were last read, and what came of it. */
  lastRead?: number;
  lastResult?: { words: number; known: number; learning: number; unmatched: number };
}

export interface AnkiSettings {
  /** AnkiConnect's API key, when the learner set one there. */
  key?: string;
  send: Record<string, AnkiSendTarget>;
  read: Record<string, AnkiReadSource>;
}

export const ANKI_KEY = 'ankiConnect';
export const ANKI_DEFAULTS: AnkiSettings = { send: {}, read: {} };

export async function loadAnkiSettings(): Promise<AnkiSettings> {
  const saved = (await browser.storage.local.get(ANKI_KEY).catch((): Record<string, unknown> => ({})))[ANKI_KEY] as Partial<AnkiSettings> | undefined;
  return { ...ANKI_DEFAULTS, ...saved, send: { ...saved?.send }, read: { ...saved?.read } };
}

export async function saveAnkiSettings(change: (s: AnkiSettings) => AnkiSettings): Promise<AnkiSettings> {
  const next = change(await loadAnkiSettings());
  await browser.storage.local.set({ [ANKI_KEY]: next });
  return next;
}
