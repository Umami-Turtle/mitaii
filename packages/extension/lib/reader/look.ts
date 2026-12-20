/**
 * Typography for the reader (READ-06): size, line height, line length, theme and font, remembered per
 * book and text; vertical text for Japanese and Chinese (READ-05). Pure, so the limits are tested.
 */
import type { Look, ReaderFont, ReaderTheme } from './types.ts';

export const LOOK_LIMITS = {
  fontSize: { min: 14, max: 36, step: 1 },
  lineHeight: { min: 1.2, max: 2.6, step: 0.1 },
  width: { min: 20, max: 60, step: 1 },
} as const;

export const DEFAULT_LOOK: Look = { fontSize: 20, lineHeight: 1.8, width: 36, theme: 'light', font: 'serif', vertical: false, remoteImages: false, paged: false };

const clamp = (value: unknown, { min, max }: { min: number; max: number }, fallback: number) =>
  typeof value === 'number' && Number.isFinite(value) ? Math.min(max, Math.max(min, value)) : fallback;

/** Languages whose books may be set in vertical columns. */
export function canBeVertical(lang: string): boolean {
  return /^(ja|zh)(-|$)/i.test(lang);
}

/** A stored look made whole and safe; `vertical` only where the language allows it. */
export function normalizeLook(saved: Partial<Look> | undefined, lang: string, fallback: Look = DEFAULT_LOOK): Look {
  const theme: ReaderTheme = saved?.theme === 'dark' || saved?.theme === 'sepia' || saved?.theme === 'light' ? saved.theme : fallback.theme;
  const font: ReaderFont = saved?.font === 'sans' || saved?.font === 'serif' ? saved.font : fallback.font;
  return {
    fontSize: clamp(saved?.fontSize, LOOK_LIMITS.fontSize, fallback.fontSize),
    lineHeight: Math.round(clamp(saved?.lineHeight, LOOK_LIMITS.lineHeight, fallback.lineHeight) * 10) / 10,
    width: clamp(saved?.width, LOOK_LIMITS.width, fallback.width),
    theme,
    font,
    vertical: canBeVertical(lang) && Boolean(saved?.vertical ?? fallback.vertical),
    remoteImages: Boolean(saved?.remoteImages ?? false),
    paged: Boolean(saved?.paged ?? fallback.paged),
  };
}

/** The look a new text starts with: the last one chosen, vertical for right-to-left Japanese and Chinese books. */
export function startingLook(last: Partial<Look> | undefined, lang: string, direction?: 'ltr' | 'rtl'): Look {
  const base = normalizeLook(last, lang);
  return { ...base, remoteImages: false, vertical: canBeVertical(lang) && (direction === 'rtl' || (direction === undefined && base.vertical)) };
}

/** Page colours per theme; text contrast is at least 7:1 (test/reader-look.test.ts). */
export const THEME_COLOURS: Record<ReaderTheme, { bg: string; ink: string; soft: string; fresh: string; learning: string }> = {
  light: { bg: '#ffffff', ink: '#1b1f24', soft: '#57606a', fresh: '#1f6fc4', learning: '#a35a00' },
  sepia: { bg: '#f4ecd8', ink: '#3b2f1e', soft: '#6b5a40', fresh: '#1d5fa8', learning: '#8a4b00' },
  dark: { bg: '#16181c', ink: '#e8eaed', soft: '#9aa5b3', fresh: '#6cb6ff', learning: '#ffb454' },
};

export const FONT_STACKS: Record<ReaderFont, string> = {
  serif: "'Noto Serif', 'Noto Serif CJK JP', 'Noto Serif CJK SC', 'Source Han Serif', 'Yu Mincho', Georgia, serif",
  sans: "system-ui, -apple-system, 'Segoe UI', 'Noto Sans', 'Noto Sans CJK JP', 'Noto Sans CJK SC', sans-serif",
};

/**
 * CSS custom properties for the text area. The learner's own word colours (the "Colours" settings for
 * subtitles) win over the theme's, as on videos, unless they are the defaults, which are made for a dark
 * picture: then the theme's colours, readable on its page, are used.
 */
export function lookVars(look: Look, colours?: { fresh: string; learning: string; monochrome: boolean }): Record<string, string> {
  const c = THEME_COLOURS[look.theme];
  const own = (value: string | undefined, fallback: string, stock: string) => (value && value.toLowerCase() !== stock ? value : fallback);
  const fresh = colours?.monochrome ? c.ink : own(colours?.fresh, c.fresh, '#6cb6ff');
  const learning = colours?.monochrome ? c.ink : own(colours?.learning, c.learning, '#ffb454');
  return {
    '--r-size': `${look.fontSize}px`,
    '--r-line': String(look.lineHeight),
    '--r-measure': `${look.width}em`,
    '--r-bg': c.bg,
    '--r-ink': c.ink,
    '--r-soft': c.soft,
    '--r-font': FONT_STACKS[look.font],
    '--r-fresh': fresh,
    '--r-learning': learning,
  };
}
