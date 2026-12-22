/**
 * MINE-21 and ONB-06 (W51): the learner's AnkiConnect choices, per language, under their own
 * `storage.local` key (`ankiConnect`).
 */
import { browser } from 'wxt/browser';
import { ANKI_PORT, type AnkiClientOptions } from './client.ts';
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
  /** ONB-10 (W74): the cards sent are kept in step both ways (two-way.ts); off until the learner turns it on. */
  twoWay?: boolean;
  lastTwoWay?: { at: number };
}

export interface AnkiReadSource {
  decks: string[];
  /** The field holding the word. */
  field: string;
  /** ONB-13 (W74): `false`: only when asked. Otherwise the decks are read again by itself once they were read. */
  auto?: boolean;
  /** When the words were last read, and what came of it. */
  lastRead?: number;
  lastResult?: { words: number; known: number; learning: number; unmatched: number };
}

export interface AnkiSettings {
  /** AnkiConnect's API key, when the learner set one there. */
  key?: string;
  /** MINE-29 (W74): AnkiConnect's port, when it is not 8765. */
  port?: number;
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

/** A port as typed: `undefined` for AnkiConnect's usual one, `null` when it is no port. */
export function parsePort(text: string): number | undefined | null {
  const typed = text.trim();
  if (!typed) return undefined;
  const port = /^\d{1,5}$/.test(typed) ? Number(typed) : 0;
  if (port < 1 || port > 65535) return null;
  return port === ANKI_PORT ? undefined : port;
}

/** How to reach AnkiConnect with these settings. */
export const clientOptions = (s: Pick<AnkiSettings, 'key' | 'port'>): AnkiClientOptions => ({ ...(s.key && { key: s.key }), ...(s.port && { url: `http://127.0.0.1:${s.port}` }) });
