/**
 * How the overlay behaves while watching: watch or study mode, pausing, colours, theme,
 * the subtitle look beyond size and height, shortcuts, and what is remembered per site.
 * Stored under `watching` in `storage.local`; the overlay applies changes live.
 *
 * Watch and study mode are two bundles of defaults (SUB-06). A setting the learner changes
 * by hand is kept as an override and wins in both modes.
 */
import { browser } from 'wxt/browser';
import type { Appearance } from './overlay-appearance.ts';
import { DEFAULT_SHORTCUTS, siteKey, type ShortcutSettings } from './shortcuts.ts';

export type WatchMode = 'watch' | 'study';
export type AutoPause = 'off' | 'unknown' | 'every';
export type Theme = 'dark' | 'light';

/** The settings that differ between the two modes. */
export interface ModeSettings {
  /** Pause when the pointer rests on a word long enough to open its popup. */
  hoverPause: boolean;
  /** Pause at the end of lines: never, at lines with unknown words not yet saved, or after every line. */
  autoPause: AutoPause;
  /** Keep the translation blurred until hovered or revealed. */
  blurTranslation: boolean;
  /** Show readings (furigana, pinyin) over words not yet known. */
  readings: boolean;
}

export const MODE_DEFAULTS: Record<WatchMode, ModeSettings> = {
  watch: { hoverPause: true, autoPause: 'off', blurTranslation: true, readings: true },
  study: { hoverPause: true, autoPause: 'unknown', blurTranslation: true, readings: true },
};

export interface Colours {
  /** Shapes only: state is shown by underline style, in the text colour. */
  monochrome: boolean;
  /** Words not yet known. */
  fresh: string;
  /** Words in flashcards. */
  learning: string;
  /**
   * Colour nouns in the line by grammatical gender (der/die/das) where the language pack knows it
   * (LANG-23). Off by default. The colours are fixed (`LINE_GENDER_COLOURS`), picked for contrast
   * and colour-blind viewers, and independent of `monochrome`, which is about word states.
   */
  gender: boolean;
}

export const DEFAULT_COLOURS: Colours = { monochrome: false, fresh: '#6cb6ff', learning: '#ffb454', gender: false };

/** The look of the line beyond what the subtitle manager sets (size, height, background). */
export interface LineStyle {
  /** `easyRead` (UX-05, W44): a wide, plain font with more space between letters and words, for the line and the word panel. */
  font: 'system' | 'serif' | 'rounded' | 'mono' | 'easyRead' | 'textbook'; // `textbook` (W70, UX-13): Japanese, Chinese, Korean
  /** W70 (UX-13): a font installed on this computer, by name; it comes before `font`. Set per language only. */
  fontName?: string;
  /** W70 (UX-13): this language's text size relative to the size set in the subtitle manager. Set per language only. */
  size?: number;
  /** Outline around the letters, in pixels; 0 for none. */
  outline: number;
  /** Translation line size relative to its default. */
  translationScale: number;
}

export const DEFAULT_LINE_STYLE: LineStyle = { font: 'system', outline: 0, translationScale: 1 };

export interface SiteMemory {
  /** Where the learner dragged the line to on this site. */
  position?: { bottom: number; x: number };
  /** Appearance changed while on this site. */
  appearance?: Partial<Appearance>;
  /** CSS selector of the site's own subtitle element, hidden while ours shows (SUB-63). */
  hideSelector?: string;
}

export interface WatchSettings {
  mode: WatchMode;
  /** Settings changed by hand; they win over the mode's defaults. */
  overrides: Partial<ModeSettings>;
  /** Hover time before a word's popup opens. */
  hoverDelayMs: number;
  /** A pause longer than this ends with a short rewind when playback resumes. */
  rewindAfterMs: number;
  rewindMs: number;
  /** Speed of the slow replay. */
  slowRate: number;
  colours: Colours;
  theme: Theme;
  line: LineStyle;
  shortcuts: ShortcutSettings;
  sites: Record<string, SiteMemory>;
  /** Offer the end-of-episode list of words still new. */
  sweep: boolean;
  /** W44 (SUB-08): each line and its translation appear only once the line has been said, or on the show key. */
  listenFirst: boolean;
  /** W44 (UX-05): hovering a word does nothing; a click opens it. The keys are unchanged. */
  clickOnly: boolean;
  /** W64 (DICT-13): in Study mode, a word not known yet asks for its meaning before showing it. */
  guessFirst: boolean;
  /** W70 (UX-04): text size of the word panel, everywhere it opens; 1 is as designed. */
  panelText: number;
}

export const DEFAULT_WATCHING: WatchSettings = {
  mode: 'watch',
  overrides: {},
  hoverDelayMs: 150,
  rewindAfterMs: 4000,
  rewindMs: 1500,
  slowRate: 0.7,
  colours: DEFAULT_COLOURS,
  theme: 'dark',
  line: DEFAULT_LINE_STYLE,
  shortcuts: DEFAULT_SHORTCUTS,
  sites: {},
  sweep: true,
  listenFirst: false,
  clickOnly: false,
  guessFirst: false,
  panelText: 1,
};

/** The mode settings in effect: the mode's defaults with the learner's overrides on top. */
export function modeSettings(w: WatchSettings): ModeSettings {
  return { ...MODE_DEFAULTS[w.mode], ...w.overrides };
}

/** Fill in anything missing from a stored value, so older saves keep working. */
export function normalizeWatching(saved: Partial<WatchSettings> | undefined): WatchSettings {
  return {
    ...DEFAULT_WATCHING,
    ...saved,
    overrides: { ...saved?.overrides },
    colours: { ...DEFAULT_COLOURS, ...saved?.colours },
    line: { ...DEFAULT_LINE_STYLE, ...saved?.line },
    shortcuts: { keys: { ...saved?.shortcuts?.keys }, sitesOff: { ...saved?.shortcuts?.sitesOff } },
    sites: { ...saved?.sites },
  };
}

export async function loadWatching(): Promise<WatchSettings> {
  const { watching } = (await browser.storage.local.get('watching')) as { watching?: Partial<WatchSettings> };
  return normalizeWatching(watching);
}

let queue: Promise<unknown> = Promise.resolve();

/** Change the settings; writes are queued so two quick changes never undo each other. */
export function updateWatching(change: (w: WatchSettings) => WatchSettings): Promise<WatchSettings> {
  const next = queue.then(async () => {
    const value = change(await loadWatching());
    await browser.storage.local.set({ watching: value });
    return value;
  });
  queue = next.catch(() => {});
  return next;
}

export function siteMemory(w: WatchSettings, host: string): SiteMemory {
  return w.sites[siteKey(host)] ?? {};
}

export function updateSite(host: string, change: (s: SiteMemory) => SiteMemory): Promise<WatchSettings> {
  const key = siteKey(host);
  return updateWatching((w) => ({ ...w, sites: { ...w.sites, [key]: change(w.sites[key] ?? {}) } }));
}

export const FONTS: Record<LineStyle['font'], string> = {
  system: "system-ui, -apple-system, 'Segoe UI', 'Noto Sans', 'Noto Sans CJK JP', sans-serif",
  serif: "'Noto Serif', 'Noto Serif CJK JP', Georgia, 'Times New Roman', serif",
  rounded: "ui-rounded, 'M PLUS Rounded 1c', 'Nunito', 'Varela Round', system-ui, sans-serif",
  mono: "ui-monospace, 'Noto Sans Mono', 'Cascadia Mono', monospace",
  textbook: "'Noto Serif', Georgia, serif", // W70: the languages' own fonts come first (line-font.ts)
  // UX-05 (W44): OpenDyslexic or Atkinson Hyperlegible when the learner has installed one, W70 (UX-12) the
  // bundled one (line-font.ts, easy-font.ts), else the wide sans-serifs the British Dyslexia Association's style guide lists; the overlay adds
  // letter and word spacing (`data-easy-read`). CJK falls through to the system's own fonts.
  easyRead: "'OpenDyslexic', 'Atkinson Hyperlegible', Verdana, Tahoma, 'DejaVu Sans', 'Trebuchet MS', 'Noto Sans', 'Noto Sans CJK JP', sans-serif",
};
