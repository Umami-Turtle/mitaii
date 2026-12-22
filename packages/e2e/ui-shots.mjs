// Screenshots of the toolbar popup and of Settings → Computer voices (W28), for looking at the layout
// by eye, plus a check that nothing in the popup is wider than the popup.
//
// The build is a store-style build (MITAII_STORE_BUILD=1: no language pack bundled), so the popup
// shows “the dictionary is not downloaded yet” with its Download button, as a new learner sees it.
//
// - popup: the popup page in a background tab next to a web page (so it shows the site section),
//   for German, Japanese and Chinese, with English and German interface texts. Fails when an element
//   reaches past the popup's width or its text is cut.
// - voices: Settings → Dictionaries → Computer voices with downloaded voices seeded into its
//   database (no 400 MB download): Japanese with Supertonic in use; German with Thorsten in use and
//   Supertonic's shared files there too (downloaded, its terms not yet accepted for German); Chinese
//   not downloaded. Light and dark, English and German.
// The welcome page of this build downloads the German dictionary by itself, so the popup's
// “not downloaded yet” is seen with Japanese and Chinese.
//
//   node ui-shots.mjs <chromium|firefox> [--shots dir] [--only popup,voices] [--no-build]
//
// Screenshots go to --shots (default: $TMPDIR/mitaii-ui-shots), named ui-shots-<browser>-<what>.png.
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';
import fs from 'node:fs';
import { setUp, sleep } from './lib/harness.mjs';
import { clipShot, OVERFLOW } from './lib/popup-shots.mjs';

// A hidden Chromium window (Hyprland special workspace) sometimes never delivers a screenshot with the GPU
// on (seen 2026-12-15: every capture hung); software drawing always does. It only changes how pixels are drawn.
process.env.E2E_NO_GPU ??= '1';

const h = await setUp('ui-shots.mjs', { env: { MITAII_STORE_BUILD: '1' } });
h.shots ??= path.join(process.env.TMPDIR ?? os.tmpdir(), 'mitaii-ui-shots');
const problems = [];

const setStorage = (items) => h.inExtension(async (items) => {
  const api = globalThis.browser ?? chrome;
  const next = { ...items };
  if (items.settings) next.settings = { ...(await api.storage.local.get('settings')).settings, ...items.settings };
  await api.storage.local.set(next);
  return 1;
}, items);

try {
  // The welcome page stays open: Firefox has dropped the background helper tab, which is reopened from it.
  const origin = await h.extensionOrigin();

  if (h.wants('popup')) {
    h.step = 'popup';
    await h.open(`${h.site.origin}/plain.html`);
    for (const [ui, lang] of [['en', 'de'], ['de', 'de'], ['en', 'ja'], ['de', 'ja'], ['en', 'zh'], ['de', 'zh']]) {
      await setStorage({ interfaceLanguage: ui, settings: { targetLang: lang } });
      // A background tab, so the web page stays the active one and the popup shows its site section.
      await h.inExtension(async (url) => { await (globalThis.browser ?? chrome).tabs.create({ url, active: false }); return 1; }, `${origin}/popup.html?${ui}-${lang}`);
      const page = `/popup.html?${ui}-${lang}`;
      await h.until(() => h.evaluate(page, () => (document.querySelector('.popup[data-loaded]') ? 1 : null)), `the popup did not draw (${ui}, ${lang})`);
      // The dictionary downloads by itself: its notice is there while it does, and gone once it is ready.
      await sleep(400);
      const status = await h.evaluate(page, () => document.querySelector('.pack-status')?.innerText.replace(/\n+/g, ' | ') ?? 'dictionary ready');
      const measured = await h.evaluate(page, OVERFLOW);
      await clipShot(h, page, `popup-${ui}-${lang}`, measured.width + 20);
      if (measured.out.length || measured.scroll > measured.width + 1) problems.push(`popup ${ui}/${lang}: page ${measured.scroll} px wide for ${measured.width}; ${measured.out.join('; ')}`);
      h.say(`popup ${ui} ${lang}`, `${status}; ${measured.out.length ? `${measured.out.length} overflowing` : 'nothing overflows'}`);
      await h.evaluate(page, async () => { const api = globalThis.browser ?? chrome; const tab = await api.tabs.getCurrent(); await api.tabs.remove(tab.id); return 1; }).catch(() => {});
      await sleep(300);
    }
  }

  if (h.wants('voices')) {
    h.step = 'voices';
    // The background opens the voices database (and upgrades it) on its first status.
    await h.message({ type: 'tts:status' });
    await setStorage({ interfaceLanguage: 'en', ttsTerms: { 'ja-supertonic3-f1-1': 1 } });
    await h.inExtension(async () => {
      const db = await new Promise((res, rej) => { const r = indexedDB.open('mitaii-voices'); r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });
      const tx = db.transaction(['downloaded', 'voices'], 'readwrite');
      const put = (lang, id, bytes, use) => {
        const record = { lang, id, bytes, installedAt: Date.now() };
        tx.objectStore('downloaded').put({ ...record, files: [{ role: 'model', sha256: `${id}-fake`, size: bytes }] });
        if (use) tx.objectStore('voices').put(record);
      };
      put('de', 'de-thorsten-medium-1', 63228439, true);
      put('de', 'de-supertonic3-f1-1', 398653248, false);
      put('ja', 'ja-supertonic3-f1-1', 398653248, true);
      await new Promise((res, rej) => { tx.oncomplete = res; tx.onerror = () => rej(tx.error); });
      db.close();
      return 1;
    });
    const shoot = async (ui, scheme) => {
      await setStorage({ interfaceLanguage: ui });
      await h.open(`${origin}/options.html?${ui}-${scheme}#dictionaries`);
      const page = `/options.html?${ui}-${scheme}`;
      await h.until(() => h.evaluate(page, () => (document.querySelectorAll('.voice-item').length ? 1 : null)), 'no voice rows in Settings');
      // The build turns light-dark() into variables only a stylesheet sets (lightningcss): set those too.
      await h.evaluate(page, (scheme) => {
        const style = document.createElement('style');
        style.textContent = `html:root { color-scheme: ${scheme}; --lightningcss-light: ${scheme === 'light' ? 'initial' : ' '}; --lightningcss-dark: ${scheme === 'dark' ? 'initial' : ' '}; }`;
        document.head.append(style);
        document.querySelector('.voices-settings').scrollIntoView();
        return 1;
      }, scheme);
      await sleep(400);
      await h.shot(page, `voices-${ui}-${scheme}-1`);
      await h.evaluate(page, () => { document.querySelector('.voice-language:last-child').scrollIntoView({ block: 'end' }); return 1; });
      await sleep(300);
      await h.shot(page, `voices-${ui}-${scheme}-2`);
      const rows = await h.evaluate(page, () => [...document.querySelectorAll('.voice-item')].map((li) => `${li.querySelector('.voice-name').textContent}: ${li.dataset.state}`));
      return rows;
    };
    const rows = await shoot('en', 'light');
    assert.ok(rows.includes('Thorsten: inUse') && rows.includes('Supertonic 3 (F1): downloaded'), `unexpected states: ${rows}`);
    h.say('voices en light', rows.join(', '));
    await shoot('en', 'dark');
    h.say('voices en dark');
    await shoot('de', 'light');
    h.say('voices de light');
    await shoot('de', 'dark');
    h.say('voices de dark');
  }

  if (problems.length) throw new Error(`layout problems:\n${problems.join('\n')}`);
  console.log(`\nui-shots (${h.b.version}): ${h.results.join(', ')}. Screenshots in ${h.shots}`);
} catch (error) {
  console.error(`\n✗ ${h.step}: ${error.message}`);
  process.exitCode = 1;
} finally {
  await h.b.close();
  h.site.close?.();
}
