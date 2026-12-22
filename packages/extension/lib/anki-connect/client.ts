/**
 * MINE-21 and ONB-06 (W51): talking to Anki through the AnkiConnect add-on (API version 6).
 *
 * AnkiConnect listens on http://127.0.0.1:8765 and answers `{action, version, params, key?}` with
 * `{result, error}` (Documented: AnkiConnect README and plugin/web.py). It lets browser-extension origins
 * in by default (`webCorsOriginList` holding `http://localhost`); a refused origin gets HTTP 403 with an
 * empty body, and `requestPermission` (which needs no permission) asks the learner in Anki. An API key,
 * when set in AnkiConnect, goes in `key`; without it the reply is `valid api key must be provided`.
 *
 * mitaii asks the browser for access to that one address the first time the learner connects, never at
 * install (Settings → Cards and Anki).
 */
export const ANKI_PORT = 8765;
export const ANKI_URL = `http://127.0.0.1:${ANKI_PORT}`;
/**
 * The host permission asked for at first use: this computer's own address. A pattern without a port
 * (match patterns take none in Firefox) covers AnkiConnect's port 8765, or another one set in its config.
 */
export const ANKI_ORIGIN = 'http://127.0.0.1/*';
/** Oldest AnkiConnect API version mitaii speaks. */
export const MIN_VERSION = 6;

/**
 * Why a call failed: Anki is closed or AnkiConnect is not installed (`closed`), AnkiConnect refused this
 * browser (`refused`), it wants its API key (`apiKey`), it is too old (`old`), the browser has not given
 * access to it (`permission`), or Anki said no (`anki`, with its message).
 */
export type AnkiErrorKind = 'closed' | 'refused' | 'apiKey' | 'old' | 'permission' | 'anki';

export class AnkiError extends Error {
  constructor(
    readonly kind: AnkiErrorKind,
    message: string,
  ) {
    super(message);
    this.name = 'AnkiError';
  }
}

export interface AnkiClientOptions {
  url?: string;
  /** AnkiConnect's API key, when the learner set one there. */
  key?: string;
  fetch?: typeof fetch;
  timeoutMs?: number;
}

export async function invoke<T>(action: string, params: Record<string, unknown> = {}, options: AnkiClientOptions = {}): Promise<T> {
  const doFetch = options.fetch ?? globalThis.fetch.bind(globalThis);
  const body: Record<string, unknown> = { action, version: MIN_VERSION, params };
  if (options.key) body.key = options.key;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), options.timeoutMs ?? 15_000);
  let response: Response;
  try {
    response = await doFetch(options.url ?? ANKI_URL, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body), signal: controller.signal });
  } catch (error) {
    throw new AnkiError('closed', error instanceof Error ? error.message : String(error));
  } finally {
    clearTimeout(timer);
  }
  if (response.status === 403) throw new AnkiError('refused', 'AnkiConnect refused this browser');
  if (response.status === 401) throw new AnkiError('apiKey', 'AnkiConnect wants its API key');
  if (!response.ok) throw new AnkiError('closed', `AnkiConnect answered ${response.status}`);
  let reply: { result?: T; error?: string | null };
  try {
    reply = (await response.json()) as { result?: T; error?: string | null };
  } catch {
    throw new AnkiError('closed', 'the answer was not AnkiConnect’s');
  }
  if (reply && typeof reply === 'object' && 'error' in reply && reply.error) {
    if (/api ?key/i.test(reply.error)) throw new AnkiError('apiKey', reply.error);
    throw new AnkiError('anki', reply.error);
  }
  if (!reply || typeof reply !== 'object' || !('result' in reply)) throw new AnkiError('old', 'AnkiConnect is too old to answer version 6');
  return reply.result as T;
}

/** The version AnkiConnect speaks; throws `old` below 6. */
export async function checkVersion(options: AnkiClientOptions = {}): Promise<number> {
  const version = await invoke<number>('version', {}, options);
  if (typeof version !== 'number' || version < MIN_VERSION) throw new AnkiError('old', `AnkiConnect speaks version ${String(version)}`);
  return version;
}

/** Asks AnkiConnect to let this browser in (Anki shows a question when it is not yet allowed). */
export function requestPermission(options: AnkiClientOptions = {}): Promise<{ permission: 'granted' | 'denied'; requireApikey?: boolean; version?: number }> {
  return invoke('requestPermission', {}, options);
}

export const deckNames = (options?: AnkiClientOptions) => invoke<string[]>('deckNames', {}, options);
export const modelNames = (options?: AnkiClientOptions) => invoke<string[]>('modelNames', {}, options);
export const modelFieldNames = (modelName: string, options?: AnkiClientOptions) => invoke<string[]>('modelFieldNames', { modelName }, options);

/** What `cardsInfo` gives back that mitaii reads. */
export interface AnkiCardInfo {
  cardId: number;
  note: number;
  deckName: string;
  modelName: string;
  fields: Record<string, { value: string; order: number }>;
  /** Days for a card in review; 0 for new cards, negative (seconds) for cards being learned. */
  interval: number;
  /** 0 new, 1 learning, 2 review, 3 relearning. */
  type: number;
  /** -1 suspended, 0 new, 1 learning, 2 review, ... */
  queue: number;
}

/** Quotes a value for an Anki search. */
export function searchTerm(field: string, value: string): string {
  return `"${field}:${value.replace(/["\\]/g, '\\$&').replace(/[*_]/g, '\\$&')}"`;
}
