// What the data and media checks share: building the test extension, starting the site and a
// browser, waiting, opening pages, running code in extension pages, setting files on inputs and
// catching downloads.
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import { launchChromium, launchFirefox } from './browsers.mjs';
import { buildExtension } from './build.mjs';
import { startSite } from './site.mjs';

export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const EXTENSION = fileURLToPath(new URL('../../extension/', import.meta.url));

/**
 * Parses `<chromium|firefox> [--shots dir] [--visible] [--only a,b]` and starts everything.
 * `launch` goes to the browser launcher (e.g. `{ drm: true, extensions: [...] }`). `sitePort` moves the
 * local site off 8765 (wave10-mining.mjs: a fake AnkiConnect needs that port).
 */
export async function setUp(script, { env = {}, launch = {}, sitePort } = {}) {
  const args = process.argv.slice(2);
  const flag = (name, fallback) => { const i = args.indexOf(`--${name}`); return i < 0 ? fallback : args[i + 1]; };
  const browserName = args[0];
  if (!['chromium', 'firefox'].includes(browserName)) { console.error(`usage: node ${script} <chromium|firefox> [--shots dir] [--visible] [--only step,step] [--no-build]`); process.exit(2); }
  if (!args.includes('--no-build')) {
    try {
      buildExtension(browserName, env);
    } catch (error) {
      console.error(error.message);
      process.exit(1);
    }
  }
  const site = await startSite(sitePort);
  const b = await (browserName === 'firefox' ? launchFirefox : launchChromium)({ hidden: !args.includes('--visible'), ...launch });
  console.log(`${b.version}, local site ${site.origin}`);
  const shots = flag('shots');
  const only = flag('only')?.split(',');
  const h = new Harness(b, site, browserName, script.replace(/\.mjs$/, ''), shots);
  h.only = only;
  return h;
}

export class Harness {
  constructor(b, site, browserName, prefix, shots) {
    Object.assign(this, { b, site, browserName, prefix, shots });
    this.step = 'start';
    this.results = [];
  }

  say(name, detail = '') { this.step = name; this.results.push(name); console.log(`✓ ${name}${detail ? `: ${detail}` : ''}`); }
  note(text) { console.log(`  ${text}`); }
  /** A check the run could not make, said plainly so a pass is never mistaken for it. */
  skip(name, why) { this.results.push(`${name} (not checked)`); console.log(`– ${name}: NOT CHECKED in this run: ${why}`); }
  wants(step) { return !this.only || this.only.includes(step); }

  async shot(tab, name) {
    if (!this.shots) return;
    fs.mkdirSync(this.shots, { recursive: true });
    await this.b.screenshot(tab, `${this.shots}/${this.prefix}-${this.browserName}-${name}.png`).catch((e) => console.log(`  (no screenshot ${name}: ${e.message})`));
  }

  /** Repeats `check` until it returns something truthy without an `error` field. */
  async until(check, what, seconds = 30) {
    let last;
    for (let i = 0; i < seconds * 2; i++) {
      last = await check().catch((e) => ({ error: e.message }));
      if (last && last.error == null) return last; // an empty message is an error too (a page still blank)
      await sleep(500);
    }
    throw new Error(`${what} (last: ${JSON.stringify(last)?.slice(0, 600)})`);
  }

  /** Loads a URL in the driver's tab and waits for it. */
  async open(url) {
    await this.b.goto(url);
    const part = url.replace(/^[a-z-]+:\/\/[^/]+/, '').replace(/[?#].*/, '');
    await this.until(async () => (await this.b.tabs()).some((u) => u.includes(part)) && (await this.b.evaluate(part, () => document.readyState === 'complete')), `${url} did not load`);
    await sleep(300);
  }

  evaluate(page, fn, arg) { return this.b.evaluate(page, fn, arg); }

  /**
   * The extension's origin, from the welcome page it opens on install. Also opens a helper
   * extension page in a background tab (`options.html?e2e-helper`), where `inExtension` runs, so
   * storage and the database stay reachable while the driver's tab shows a web page.
   */
  async extensionOrigin() {
    if (this.origin) return this.origin;
    const welcome = await this.until(async () => (await this.b.tabs()).find((u) => u.includes('/onboarding.html')), 'the welcome page did not open on install', 30);
    this.origin = welcome.slice(0, welcome.indexOf('/onboarding.html'));
    await this.until(() => this.b.evaluate('/onboarding.html', () => document.readyState === 'complete' || null), 'the welcome page did not load');
    await this.b.evaluate('/onboarding.html', async (url) => { await (globalThis.browser ?? chrome).tabs.create({ url, active: false }); return 1; }, `${this.origin}/options.html?e2e-helper`);
    await this.until(async () => ((await this.b.tabs()).some((u) => u.includes('e2e-helper')) && (await this.b.evaluate('e2e-helper', () => document.readyState === 'complete' || null))), 'the helper extension page did not open');
    return this.origin;
  }

  /** Closes the welcome page the extension opened on install, so the driver's own visits to it are the only ones. */
  async closeWelcome() {
    await this.extensionOrigin();
    for (let i = 0; i < 3 && (await this.b.tabs()).some((u) => u.includes('/onboarding.html')); i++) {
      await this.b.evaluate('/onboarding.html', async () => { const api = globalThis.browser ?? chrome; const tab = await api.tabs.getCurrent(); await api.tabs.remove(tab.id); return 1; }).catch(() => {});
      await sleep(400);
    }
    // Closing it can bring the helper to the front; Firefox's driver would then load pages over the helper.
    await this.inExtension(async () => {
      const api = globalThis.browser ?? chrome;
      const web = (await api.tabs.query({ currentWindow: true })).find((t) => !t.url?.includes('e2e-helper'));
      if (web) await api.tabs.update(web.id, { active: true });
      return 1;
    });
    await sleep(200);
  }

  /** Runs `fn` in the helper extension page (see `extensionOrigin`). */
  async inExtension(fn, arg) {
    await this.extensionOrigin();
    if (!(await this.b.tabs()).some((u) => u.includes('e2e-helper'))) {
      // Firefox has been seen to drop the background helper tab (W26, packs.mjs): open it again from
      // any extension page and say so.
      const page = (await this.b.tabs()).find((u) => u.startsWith(this.origin));
      if (!page) throw new Error(`no extension page to reopen the helper from; tabs: ${JSON.stringify(await this.b.tabs())}`);
      console.log(`  (the helper tab was gone; reopened it; tabs: ${JSON.stringify(await this.b.tabs())})`);
      await this.b.evaluate(page, async (url) => { await (globalThis.browser ?? chrome).tabs.create({ url, active: false }); return 1; }, `${this.origin}/options.html?e2e-helper`);
      await this.until(async () => ((await this.b.tabs()).some((u) => u.includes('e2e-helper')) && (await this.b.evaluate('e2e-helper', () => document.readyState === 'complete' || null))), 'the helper extension page did not open again');
    }
    return this.b.evaluate('e2e-helper', fn, arg);
  }

  /** Sends a message to the background from an extension page and returns its `value`. */
  message(message) {
    return this.inExtension(async (m) => {
      const reply = await (globalThis.browser ?? chrome).runtime.sendMessage(m);
      if (!reply?.ok) throw new Error(reply?.error ?? 'no reply');
      return reply.value ?? null;
    }, message);
  }

  /** Every record of a store of the learner's database (`mitaii`), read from an extension page. */
  records(store) {
    return this.inExtension(async (store) => {
      const db = await new Promise((res, rej) => { const r = indexedDB.open('mitaii'); r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });
      try {
        return await new Promise((res, rej) => { const r = db.transaction(store).objectStore(store).getAll(); r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });
      } finally { db.close(); }
    }, store);
  }
}

/**
 * Page-side: puts a file (fetched from `url`, which the site serves) on the file input matching
 * `selector`, as a learner choosing it would. Runs inside the page.
 */
export const PUT_FILE = async ([selector, url, name]) => {
  const bytes = new Uint8Array(await (await fetch(url)).arrayBuffer());
  const input = document.querySelector(selector);
  if (!input) throw new Error(`no file input ${selector}`);
  const dt = new DataTransfer();
  dt.items.add(new File([bytes], name));
  input.files = dt.files;
  input.dispatchEvent(new Event('input', { bubbles: true }));
  input.dispatchEvent(new Event('change', { bubbles: true }));
  return bytes.length;
};

/** Page-side: from now on, a download the page starts (a link click) is kept in `window.__downloads` as base64. */
export const CATCH_DOWNLOADS = () => {
  if (window.__downloads) return 1;
  window.__downloads = [];
  const click = HTMLAnchorElement.prototype.click;
  HTMLAnchorElement.prototype.click = function () {
    if (!this.download) return click.call(this);
    const name = this.download;
    const entry = { name, done: false };
    window.__downloads.push(entry);
    fetch(this.href).then((r) => r.arrayBuffer()).then((buffer) => {
      const bytes = new Uint8Array(buffer);
      let s = '';
      for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
      Object.assign(entry, { size: bytes.length, base64: btoa(s), done: true });
    });
  };
  return 1;
};

/** Page-side: clicks the ui-sdk button (or any element) whose text matches `pattern`, inside `scope`. */
export const CLICK = ([pattern, scope = 'body', selector = '[data-slot="button"], button']) => {
  const re = new RegExp(pattern);
  const root = document.querySelector(scope);
  const button = [...(root?.querySelectorAll(selector) ?? [])].find((x) => re.test(x.textContent) || re.test(x.getAttribute('aria-label') ?? ''));
  if (!button) throw new Error(`no button /${pattern}/ in ${scope}`);
  if (button.disabled || button.getAttribute('aria-disabled') === 'true') throw new Error(`button /${pattern}/ is disabled`);
  button.click();
  return button.textContent;
};
