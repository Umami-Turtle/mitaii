import { describe, expect, it } from 'vitest';
import { fontSizesInRem, textSizePlugin } from '../lib/text-size.ts';

describe('text follows the browser\'s text size (UX-04)', () => {
  it('turns font sizes into rem and leaves other lengths', () => {
    expect(fontSizesInRem('.a { font-size: 13px; width: 200px; }\n.b{font-size:clamp(26px, 4vw, 34px)}')).toBe('.a { font-size: 0.8125rem; width: 200px; }\n.b{font-size:clamp(1.625rem, 4vw, 2.125rem)}');
    expect(fontSizesInRem('.c { font: 600 10px/16px system-ui; --x-font-size: 9px }')).toBe('.c { font: 600 0.625rem/1rem system-ui; --x-font-size: 9px }');
    expect(fontSizesInRem('.d { font-size: var(--r-size, 20px); font: inherit; font-size: 0.9em }')).toBe('.d { font-size: var(--r-size, 1.25rem); font: inherit; font-size: 0.9em }');
  });

  it('lets a page with a width of its own grow with its text', () => {
    expect(fontSizesInRem('body { width: 340px; }\n.a { width: 340px }')).toBe('body { width: min(21.25rem, 780px); }\n.a { width: 340px }');
    expect(fontSizesInRem('body { margin: 0; max-width: 340px }')).toBe('body { margin: 0; max-width: 340px }');
  });

  it('leaves styles for other sites and packages alone', () => {
    const run = (id: string) => textSizePlugin().transform('a { font-size: 16px }', id);
    expect(run('/x/entrypoints/review/review.css')).toEqual({ code: 'a { font-size: 1rem }', map: null });
    expect(run('/x/lib/word-popup.css?inline')).toBeUndefined();
    expect(run('/x/node_modules/@ui-sdk/core/dist/web.css')).toBeUndefined();
    expect(run('/x/lib/overlay.ts')).toBeUndefined();
  });
});
