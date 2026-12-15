import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { contrastRatio, DEFAULT_APPEARANCE, LINE_GENDER_COLOURS, over, PANEL_THEMES, panelThemeCss, parseColour, type PanelColours } from '../lib/overlay-appearance.ts';

const root = join(import.meta.dirname, '..');
const popupCss = readFileSync(join(root, 'lib/word-popup.css'), 'utf8');

/** WCAG 2.1 AA for normal text; the popup has 10–13 px labels, so every text colour must reach it. */
const AA = 4.5;
const TEXT: (keyof PanelColours)[] = ['ink', 'strong', 'soft', 'muted', 'accent', 'learning', 'known', 'masculine', 'feminine', 'neuter', 'bandCommon', 'bandRare', 'voice', 'ai'];
/** The brightest and darkest a video can be behind the popup. */
const PICTURES = { white: '#ffffff', black: '#000000' };

describe('popup themes (UX-02)', () => {
  it('reads both themes from one stylesheet of variables', () => {
    // No colour is written into the stylesheet itself: all come from the theme variables.
    const literal = popupCss.replace(/\/\*[\s\S]*?\*\//g, '').match(/#[0-9a-f]{3,8}\b|rgba?\(/gi);
    expect(literal).toBeNull();
    const used = new Set([...popupCss.matchAll(/var\((--wp-[a-z-]+)\)/g)].map((m) => m[1]));
    const css = panelThemeCss();
    for (const name of used) {
      // Defined in the dark block and again in the light one.
      expect(css.split(`${name}:`).length - 1, name).toBe(2);
    }
    expect(css).toContain(":host([data-theme='light']) .popup");
    expect(css).toContain(".popup[data-theme='light']");
  });

  it('defines the same variables in both themes', () => {
    expect(Object.keys(PANEL_THEMES.light).sort()).toEqual(Object.keys(PANEL_THEMES.dark).sort());
  });

  it('keeps a translucent backdrop that still hides most of the picture', () => {
    for (const theme of Object.values(PANEL_THEMES)) {
      const alpha = parseColour(theme.bg)[3];
      expect(alpha).toBeLessThan(1);
      expect(alpha).toBeGreaterThanOrEqual(0.9);
    }
  });

  for (const [name, theme] of Object.entries(PANEL_THEMES)) {
    for (const [picture, behind] of Object.entries(PICTURES)) {
      it(`has AA contrast for every text colour in the ${name} theme over a ${picture} picture`, () => {
        const backdrop = over(theme.bg, behind);
        const surfaces = {
          backdrop,
          raised: over(theme.raised, backdrop),
          ai: over(theme.aiBg, backdrop),
          active: over(theme.activeBg, backdrop),
        };
        const failures: string[] = [];
        for (const key of TEXT) {
          for (const [surface, colour] of Object.entries(surfaces)) {
            const ratio = contrastRatio(theme[key], colour);
            if (ratio < AA) failures.push(`${key} on ${surface}: ${ratio.toFixed(2)}`);
          }
        }
        expect(failures).toEqual([]);
      });
    }
  }

  it('computes contrast like WCAG does', () => {
    expect(contrastRatio('#000', '#fff')).toBeCloseTo(21, 5);
    expect(contrastRatio('#777777', '#ffffff')).toBeCloseTo(4.48, 2);
    expect(over('rgba(0, 0, 0, 0.5)', '#ffffff')).toBe('rgb(128, 128, 128)');
  });
});

describe('nouns coloured by gender in the line (LANG-23)', () => {
  const overlayCss = readFileSync(join(root, 'lib/overlay.css'), 'utf8');
  /** The line's own box at its default opacity, as the overlay draws it (`--mitaii-bg`). */
  const box = `rgba(8, 8, 8, ${DEFAULT_APPEARANCE.background})`;

  it('keeps the line on its own dark box in both panel themes', () => {
    // The light theme changes the panels only: the line's box and ink are the same in both.
    const light = /:host\(\[data-theme='light'\]\)\s*\{([^}]*)\}/.exec(overlayCss)![1]!;
    expect(light).not.toMatch(/--ink|--mitaii-bg/);
    for (const g of ['m', 'f', 'n']) expect(overlayCss).toContain(`.word.g-${g} { color: var(--g-${g}); }`);
  });

  for (const theme of Object.keys(PANEL_THEMES)) {
    for (const [picture, behind] of Object.entries(PICTURES)) {
      it(`has AA contrast for der, die and das over a ${picture} picture (${theme} panels)`, () => {
        const backdrop = over(box, behind);
        for (const [gender, colour] of Object.entries(LINE_GENDER_COLOURS)) {
          expect(contrastRatio(colour, backdrop), gender).toBeGreaterThanOrEqual(AA);
        }
      });
    }
  }

  it('keeps the three colours apart for the common kinds of colour blindness', () => {
    // Machado, Oliveira & Fernandes (2009), severity 1, applied to linear RGB; distance in CIE Lab (ΔE76).
    const SIMULATIONS: Record<string, number[][] | null> = {
      normal: null,
      protanopia: [[0.152286, 1.052583, -0.204868], [0.114503, 0.786281, 0.099216], [-0.003882, -0.048116, 1.051998]],
      deuteranopia: [[0.367322, 0.860646, -0.227968], [0.280085, 0.672501, 0.047413], [-0.01182, 0.04294, 0.968881]],
      tritanopia: [[1.255528, -0.076749, -0.178779], [-0.078411, 0.930809, 0.147602], [0.004733, 0.691367, 0.3039]],
    };
    const linear = (v: number) => (v / 255 <= 0.04045 ? v / 255 / 12.92 : ((v / 255 + 0.055) / 1.055) ** 2.4);
    const lab = (colour: string, m: number[][] | null): number[] => {
      const l = parseColour(colour).slice(0, 3).map(linear);
      const [r, g, b] = m ? m.map((row) => Math.min(1, Math.max(0, row[0]! * l[0]! + row[1]! * l[1]! + row[2]! * l[2]!))) : l;
      const f = (t: number) => (t > 0.008856 ? Math.cbrt(t) : 7.787 * t + 16 / 116);
      const x = f((r! * 0.4124 + g! * 0.3576 + b! * 0.1805) / 0.95047);
      const y = f(r! * 0.2126 + g! * 0.7152 + b! * 0.0722);
      const z = f((r! * 0.0193 + g! * 0.1192 + b! * 0.9505) / 1.08883);
      return [116 * y - 16, 500 * (x - y), 200 * (y - z)];
    };
    const colours = Object.values(LINE_GENDER_COLOURS);
    for (const [vision, m] of Object.entries(SIMULATIONS)) {
      const labs = colours.map((c) => lab(c, m));
      for (let i = 0; i < labs.length; i++) {
        for (let j = i + 1; j < labs.length; j++) {
          const distance = Math.hypot(...labs[i]!.map((v, k) => v - labs[j]![k]!));
          expect(distance, `${vision}: ${colours[i]} and ${colours[j]}`).toBeGreaterThanOrEqual(40);
        }
      }
    }
  });
});

describe('extension pages follow light and dark (UX-02)', () => {
  const pages = ['options', 'review', 'popup', 'subtitles'];

  it('load ui-sdk’s theme-aware stylesheet and mitaii’s colour-scheme setting', () => {
    expect(readFileSync(join(root, 'ui/global.css'), 'utf8')).toMatch(/color-scheme:\s*light dark/);
    for (const page of pages) {
      const main = readFileSync(join(root, 'entrypoints', page, 'main.tsx'), 'utf8');
      expect(main, page).toContain("import '../../ui/global.css'");
      expect(main, page).toContain("import '@ui-sdk/core/web.css'");
    }
  });

  it('write no fixed colours outside a theme variable', () => {
    const files = pages.flatMap((page) => {
      const dir = join(root, 'entrypoints', page);
      return readdirSync(dir, { recursive: true, encoding: 'utf8' })
        .filter((f) => f.endsWith('.css'))
        .map((f) => join(dir, f));
    });
    expect(files.length).toBeGreaterThan(3);
    for (const file of files) {
      const css = readFileSync(file, 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
      // A literal colour may only be the fallback of a var(): var(--ui-destructive, #d33).
      const bare = css.replace(/var\([^()]*\)/g, '').match(/#[0-9a-f]{3,8}\b|rgba?\([^)]*\)/gi);
      expect(bare, file).toBeNull();
    }
  });

  it('tell the browser before the stylesheet loads, so a dark page does not flash white', () => {
    for (const page of pages) {
      const html = readFileSync(join(root, 'entrypoints', page, 'index.html'), 'utf8');
      expect(html, page).toMatch(/<meta name="color-scheme" content="light dark"/);
    }
  });
});
