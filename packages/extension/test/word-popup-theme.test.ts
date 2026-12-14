import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { contrastRatio, over, PANEL_THEMES, panelThemeCss, parseColour, type PanelColours } from '../lib/overlay-appearance.ts';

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
