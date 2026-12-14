/**
 * The learner's word-audio choices (DICT-09), under their own `storage.local` key (`wordAudio`):
 * whether recordings may be looked up online, the order of the sources, which are off, and the
 * learner's own URL sources. Readable from content scripts too (storage is shared).
 *
 * `online` replaces the older `dictionaries.recordings` switch, which is read once as its default.
 */
import { browser } from 'wxt/browser';
import { AUDIO_SOURCE_IDS, type AudioSourceId, type CustomAudioSource } from './audio-types.ts';

export interface WordAudioSettings {
  /**
   * Recordings may be fetched from the sites that hold them (Wikimedia Commons, Tatoeba). Asking
   * sends the word to them, so it is off until the learner turns it on.
   */
  online: boolean;
  /** Sources in the order they are tried; the first one with a recording plays. */
  order: AudioSourceId[];
  /** Sources turned off. */
  off: AudioSourceId[];
  custom: CustomAudioSource[];
}

export const DEFAULT_WORD_AUDIO: WordAudioSettings = {
  online: false,
  order: [...AUDIO_SOURCE_IDS],
  off: [],
  custom: [],
};

const KEY = 'wordAudio';
const LEGACY_KEY = 'dictionaries';

/** Settings with every source present once, in a valid order. */
export function normalizeWordAudio(stored: Partial<WordAudioSettings> | undefined, legacyRecordings = false): WordAudioSettings {
  const merged = { ...DEFAULT_WORD_AUDIO, online: legacyRecordings, ...stored };
  const order = [...new Set((merged.order ?? []).filter((id): id is AudioSourceId => AUDIO_SOURCE_IDS.includes(id as AudioSourceId)))];
  for (const id of AUDIO_SOURCE_IDS) if (!order.includes(id)) order.push(id);
  return {
    online: Boolean(merged.online),
    order,
    off: (merged.off ?? []).filter((id) => AUDIO_SOURCE_IDS.includes(id)),
    custom: (merged.custom ?? []).filter((c) => c && typeof c.url === 'string' && c.url.trim()),
  };
}

export async function loadWordAudio(): Promise<WordAudioSettings> {
  const got = await browser.storage.local.get([KEY, LEGACY_KEY]);
  const legacy = (got[LEGACY_KEY] as { recordings?: boolean } | undefined)?.recordings === true;
  return normalizeWordAudio(got[KEY] as Partial<WordAudioSettings> | undefined, legacy);
}

let writing: Promise<unknown> = Promise.resolve();

/** Change the settings; writes are queued so two quick changes do not lose one. */
export function updateWordAudio(change: (current: WordAudioSettings) => Partial<WordAudioSettings>): Promise<WordAudioSettings> {
  const run = writing.then(async () => {
    const current = await loadWordAudio();
    const next = normalizeWordAudio({ ...current, ...change(current) });
    await browser.storage.local.set({ [KEY]: next });
    return next;
  });
  writing = run.catch(() => {});
  return run;
}

/** Calls back whenever the settings change (in any page or tab). Returns a function that stops it. */
export function watchWordAudio(onChange: (settings: WordAudioSettings) => void): () => void {
  const listener = (changes: Record<string, { newValue?: unknown }>, area: string) => {
    if (area === 'local' && changes[KEY]) onChange(normalizeWordAudio(changes[KEY].newValue as Partial<WordAudioSettings> | undefined));
  };
  browser.storage.onChanged.addListener(listener);
  return () => browser.storage.onChanged.removeListener(listener);
}

/** Sources that are on, in the learner's order. */
export function activeSources(settings: WordAudioSettings): AudioSourceId[] {
  return settings.order.filter((id) => !settings.off.includes(id) && (id !== 'custom' || settings.custom.length > 0));
}

/** Sources that need the learner's permission to go online. */
export const ONLINE_SOURCES: readonly AudioSourceId[] = ['wiktionary', 'lingualibre', 'tatoeba'];

/** The order after moving `id` one place up (-1) or down (+1). */
export function moveSource(order: AudioSourceId[], id: AudioSourceId, delta: -1 | 1): AudioSourceId[] {
  const from = order.indexOf(id);
  const to = from + delta;
  if (from < 0 || to < 0 || to >= order.length) return order;
  const next = [...order];
  [next[from], next[to]] = [next[to]!, next[from]!];
  return next;
}

/** The web addresses a custom source's URL needs permission for (`https://host/*`), or null when it is not a web URL. */
export function originPattern(url: string): string | null {
  try {
    const parsed = new URL(url.replace(/\{[^}]*\}/g, 'x'));
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return null;
    return `${parsed.protocol}//${parsed.hostname}/*`;
  } catch {
    return null;
  }
}
