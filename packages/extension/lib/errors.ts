/**
 * UX-09: errors in words that say what happened and what to do. Raw messages from the browser
 * or a library are mapped to a plain sentence when we recognise them; others keep their text,
 * which is usually already written for the learner (the engine's and the sources' messages).
 *
 * The sentences are in the interface language (UX-01, `errors.*` in lib/i18n/en/errors.ts).
 */
import { t, type Key } from './i18n/core.ts';

const KNOWN: [RegExp, Key][] = [
  [/extension context invalidated|could not establish connection|receiving end does not exist|no reply from the background/i, 'errors.restarted'],
  [/failed to fetch|networkerror|network error|load failed/i, 'errors.offline'],
  [/quota|exceeded the quota|disk is full/i, 'errors.quota'],
  [/unreachable|wasm|webassembly/i, 'errors.engine'],
  [/timed? ?out/i, 'errors.timeout'],
  [/permission|not allowed|denied/i, 'errors.permission'],
];

export function errorText(error: unknown): string {
  const raw = error instanceof Error ? error.message : String(error);
  for (const [pattern, key] of KNOWN) if (pattern.test(raw)) return t(key as 'errors.offline');
  return raw;
}

/** A message for the subtitle line: what failed (a clause from the catalogue), then what to do. */
export function failure(what: string, error: unknown): string {
  return t('errors.failure', { what, detail: errorText(error) });
}
