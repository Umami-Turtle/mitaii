import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { defineConfig } from 'wxt';
import { textSizePlugin } from './lib/text-size.ts'; // W70 (UX-04)
import { oneLibarchive } from './lib/one-wasm.ts'; // W71 (ACQ-28)

/**
 * Development keys from the repository's `.env.local` (git-ignored; see `.env.example`), then the
 * environment. Only OPENSUBTITLES_API_KEY goes into the build: it is mitaii's application key, meant
 * to ship. The SubDL and Jimaku keys are personal and only used by the end-to-end tests.
 */
function localEnv(): Record<string, string | undefined> {
  const file = fileURLToPath(new URL('../../.env.local', import.meta.url));
  const fromFile = existsSync(file)
    ? Object.fromEntries(
        readFileSync(file, 'utf8')
          .split('\n')
          .map((line) => line.trim())
          .filter((line) => line && !line.startsWith('#') && line.includes('='))
          .map((line) => [line.slice(0, line.indexOf('=')).trim(), line.slice(line.indexOf('=') + 1).trim().replace(/^(["'])(.*)\1$/, '$2')]),
      )
    : {};
  return { ...fromFile, ...process.env };
}
const env = localEnv();

export default defineConfig({
  // Manifest V3 everywhere. WXT would build Firefox as V2 by default, and V2
  // has no page-world ("MAIN") content scripts, which the YouTube caption hook
  // needs. Firefox supports them in V3 from version 128.
  manifestVersion: 3,
  // The browser checks build into a folder of their own (packages/e2e/lib/build.mjs).
  outDir: process.env.MITAII_OUT_DIR ?? '.output',
  modules: ['@wxt-dev/module-react'],
  manifest: ({ browser }) => ({
    // Name and description come from public/_locales (written from lib/i18n by
    // lib/i18n/write-manifest-locales.ts), so the stores can show them translated.
    name: '__MSG_extName__',
    description: '__MSG_extDescription__',
    default_locale: 'en',
    // `scripting`, `activeTab` and `alarms` show no install warning. Other sites are granted one at
    // a time from the toolbar popup (optional_host_permissions), never at install.
    // declarativeNetRequestWithHostAccess: names mitaii to subtitle sources (lib/sources/search.ts).
    permissions: [
      'storage',
      'unlimitedStorage',
      'scripting',
      'activeTab',
      'declarativeNetRequestWithHostAccess',
      'alarms',
      // W52 (READ-20): "Read selection in mitaii" and "Open this page in mitaii's reader" (Firefox: `menus`).
      'contextMenus',
      ...(browser === 'firefox' ? [] : ['offscreen']),
      // packages/e2e/wave14-bridge.mjs cannot click the prompt for the desktop app either.
      ...(process.env.WXT_E2E_NATIVE ? ['nativeMessaging'] : []),
      // packages/e2e/voices.mjs records a tab's sound next to the voice: it cannot click the popup's prompt.
      ...(browser !== 'firefox' && process.env.WXT_E2E_VOICES ? ['tabCapture'] : []),
    ],
    // The any-site test (packages/e2e/sites.mjs) cannot click a permission prompt, so its
    // build is granted its local test hosts upfront.
    host_permissions: [
      '*://*.youtube.com/*',
      ...(process.env.WXT_E2E_HOSTS
        ? ['*://127.0.0.1/*', '*://localhost/*', 'https://api.gestdown.info/*', 'https://*.opensubtitles.com/*', 'https://*.opensubtitles.org/*', 'https://api.subdl.com/*', 'https://dl.subdl.com/*', 'https://jimaku.cc/*', 'https://api.anthropic.com/*']
        : []),
      // The built-in voices check (packages/e2e/voices.mjs): the voice hosts granted upfront.
      ...(process.env.WXT_E2E_VOICES ? ['https://huggingface.co/*', 'https://*.hf.co/*'] : []),
      // Probing real sites: every host granted upfront, as "All sites" in the popup would.
      ...(process.env.WXT_E2E_ALL_SITES ? ['*://*/*'] : []),
    ],
    optional_host_permissions: ['*://*/*'],
    // Chromium: the sound of protected videos is recorded from the tab (lib/capture/tab-audio.ts),
    // asked for from the toolbar popup when wanted; `offscreen` shows no install warning.
    // W84 (PLAT-05): `nativeMessaging` reaches the mitaii app on this computer, asked for when the learner chooses it.
    // Not in Chromium's store build yet: the app answers only extension ids it knows (`CHROMIUM_IDS` in
    // packages/desktop/src-tauri/src/bridge.rs), and the store's id is not among them. Settings then leaves the app out.
    optional_permissions: [...(process.env.WXT_E2E_NATIVE || (browser !== 'firefox' && process.env.MITAII_STORE_BUILD) ? [] : ['nativeMessaging']), ...(browser !== 'firefox' && !process.env.WXT_E2E_VOICES ? ['tabCapture'] : [])],
    commands: {
      'open-reviews': {
        suggested_key: { default: 'Alt+Shift+R' },
        description: 'Open flashcard reviews',
      },
      // W56 (LANG-12): the next of the learner's languages.
      'switch-language': {
        suggested_key: { default: 'Alt+Shift+L' },
        description: 'Switch to the next of your languages',
      },
      // Chromium: recording a tab's sound may start from a shortcut as well as the toolbar (not from
      // a click in the page). Firefox cannot record a tab's sound at all.
      ...(browser !== 'firefox' && {
        'record-tab-sound': {
          suggested_key: { default: 'Alt+Shift+A' },
          description: "Record this tab's sound, or stop recording it",
        },
      }),
    },
    // The engine is WebAssembly.
    content_security_policy: {
      extension_pages: "script-src 'self' 'wasm-unsafe-eval'; object-src 'self'",
    },
    ...(browser === 'firefox' && {
      browser_specific_settings: {
        gecko: {
          // Firefox keys an extension's storage to this id: changing it after
          // a public release would orphan every user's data.
          // (mitaii@mitaii.app belonged to a deleted AMO entry: AMO never takes a deleted id again.)
          id: 'mitaii@umami-turtle.github.io',
          // data_collection_permissions needs Firefox 140 (142 on Android): addons-linter warns below that.
          strict_min_version: '142.0',
          // Nothing leaves the browser unless the learner searches subtitle
          // sites: that sends a title (read from the page, or typed) to them,
          // asked for at the first search (lib/sources/consent.ts).
          // W74 (DATA-04): sync sends the learner's data to a place they name themselves, asked for when it
          // is set up (lib/sync/ui/consent.ts).
          // The test build cannot click the consent prompt, so it is given at install.
          data_collection_permissions: process.env.WXT_E2E_HOSTS ? { required: ['websiteContent', 'searchTerms', 'browsingActivity', 'authenticationInfo'] } : { required: ['none'], optional: ['websiteContent', 'searchTerms', 'browsingActivity', 'authenticationInfo'] },
        },
        // W70 (MOB-04): no `gecko_android` until mitaii has run on a real phone: with it, addons.mozilla.org offers
        // the add-on on Android and locks that choice; without it, the upload form has a box to tick.
      },
    }),
  }),
  vite: () => ({
    plugins: [textSizePlugin(), oneLibarchive()],
    worker: { plugins: () => [oneLibarchive()] }, // the manga page unpacks in a worker
    // W74 (DATA-12): `storage.local` shows each profile its own keys (lib/profiles/browser.ts).
    resolve: { alias: [{ find: /^wxt\/browser$/, replacement: fileURLToPath(new URL('./lib/profiles/browser.ts', import.meta.url)) }] },
    define: { __MITAII_OPENSUBTITLES_KEY__: JSON.stringify(env.OPENSUBTITLES_API_KEY ?? '') },
  }),
  hooks: {
    // Ship the Rust engine as a file of its own: bundled into the background
    // script it would be inlined as base64 and parsed as JavaScript.
    'build:publicAssets'(_wxt, files) {
      // Store builds leave the language packs out: they are downloaded on first use (lib/packs/).
      if (process.env.MITAII_STORE_BUILD) files.splice(0, files.length, ...files.filter((f) => !f.relativeDest.replace(/^\/+/, '').startsWith('packs/')));
      files.push({
        absoluteSrc: fileURLToPath(new URL('../engine/pkg/mitaii_wasm_bg.wasm', import.meta.url)),
        relativeDest: 'engine.wasm',
      });
      // W50 (SRS-02): the FSRS optimiser, loaded only by the page that fits the learner's reviews.
      files.push({
        absoluteSrc: fileURLToPath(new URL('../engine/pkg/optimise/mitaii_optimise_bg.wasm', import.meta.url)),
        relativeDest: 'optimise.wasm',
      });
      // W71 (ACQ-28): RAR and 7-Zip archives of subtitles, read in the background when one comes.
      files.push({
        absoluteSrc: fileURLToPath(new URL('./node_modules/libarchive.js/src/webworker/wasm-gen/libarchive.wasm', import.meta.url)),
        relativeDest: 'libarchive.wasm',
      });
    },
  },
});
