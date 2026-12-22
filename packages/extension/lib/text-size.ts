/**
 * W70 (UX-04): pages follow the text size set in the browser. The page styles are written in px, which is
 * easy to compare with a picture of a page, but px ignores that setting. The build turns every px *font size*
 * of a page's stylesheet into rem (16 px = 1 rem, the browser's default), so nothing changes until someone
 * asks for larger text, and then all of it grows. ui-sdk's own styles are in rem already. A page that sets its
 * own width (the popup) grows with its text; browsers show popups up to 800 px wide.
 *
 * Not for styles that go into other sites' pages (`?inline`: the overlay, the word panel): there rem would be
 * that site's size. Those have their own size settings.
 */
const PX = /(\d*\.?\d+)px\b/g;
const toRem = (value: string): string => value.replace(PX, (_, n: string) => `${Number((Number(n) / 16).toFixed(5))}rem`);

/** The stylesheet with its font sizes (`font-size`, the `font` shorthand) in rem. */
export function fontSizesInRem(css: string): string {
  return css
    .replace(/(^|[;{\s])(font(?:-size)?\s*:\s*)([^;}]+)/g, (_, before: string, name: string, value: string) => before + name + toRem(value))
    .replace(/((?:^|})\s*body\s*\{(?:[^}]*[;\s])?width\s*:\s*)(\d+px)(?=\s*[;}])/g, (_, before: string, width: string) => `${before}min(${toRem(width)}, 780px)`);
}

/** The Vite plugin that does it (wxt.config.ts). */
export function textSizePlugin() {
  return {
    name: 'mitaii:text-size',
    enforce: 'pre' as const,
    transform(code: string, id: string) {
      const [file = '', query = ''] = id.split('?');
      if (!file.endsWith('.css') || file.includes('/node_modules/') || /\b(inline|raw|url)\b/.test(query)) return undefined;
      const css = fontSizesInRem(code);
      return css === code ? undefined : { code: css, map: null };
    },
  };
}
