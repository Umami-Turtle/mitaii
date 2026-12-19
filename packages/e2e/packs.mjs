// Language packs downloaded from the published release, in a build with no packs bundled (as
// the store build is): install German from the packs repository's index, check every file was
// unpacked and verified, then look words up with it.
//
// Steps (all by default; `--only` picks):
// - welcome (ONB-01, LANG-02): the first-run path of a store install. The welcome page says German
//   and Japanese have Basic support until their dictionary is downloaded; Next opens the Downloads
//   step, which downloads the dictionary by itself without asking for any permission (the build has
//   no GitHub host: packs come from GitHub Pages); Next and Start the check start the check; German
//   then reads as Full support.
// - install: the same download asked for by message (when `welcome` is not run).
// - lookup: words looked up with the downloaded pack.
// - auto (W43): a language used without its dictionary downloads it in the background (no button,
//   no permission).
// - remove (UX-03): Settings → Dictionaries, Remove German by keyboard: the pack goes, the row offers
//   Download again and has the focus, and the removal is said in a status line.
//
//   node packs.mjs <chromium|firefox> [--only welcome,lookup,remove,auto]
import assert from 'node:assert/strict';
import { CLICK, setUp, sleep } from './lib/harness.mjs';
import { press } from './lib/keys.mjs';

// No host is granted for the packs: they come from GitHub Pages, which allows cross-origin downloads.
const h = await setUp('packs.mjs', { env: { MITAII_STORE_BUILD: '1' } });
const { b, site } = h;
try {
  h.step = 'before';
  await h.extensionOrigin();
  const before = await h.message({ type: 'packs:info', lang: 'de' });
  assert.ok(before?.latest, `the published index was not read: ${JSON.stringify(before).slice(0, 300)}`);
  assert.notEqual(before.source, 'bundled', 'this build should have no bundled packs');
  h.say('before', `index read: German ${before.latest}, ${(before.downloadSize / 1e6).toFixed(1)} MB to download; source now: ${before.source}`);

  const origin = await h.extensionOrigin();
  const tier = (page) => h.until(() => b.evaluate(page, () => { const n = document.querySelector('.tier-note'); return n?.dataset.tier ? { tier: n.dataset.tier, text: n.textContent } : null; }), `no tier sentence on ${page}`, 20);
  const installed = () => h.until(async () => {
    const i = await h.message({ type: 'packs:info', lang: 'de' });
    if (i?.install?.error) throw new Error(i.install.error);
    return i?.source === 'installed' && i.version ? i : { error: `${i?.source} ${i?.install?.state} ${i?.install?.received}/${i?.install?.total}` };
  }, 'the German pack did not install', 300).catch(async (e) => { throw new Error(`${e.message}; tabs: ${JSON.stringify(await b.tabs())}`); });

  if (h.wants('welcome')) {
    // ---- LANG-02 in a store build: no pack yet, so Basic support until the download
    h.step = 'welcome tiers';
    await h.closeWelcome();
    await h.open(`${origin}/onboarding.html?lang=ja`);
    const ja = await tier('/onboarding.html?lang=ja');
    await h.open(`${origin}/onboarding.html?lang=de`);
    const de = await tier('/onboarding.html?lang=de');
    assert.equal(de.tier, 'basic', `German without its pack: ${JSON.stringify(de)}`);
    assert.match(de.text, /Full support once its dictionary is downloaded/, `German without its pack: ${de.text}`);
    h.say('welcome tiers', `German: ${de.tier} “${de.text}”; Japanese: ${ja.tier}`);
    await h.shot('/onboarding.html', 'welcome-basic');

    // ---- ONB-01: the welcome page's Downloads step fetches the dictionary by itself, with no
    // permission prompt (the packs come from GitHub Pages, which allows cross-origin downloads, and
    // this build is granted no GitHub host), then Next and Start the check.
    h.step = 'welcome download';
    await b.evaluate('/onboarding.html', () => {
      const api = globalThis.browser ?? globalThis.chrome;
      const request = api.permissions.request.bind(api.permissions);
      window.__asked = [];
      api.permissions.request = (p) => (window.__asked.push(p), request(p));
      return 1;
    });
    const granted = await h.inExtension(async () => (await (globalThis.browser ?? chrome).permissions.getAll()).origins);
    assert.ok(!granted.some((o) => /github/.test(o)), `this build should have no GitHub host: ${granted}`);
    const started = Date.now();
    await b.evaluate('/onboarding.html', CLICK, ['^Next$']);
    const progress = [];
    await h.until(async () => {
      const s = await b.evaluate('/onboarding.html', () => ({ ready: !!document.querySelector('.setup .pack-ready'), status: document.querySelector('.setup .pack-needed [role="status"]')?.textContent ?? '' }));
      if (s.status && progress[progress.length - 1] !== s.status) progress.push(s.status);
      if (/failed/.test(s.status)) throw new Error(s.status);
      return s.ready ? s : { error: s.status || 'no status yet' };
    }, 'the Downloads step did not download the dictionary by itself', 300);
    const asked = await b.evaluate('/onboarding.html', () => window.__asked);
    assert.deepEqual(asked, [], `a permission was asked for: ${JSON.stringify(asked)}`);
    const info = await installed();
    await h.shot('/onboarding.html', 'welcome-downloads');
    await b.evaluate('/onboarding.html', CLICK, ['^Next$']);
    await h.until(() => b.evaluate('/onboarding.html', () => ([...document.querySelectorAll('[data-slot="button"]')].some((x) => /Start the check/.test(x.textContent)) ? 1 : null)), 'no “Start the check”');
    await b.evaluate('/onboarding.html', CLICK, ['Start the check']);
    const ready = await h.until(() => b.evaluate('/onboarding.html', () => document.querySelector('.test-word')?.textContent || null).then((word) => (word ? { word } : null)), 'the check did not start', 30);
    h.say('welcome download', `no permission asked; ${progress.slice(0, 2).join(' → ')} … ${progress.length} states; ${info.version} installed in ${((Date.now() - started) / 1000).toFixed(1)} s; the check started (“${ready.word}”)`);
    await h.shot('/onboarding.html', 'welcome-check');
    await h.open(`${origin}/onboarding.html?lang=de`);
    const after = await h.until(async () => { const t = await tier('/onboarding.html'); return t.tier === 'full' ? t : { error: t.text }; }, 'German is not Full support after the download', 20);
    h.say('welcome tiers after', `German: ${after.tier} “${after.text.slice(0, 80)}…”`);
  } else {
    h.step = 'install';
    const started = Date.now();
    void h.message({ type: 'packs:install', lang: 'de' }).catch(() => {});
    const info = await installed();
    h.say('install', `${info.version} downloaded, unpacked and verified in ${((Date.now() - started) / 1000).toFixed(1)} s`);
  }

  h.step = 'lookup';
  const reply = await h.message({ type: 'analyze', lang: 'de', lines: ['Ich habe heute leider keine Zeit.'] });
  const words = JSON.stringify(reply).match(/"entryIds":\[\d/g)?.length ?? 0;
  assert.ok(words >= 4, `the downloaded pack gives no dictionary words: ${JSON.stringify(reply).slice(0, 300)}`);
  await h.open(`${site.origin}/plain.html`);
  const popup = await h.until(() => b.evaluate('plain.html', async () => {
    const v = document.querySelector('video'); v.currentTime = 1.5; v.pause();
    await new Promise((r) => setTimeout(r, 800));
    const r = document.querySelector('[data-mitaii="overlay"]')?.shadowRoot;
    const word = r?.querySelectorAll('.word')[1];
    if (!word) return null;
    r.querySelector('.stack').dispatchEvent(new MouseEvent('mouseenter'));
    word.dispatchEvent(new MouseEvent('mouseover', { bubbles: true }));
    await new Promise((res) => setTimeout(res, 900));
    const text = r.querySelector('.popup')?.innerText.replace(/\n+/g, ' | ') ?? '';
    r.querySelector('.stack').dispatchEvent(new MouseEvent('mouseleave'));
    return text.length > 20 ? text : null;
  }), 'no popup with a meaning from the downloaded pack', 40);
  h.say('lookup', `${words} dictionary words in the line; popup: ${popup.slice(0, 80)}`);

  if (h.wants('remove')) {
    // ---- UX-03: removing the pack by keyboard keeps the focus in the row
    h.step = 'remove';
    await h.open(`${origin}/options.html#dictionaries`);
    await h.until(() => b.evaluate('/options.html', () => { const x = [...document.querySelectorAll('[data-slot="button"]')].find((y) => y.getAttribute('aria-label') === 'Remove German'); if (!x) return null; x.focus(); return document.activeElement === x ? 1 : null; }), 'no “Remove German” in Settings → Dictionaries', 20);
    await press(b, '/options.html', 'Enter');
    const landed = await h.until(async () => {
      const s = await b.evaluate('/options.html', () => ({ said: document.querySelector('.removed-note')?.textContent ?? '', focus: document.activeElement?.textContent ?? '', row: document.activeElement?.closest('.pack-row')?.querySelector('strong')?.textContent ?? '', ring: (() => { const st = getComputedStyle(document.activeElement); return `${st.outlineStyle} ${st.outlineWidth} | ${st.boxShadow.slice(0, 40)}`; })() }));
      return s.said && s.focus === 'Download' ? s : { error: JSON.stringify(s) };
    }, 'after Remove the focus did not land on the row’s Download button', 20);
    const gone = await h.message({ type: 'packs:info', lang: 'de' });
    assert.equal(gone.source, 'none', 'the pack is still there');
    await h.shot('/options.html', 'about-removed');
    h.say('remove', `“${landed.said}”; focus on “${landed.focus}” in the ${landed.row} row (${landed.ring})`);
  }

  if (h.wants('auto')) {
    // ---- PLAT-17: a language used without its dictionary downloads it in the background, with no
    // Download button pressed and no permission (W43: the store build has no GitHub host).
    h.step = 'auto';
    const lang = (await h.message({ type: 'packs:info', lang: 'de' })).source === 'none' ? 'de' : 'zh';
    const started = Date.now();
    await h.message({ type: 'analyze', lang, lines: [lang === 'de' ? 'Wir gehen morgen ins Kino.' : '我今天不想去上班。'] }).catch(() => {});
    const got = await h.until(async () => {
      const i = await h.message({ type: 'packs:info', lang });
      if (i?.install?.error) throw new Error(i.install.error);
      return i?.source === 'installed' ? i : { error: `${i?.source} ${i?.install?.state}` };
    }, `the ${lang} pack did not download by itself`, 300);
    h.say('auto', `${lang} ${got.version} downloaded by itself after its first use, in ${((Date.now() - started) / 1000).toFixed(1)} s`);
  }
  console.log(`\nPack download checks passed in ${b.version}.`);
} catch (e) {
  console.error(`\n✗ ${h.step}: ${e.message}`);
  process.exitCode = 1;
} finally {
  await sleep(100);
  await b.close();
  site.close();
}
