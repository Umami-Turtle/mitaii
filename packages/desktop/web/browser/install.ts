/**
 * Runs before anything else in every page of mitaii's own (an initialization script of the window,
 * src-tauri/src/windows.rs): puts the stand-in where the extension looks for the browser.
 */
import { invoke } from '@tauri-apps/api/core';
import { takeDrops } from './drops.ts';
import type { HostInfo } from './host.ts';
import { makeBrowser, type Manifest } from './runtime.ts';

declare const __MITAII_MANIFEST__: Manifest;
declare const __MITAII_MESSAGES__: Record<string, Record<string, { message: string }>>;

const w = globalThis as unknown as { __MITAII_HOST__?: HostInfo; browser?: unknown; mitaiiDesktop?: unknown };
const host = w.__MITAII_HOST__;

// The script also runs in frames and in `about:blank`; only a page of our own address gets it.
if (host && window === window.top && (location.origin === host.base || location.href.startsWith(`${host.base}/`))) {
  const made = makeBrowser({ host, manifest: __MITAII_MANIFEST__, messages: __MITAII_MESSAGES__, invoke: (command, args) => invoke(command, args) });
  w.browser = made.browser;
  globalThis.fetch = made.fetch;
  // The flag the pages read (packages/extension/lib/desktop.ts), and the native side's way in.
  w.mitaiiDesktop = { closed: made.closed, site: made.site, sites: host.sites ?? false, missingMedia: host.missingMedia };
  if (host.tab === 0) {
    // `load` comes after every script of the page has run.
    addEventListener('load', () => void made.started().catch((error) => console.error('[mitaii] the background did not start', error)));
  } else {
    addEventListener('keydown', made.onKey);
    if (host.os === 'linux') Object.assign(w.mitaiiDesktop as object, takeDrops((command) => invoke(command)));
    // A dropped file must not replace the page; the pages take the drops they want themselves.
    for (const type of ['dragover', 'drop'] as const)
      addEventListener(type, (e) => {
        if (!e.defaultPrevented && e.dataTransfer?.types.includes('Files')) e.preventDefault();
      });
  }
}
