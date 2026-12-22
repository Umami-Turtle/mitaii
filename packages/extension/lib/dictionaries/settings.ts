/**
 * The learner's dictionary choices, under their own `storage.local` key (`dictionaries`): which
 * dictionaries show and in what order, which are folded away in the word panel, whether word audio may
 * use recordings from Wikimedia Commons, and how lookup on ordinary web pages is triggered.
 */
import { browser } from 'wxt/browser';
import { PACK_ID, type DictionaryInfo } from './types.ts';

export type LookupModifier = 'Shift' | 'Alt' | 'Control' | 'Meta';

export interface DictionarySettings {
  /** Dictionary ids in the order the word panel shows them; `pack` is the bundled one. Missing ids go last. */
  order: string[];
  /** Folded away in the word panel. */
  collapsed: string[];
  /** Not shown at all. */
  disabled: string[];
  /** Play openly licensed recordings (Lingua Libre on Wikimedia Commons) before the browser's voice. */
  recordings: boolean;
  /** Look words up on ordinary web pages (on the sites mitaii is turned on for). */
  pageLookup: boolean;
  /** Key to hold while pointing at a word. */
  modifier: LookupModifier;
  /** Sites (host names) where pointing alone is enough, no key needed. */
  alwaysOn: string[];
  /** W70: "More" at the end of the word panel (how common, how often met, links out) is open. */
  moreOpen: boolean;
}

export const DEFAULT_DICTIONARY_SETTINGS: DictionarySettings = {
  order: [PACK_ID],
  collapsed: [],
  disabled: [],
  recordings: false,
  pageLookup: true,
  modifier: 'Shift',
  alwaysOn: [],
  moreOpen: false,
};

const KEY = 'dictionaries';

export async function loadDictionarySettings(): Promise<DictionarySettings> {
  const stored = (await browser.storage.local.get(KEY))[KEY] as Partial<DictionarySettings> | undefined;
  return { ...DEFAULT_DICTIONARY_SETTINGS, ...stored };
}

let writing: Promise<unknown> = Promise.resolve();

/** Change the settings; writes are queued so two quick changes do not lose one. */
export function updateDictionarySettings(change: (current: DictionarySettings) => Partial<DictionarySettings>): Promise<DictionarySettings> {
  const run = writing.then(async () => {
    const current = await loadDictionarySettings();
    const next = { ...current, ...change(current) };
    await browser.storage.local.set({ [KEY]: next });
    return next;
  });
  writing = run.catch(() => {});
  return run;
}

/** Calls back whenever the settings change (in any page or tab). Returns a function that stops it. */
export function watchDictionarySettings(onChange: (settings: DictionarySettings) => void): () => void {
  const listener = (changes: Record<string, { newValue?: unknown }>, area: string) => {
    if (area === 'local' && changes[KEY]) onChange({ ...DEFAULT_DICTIONARY_SETTINGS, ...(changes[KEY].newValue as Partial<DictionarySettings> | undefined) });
  };
  browser.storage.onChanged.addListener(listener);
  return () => browser.storage.onChanged.removeListener(listener);
}

/**
 * The dictionaries for a language in the learner's order: the bundled pack and every finished import
 * for that language. Ones the learner never placed go last, oldest import first.
 */
export function orderFor(lang: string, imported: DictionaryInfo[], settings: Pick<DictionarySettings, 'order'>): string[] {
  const ids = [PACK_ID, ...imported.filter((d) => d.lang === lang && d.status === 'ready').sort((a, b) => a.importedAt - b.importedAt).map((d) => d.id)];
  const rank = (id: string) => {
    const at = settings.order.indexOf(id);
    return at < 0 ? settings.order.length + ids.indexOf(id) : at;
  };
  return ids.sort((a, b) => rank(a) - rank(b));
}

/** The order after moving `id` one place up (-1) or down (+1) among `visible` (the ids of one language). */
export function moveInOrder(order: string[], visible: string[], id: string, delta: -1 | 1): string[] {
  const from = visible.indexOf(id);
  const to = from + delta;
  if (from < 0 || to < 0 || to >= visible.length) return order;
  const moved = [...visible];
  [moved[from], moved[to]] = [moved[to]!, moved[from]!];
  // Keep ids of other languages where they were; this language's ids take the moved order.
  const rest = order.filter((o) => !visible.includes(o));
  return [...moved, ...rest];
}
