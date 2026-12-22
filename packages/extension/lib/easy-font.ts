/**
 * W70 (UX-12): the bundled easy-to-read font, Atkinson Hyperlegible Next (Braille Institute, SIL Open Font
 * License; public/fonts, licence beside it): letters that are often mixed up look clearly different. 53 KB,
 * so it comes with the extension instead of being a download. It covers Latin letters; other scripts fall
 * through to the learner's own fonts.
 *
 * A web page may not load our files, and its own rules may forbid fonts: the background sends the bytes, and
 * the font is made from them (`FontFace`), only once the learner has chosen "Easier to read".
 */
import { browser } from 'wxt/browser';
import { callModule } from './modules/types.ts';

export const EASY_FAMILY = 'mitaii Easy Read';

/** The two halves, as the font's makers split it: a page without Polish or Turkish letters needs one. */
export const EASY_FILES = [
  { path: '/fonts/atkinson-next-latin.woff2', range: 'U+0000-00FF, U+0131, U+0152-0153, U+02BB-02BC, U+02C6, U+02DA, U+02DC, U+0304, U+0308, U+0329, U+2000-206F, U+20AC, U+2122, U+2191, U+2193, U+2212, U+2215, U+FEFF, U+FFFD' },
  { path: '/fonts/atkinson-next-latin-ext.woff2', range: 'U+0100-02BA, U+02BD-02C5, U+02C7-02CC, U+02CE-02D7, U+02DD-02FF, U+0304, U+0308, U+0329, U+1D00-1DBF, U+1E00-1E9F, U+1EF2-1EFF, U+2020, U+20A0-20AB, U+20AD-20C0, U+2113, U+2C60-2C7F, U+A720-A7FF' },
] as const;

/** In the background: the files' bytes, base64. */
export async function easyFontBytes(): Promise<string[]> {
  return Promise.all(
    EASY_FILES.map(async ({ path }) => {
      const bytes = new Uint8Array(await (await fetch(browser.runtime.getURL(path as never))).arrayBuffer());
      let text = '';
      for (let i = 0; i < bytes.length; i += 0x8000) text += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
      return btoa(text);
    }),
  );
}

let loading: Promise<boolean> | undefined;

/** The same font in another window's document (PLAT-14, the small window on top): a font belongs to one document. */
export async function easyFontIn(win: Window): Promise<void> {
  if (win === window || !(await loadEasyFont())) return;
  const files = await callModule<string[]>({ type: 'comfort:font' });
  const Face = (win as unknown as typeof globalThis).FontFace;
  for (const [i, base64] of files.entries()) {
    const face = new Face(EASY_FAMILY, Uint8Array.from(atob(base64), (c) => c.charCodeAt(0)).buffer as ArrayBuffer, { weight: '200 800', style: 'normal', display: 'swap', unicodeRange: EASY_FILES[i]!.range });
    win.document.fonts.add(await face.load());
  }
}

/** Makes the font usable in this page; `false` when it cannot be (the next font of the list shows then). */
export function loadEasyFont(): Promise<boolean> {
  loading ??= (async () => {
    if (typeof FontFace === 'undefined' || !document.fonts) return false;
    const files = await callModule<string[]>({ type: 'comfort:font' });
    await Promise.all(
      files.map(async (base64, i) => {
        const bytes = Uint8Array.from(atob(base64), (c) => c.charCodeAt(0));
        const face = new FontFace(EASY_FAMILY, bytes.buffer as ArrayBuffer, { weight: '200 800', style: 'normal', display: 'swap', unicodeRange: EASY_FILES[i]!.range });
        await face.load();
        document.fonts.add(face);
      }),
    );
    return true;
  })().catch(() => {
    loading = undefined; // the background was not there: asked again next time
    return false;
  });
  return loading;
}
