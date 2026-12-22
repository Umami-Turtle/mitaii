/**
 * W45: calls content scripts make to the dictionary page's background messages. Imports no WebAssembly
 * and no database code, so it costs a content script almost nothing.
 */
import { callModule } from '../modules/types.ts';

/** What a content script knows about a lookup (see `LookupRecord` in history.ts). */
export interface LookupNote {
  lang: string;
  word: string;
  text?: string;
  reading?: string;
  key?: string;
  sentence: string;
  title: string;
  url: string;
  site?: string;
  startMs?: number;
}

/** DICT-16: keeps a word the learner looked up, with its sentence and moment. Never fails the caller. */
export function recordLookup(lookup: LookupNote): void {
  void callModule({ type: 'dict:historyAdd', lookup }).catch(() => {});
}

/** W75 (DICT-25): opens the page that reports a mistake in an entry, in a new tab. */
export function openReport(lang: string, id: number, word: string): Promise<null> {
  return callModule({ type: 'dict:report', lang, id, word });
}

/** Opens the dictionary page in a new tab, searching for `query`. */
export function openDictionary(lang: string, query?: string): Promise<null> {
  return callModule({ type: 'dict:open', lang, query });
}
