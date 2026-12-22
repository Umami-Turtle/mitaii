import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vite';

const web = fileURLToPath(new URL('./web/', import.meta.url));

/**
 * The app's own pages, and the background page around the extension's background script. They import from `packages/extension`, so they are built the way its Firefox pages are.
 */
export default defineConfig({
  root: web,
  base: '/',
  logLevel: 'error',
  define: {
    'import.meta.env.BROWSER': '"firefox"',
    'import.meta.env.FIREFOX': 'true',
    'import.meta.env.CHROME': 'false',
    'import.meta.env.MANIFEST_VERSION': '3',
    __MITAII_OPENSUBTITLES_KEY__: '""',
  },
  build: {
    assetsDir: 'desktop/assets',
    emptyOutDir: true,
    target: 'safari18.4',
    modulePreload: { polyfill: false },
    rollupOptions: { input: { start: `${web}start.html`, lookup: `${web}lookup.html`, anywhere: `${web}anywhere.html`, screen: `${web}screen.html`, background: `${web}desktop/background.html` } },
  },
});
