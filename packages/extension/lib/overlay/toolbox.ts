/**
 * W53: the subtitle toolbox's settings and what it remembers, in `storage.local`.
 *
 * - `subtitleTools` (settings, the subtitle manager and Settings → Watching change them): skipping
 *   silences (SUB-24), the difficulty map (SUB-15), vertical lines per language (SUB-26), shading of
 *   doubtful words in machine-made lines (ACQ-08), the transcript keeping sound notes (SUB-72),
 *   listen-first per line kind (SUB-79) and slowing dense lines (SUB-19).
 * - `subtitleToolsMemory`: titles watched before (skipping silences is for rewatching), notes said
 *   once per site (mitaii's fullscreen, copy protection), and the cover bar per site and title (SUB-14).
 */
import { browser } from 'wxt/browser';

export const TOOLBOX_KEY = 'subtitleTools';
export const TOOLBOX_MEMORY_KEY = 'subtitleToolsMemory';

export type SilenceWhen = 'off' | 'rewatch' | 'always';
export type SilenceHow = 'skip' | 'fast';

export interface ToolboxSettings {
  /** SUB-24: jump (or speed through) gaps between lines; off, only titles watched before, or always. */
  silences: { when: SilenceWhen; how: SilenceHow; minGapS: number };
  /** SUB-15: the strip showing where the hard lines are. */
  difficultyMap: boolean;
  /** SUB-26: languages whose line is drawn top to bottom at the side of the picture. */
  vertical: string[];
  /** ACQ-08: shade words speech recognition was unsure of. */
  shadeDoubtful: boolean;
  /** W63 (SUB-23): signs and songs of styled files shown where the file puts them; off: left out. */
  signs: boolean;
  /** W63 (ACQ-09): the word being said is marked, where the track times its words. */
  markSaying: boolean;
  /** W63 (SUB-79): with listen-first, songs show at once: only speech is held back. */
  songsAtOnce: boolean;
  /** W63 (SUB-79): with listen-first, the translation waits for the line's end too; off: it shows while the line is heard. */
  holdTranslation: boolean;
  /** W63 (DISC-03): offer to get ready before a video. */
  offerReady: boolean;
  /** W70 (SUB-19): lines full of new words, or said fast, play a little slower. */
  slowDense: boolean;
  /** W70 (SUB-09, an experiment): a line whose words are all known and likely caught by ear stays hidden. */
  hideKnown: boolean;
  /** SUB-72: the transcript shows the sound notes and speaker names the line leaves out. */
  transcriptNotes: boolean;
}

export const DEFAULT_TOOLBOX: ToolboxSettings = {
  silences: { when: 'rewatch', how: 'skip', minGapS: 4 },
  difficultyMap: true,
  vertical: [],
  shadeDoubtful: true,
  signs: true,
  markSaying: false,
  songsAtOnce: true,
  holdTranslation: true,
  offerReady: true,
  slowDense: false,
  hideKnown: false,
  transcriptNotes: true,
};

/** Gaps shorter than this are never skipped, whatever is set. */
export const MIN_GAP_S = 2;

export function normalizeToolbox(raw: unknown): ToolboxSettings {
  const v = (raw ?? {}) as Partial<ToolboxSettings>;
  const s = (v.silences ?? {}) as Partial<ToolboxSettings['silences']>;
  const when: SilenceWhen = s.when === 'off' || s.when === 'always' ? s.when : 'rewatch';
  const gap = Number(s.minGapS);
  return {
    silences: { when, how: s.how === 'fast' ? 'fast' : 'skip', minGapS: Number.isFinite(gap) ? Math.min(30, Math.max(MIN_GAP_S, gap)) : DEFAULT_TOOLBOX.silences.minGapS },
    difficultyMap: v.difficultyMap !== false,
    vertical: Array.isArray(v.vertical) ? v.vertical.filter((l): l is string => typeof l === 'string') : [],
    shadeDoubtful: v.shadeDoubtful !== false,
    signs: v.signs !== false,
    markSaying: v.markSaying === true,
    songsAtOnce: v.songsAtOnce !== false,
    holdTranslation: v.holdTranslation !== false,
    offerReady: v.offerReady !== false,
    slowDense: v.slowDense === true,
    hideKnown: v.hideKnown === true,
    transcriptNotes: v.transcriptNotes !== false,
  };
}

export async function loadToolbox(): Promise<ToolboxSettings> {
  try {
    return normalizeToolbox((await browser.storage.local.get(TOOLBOX_KEY))[TOOLBOX_KEY]);
  } catch {
    return DEFAULT_TOOLBOX;
  }
}

export async function saveToolbox(patch: Partial<ToolboxSettings>): Promise<ToolboxSettings> {
  const next = normalizeToolbox({ ...(await loadToolbox()), ...patch });
  await browser.storage.local.set({ [TOOLBOX_KEY]: next });
  return next;
}

// ------------------------------------------------------------------------------- memory

/** SUB-14: where the cover bar sits, in percent of the video's box. */
export interface CoverGeometry {
  left: number;
  top: number;
  width: number;
  height: number;
}

export interface CoverMemory extends CoverGeometry {
  on: boolean;
}

export interface ToolboxMemory {
  /** Titles watched before (most of their lines seen, or played to the end), by title key, when. */
  seen: Record<string, number>;
  /** Notes said once, by name (`fullscreen:<site>`, `drm:<site>`), when. */
  noted: Record<string, number>;
  /** The cover bar per site (`site:<host>`) and per title (`title:<key>`). */
  cover: Record<string, CoverMemory>;
}

const MAX_SEEN = 2000;

export function normalizeMemory(raw: unknown): ToolboxMemory {
  const v = (raw ?? {}) as Partial<ToolboxMemory>;
  const record = <T>(r: unknown) => (r && typeof r === 'object' && !Array.isArray(r) ? (r as Record<string, T>) : {});
  return { seen: record<number>(v.seen), noted: record<number>(v.noted), cover: record<CoverMemory>(v.cover) };
}

export async function loadToolboxMemory(): Promise<ToolboxMemory> {
  try {
    return normalizeMemory((await browser.storage.local.get(TOOLBOX_MEMORY_KEY))[TOOLBOX_MEMORY_KEY]);
  } catch {
    return normalizeMemory(undefined);
  }
}

/** Changes the memory with `change` (read, changed and written in one go). */
export async function updateToolboxMemory(change: (memory: ToolboxMemory) => void): Promise<ToolboxMemory> {
  const memory = await loadToolboxMemory();
  change(memory);
  const seen = Object.entries(memory.seen);
  if (seen.length > MAX_SEEN) memory.seen = Object.fromEntries(seen.sort((a, b) => b[1] - a[1]).slice(0, MAX_SEEN));
  await browser.storage.local.set({ [TOOLBOX_MEMORY_KEY]: memory });
  return memory;
}

/** Says a note once: true the first time for `name`, false after (and remembers it). */
export async function onceFor(name: string, at = Date.now()): Promise<boolean> {
  const memory = await loadToolboxMemory();
  if (memory.noted[name]) return false;
  await updateToolboxMemory((m) => {
    m.noted[name] = at;
  });
  return true;
}

/** W63 (DISC-03): whether getting ready is offered for a series, and turning that off or on again. */
export async function readyOffered(series: string): Promise<boolean> {
  return !(await loadToolboxMemory()).noted[`ready-off:${series}`];
}

export async function offerReadyFor(series: string, on: boolean): Promise<void> {
  await updateToolboxMemory((m) => {
    if (on) delete m.noted[`ready-off:${series}`];
    else m.noted[`ready-off:${series}`] = Date.now();
  });
}
