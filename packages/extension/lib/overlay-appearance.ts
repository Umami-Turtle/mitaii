/** How the subtitle line looks; shared by the overlay and the settings pages. */
import { getLocale, t } from './i18n/core.ts';

export interface Appearance {
  /** Text size relative to the default. */
  scale: number;
  /** Distance of the line from the bottom of the video, in percent of its height. */
  bottom: number;
  /** Opacity of the box behind the text, 0–1. */
  background: number;
}

export const DEFAULT_APPEARANCE: Appearance = { scale: 1, bottom: 11, background: 0.72 };

/** "+1.2 s", "−0.35 s" */
export function formatOffset(ms: number): string {
  if (!ms) return t('overlay.offset.zero');
  const abs = Math.abs(ms);
  const digits = abs % 100 ? 2 : 1;
  const seconds = new Intl.NumberFormat(getLocale(), { minimumFractionDigits: digits, maximumFractionDigits: digits, useGrouping: false }).format(abs / 1000);
  return t('overlay.offset', { sign: ms > 0 ? '+' : '−', seconds });
}

// ------------------------------------------------------------------ themes (UX-02)

/** The panels' theme: the "Panel theme" setting (`WatchSettings.theme`, General section). */
export type PanelTheme = 'dark' | 'light';

/**
 * The word popup's colours in each theme. One stylesheet (`lib/word-popup.css`) uses them as
 * `--wp-<name>` variables; `panelThemeCss` writes the variable blocks. Text colours are checked for
 * WCAG AA contrast on the backdrop over both a white and a black picture (test/word-popup-theme.test.ts).
 */
export interface PanelColours {
  /** The translucent backdrop. */
  bg: string;
  /** Chips, parts and the note box drawn on the backdrop. */
  raised: string;
  raisedHover: string;
  border: string;
  shadow: string;
  /** Main text. */
  ink: string;
  /** The headword and the meaning the line uses. */
  strong: string;
  /** Secondary text: other meanings, readings, grammar. */
  soft: string;
  /** Labels, key hints, part of speech. */
  muted: string;
  /** Links, focus rings, the "not yet known" chip. */
  accent: string;
  /** The "learning" chip. */
  learning: string;
  known: string;
  /** Der, die, das. */
  masculine: string;
  feminine: string;
  neuter: string;
  bandCommon: string;
  bandRare: string;
  /** The pitch-accent line (not text). */
  pitch: string;
  /** A recording of a real voice. */
  voice: string;
  /** Anything AI produced. */
  ai: string;
  aiBg: string;
  /** The meaning the line uses. */
  activeBg: string;
}

export const PANEL_THEMES: Record<PanelTheme, PanelColours> = {
  dark: {
    bg: 'rgba(18, 20, 24, 0.94)',
    raised: '#262b33',
    raisedHover: '#38404b',
    border: '#2c323b',
    shadow: '0 8px 30px rgba(0, 0, 0, 0.5)',
    ink: '#eef1f5',
    strong: '#ffffff',
    soft: '#cfd6df',
    muted: '#9aa5b3',
    accent: '#6cb6ff',
    learning: '#ffb454',
    known: '#8fd694',
    masculine: '#7fb7ff',
    feminine: '#ff9ab0',
    neuter: '#8fd694',
    bandCommon: '#e6d36f',
    bandRare: '#c2b0ff',
    pitch: '#e6d36f',
    voice: '#e6b86f',
    ai: '#d2a8ff',
    aiBg: 'rgba(210, 168, 255, 0.12)',
    activeBg: 'rgba(108, 182, 255, 0.14)',
  },
  light: {
    bg: 'rgba(250, 251, 252, 0.96)',
    raised: '#e8ecf0',
    raisedHover: '#d5dbe1',
    border: '#d0d7de',
    shadow: '0 8px 30px rgba(0, 0, 0, 0.28)',
    ink: '#1b1f24',
    strong: '#000000',
    soft: '#353c44',
    muted: '#555e68',
    accent: '#0757b8',
    learning: '#8a5300',
    known: '#116329',
    masculine: '#0550ae',
    feminine: '#b3266f',
    neuter: '#116329',
    bandCommon: '#7a5600',
    bandRare: '#6639ba',
    pitch: '#bf8700',
    voice: '#8a5300',
    ai: '#7b3fc4',
    aiBg: 'rgba(123, 63, 196, 0.09)',
    activeBg: 'rgba(8, 96, 201, 0.1)',
  },
};

const cssName = (key: string) => `--wp-${key.replace(/[A-Z]/g, (c) => `-${c.toLowerCase()}`)}`;

function variables(colours: PanelColours): string {
  return Object.entries(colours)
    .map(([k, v]) => `${cssName(k)}:${v};`)
    .join('');
}

/**
 * The variable blocks for the word popup: dark by default, light when its shadow host (or the
 * popup itself) carries `data-theme="light"`. The overlay sets that attribute on its host from the
 * "Panel theme" setting; the page lookup does the same on its own host.
 */
export function panelThemeCss(): string {
  return `.popup{${variables(PANEL_THEMES.dark)}}:host([data-theme='light']) .popup,.popup[data-theme='light']{${variables(PANEL_THEMES.light)}}`;
}

// ------------------------------------------------------------------ noun gender in the line (LANG-23)

/** A grammatical gender the line colours: masculine, feminine, neuter (the pack's `gender` fact). */
export type LineGender = 'm' | 'f' | 'n';

/**
 * Text colours of nouns by gender when "Colour nouns by gender" is on (`Colours.gender`). Gender is the
 * text colour; the word's state keeps its underline, so the two never share a channel. The line has
 * its own dark box in both panel themes, so one set serves both. Chosen so that each colour reaches
 * WCAG AA on that box at its default opacity over a white and a black picture, and so that the three
 * stay well apart (CIE Lab ΔE ≥ 40) for normal vision and simulated protanopia, deuteranopia and
 * tritanopia (Machado et al. 2009): sky blue, coral, lime rather than the usual blue, red, green,
 * whose red and green look alike to many colour-blind viewers. Checked in test/word-popup-theme.test.ts.
 */
export const LINE_GENDER_COLOURS: Record<LineGender, string> = { m: '#7accff', f: '#ffada4', n: '#dbf364' };

/** The class that colours a noun of this gender in the line, or undefined for other words and genders. */
export function genderClass(gender: string | undefined): string | undefined {
  return gender === 'm' || gender === 'f' || gender === 'n' ? `g-${gender}` : undefined;
}

// ------------------------------------------------------------------ contrast

/** An sRGB colour with alpha, from `#rgb`, `#rrggbb` or `rgb()`/`rgba()`. */
export function parseColour(value: string): [number, number, number, number] {
  const hex = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(value.trim());
  if (hex) {
    const s = hex[1]!.length === 3 ? [...hex[1]!].map((c) => c + c).join('') : hex[1]!;
    return [parseInt(s.slice(0, 2), 16), parseInt(s.slice(2, 4), 16), parseInt(s.slice(4, 6), 16), 1];
  }
  const fn = /^rgba?\(\s*([\d.]+)\s*,\s*([\d.]+)\s*,\s*([\d.]+)\s*(?:,\s*([\d.]+)\s*)?\)$/i.exec(value.trim());
  if (fn) return [Number(fn[1]), Number(fn[2]), Number(fn[3]), fn[4] === undefined ? 1 : Number(fn[4])];
  throw new Error(`not a colour: ${value}`);
}

/** `top` painted over an opaque `bottom`. */
export function over(top: string, bottom: string): string {
  const [r, g, b, a] = parseColour(top);
  const [R, G, B] = parseColour(bottom);
  const mix = (x: number, y: number) => Math.round(x * a + y * (1 - a));
  return `rgb(${mix(r, R)}, ${mix(g, G)}, ${mix(b, B)})`;
}

function luminance(colour: string): number {
  const [r, g, b] = parseColour(colour).slice(0, 3).map((v) => {
    const c = v / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  }) as [number, number, number];
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

/** WCAG contrast ratio between two opaque colours (1 to 21). */
export function contrastRatio(a: string, b: string): number {
  const [x, y] = [luminance(a), luminance(b)].sort((p, q) => q - p) as [number, number];
  return (x + 0.05) / (y + 0.05);
}
