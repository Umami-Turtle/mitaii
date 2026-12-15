// Language packs downloaded from the published release, in a build with no packs bundled (as
// the store build is): install German from the packs repository's index, check every file was
// unpacked and verified, then look words up with it.
//
// Steps (all by default; `--only` picks):
// - welcome (ONB-01, LANG-02): the first-run path of a store install. The welcome page says German
//   and Japanese have Basic support until their dictionary is downloaded; Next, Start the check, and
//   the check asks for the dictionary; “Download the dictionary” is pressed with a real Enter key
//   (in Firefox too, so the permission request counts as the learner's input), the page follows the
//   download and the check starts by itself; German then reads as Full support.
// - install: the same download asked for by message (when `welcome` is not run).
// - lookup: words looked up with the downloaded pack.
// - remove (UX-03): Settings → About, Remove German by keyboard: the pack goes, the row offers
//   Download again and has the focus, and the removal is said in a status line.
//
//   node packs.mjs <chromium|firefox> [--only welcome,lookup,remove]
import assert from 'node:assert/strict';
import { CLICK, setUp, sleep } from './lib/harness.mjs';
import { press } from './lib/keys.mjs';

const h = await setUp('packs.mjs', { env: { MITAII_STORE_BUILD: '1', WXT_E2E_PACKS: '1' } });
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

    // ---- ONB-01: the welcome page's path to the check, which asks for the dictionary
    h.step = 'welcome download';
    await b.evaluate('/onboarding.html', CLICK, ['^Next$']);
    await h.until(() => b.evaluate('/onboarding.html', () => ([...document.querySelectorAll('[data-slot="button"]')].some((x) => /Start the check/.test(x.textContent)) ? 1 : null)), 'no “Start the check”');
    await b.evaluate('/onboarding.html', CLICK, ['Start the check']);
    const asked = await h.until(() => b.evaluate('/onboarding.html', () => { const p = document.querySelector('.pack-needed'); return p ? p.innerText.replace(/\n+/g, ' | ') : null; }), 'the check did not ask for the dictionary', 20);
    await h.shot('/onboarding.html', 'welcome-pack-needed');
    // Focus the button and press Enter: a real key press, which the browser counts as the learner's input.
    // The permission request is watched (not replaced), so a refusal is reported rather than silent.
    await b.evaluate('/onboarding.html', () => {
      const api = globalThis.browser ?? globalThis.chrome;
      const request = api.permissions.request.bind(api.permissions);
      window.__asked = [];
      window.__keys = [];
      for (const type of ['keydown', 'keypress', 'keyup']) window.addEventListener(type, (e) => window.__keys.push(`${type} ${e.key} on ${e.target.tagName}.${e.target.dataset?.slot ?? ''} trusted ${e.isTrusted}`), true);
      for (const type of ['keydown', 'keypress', 'keyup']) window.addEventListener(type, (e) => window.__keys.push(`${type} after: prevented ${e.defaultPrevented}`));
      document.addEventListener('click', (e) => window.__keys.push(`click on ${e.target.tagName} trusted ${e.isTrusted}`), true);
      api.permissions.request = (p) => request(p).then((r) => (window.__asked.push({ granted: r }), r), (e) => { window.__asked.push({ error: e.message }); throw e; });
      const x = [...document.querySelectorAll('.pack-needed [data-slot="button"]')].find((y) => /Download the dictionary/.test(y.textContent));
      x.focus();
      return document.activeElement === x ? 1 : 0;
    });
    const started = Date.now();
    await press(b, '/onboarding.html', 'Enter');
    const asking = await h.until(() => b.evaluate('/onboarding.html', () => (window.__asked.length ? window.__asked[0] : null)), 'Enter did not reach “Download the dictionary” (no permission request)', 10).catch(async (e) => { throw new Error(`${e.message}; keys: ${JSON.stringify(await b.evaluate('/onboarding.html', () => ({ keys: window.__keys, active: document.activeElement?.outerHTML.slice(0, 160), focus: document.hasFocus() })))}`); });
    if (asking.error) throw new Error(`the permission request failed: ${asking.error}`);
    const progress = [];
    const ready = await h.until(async () => {
      const s = await b.evaluate('/onboarding.html', () => ({ status: document.querySelector('.pack-needed [role="status"]')?.textContent ?? '', word: document.querySelector('.test-word')?.textContent ?? '', focus: document.activeElement?.textContent ?? '' }));
      if (s.status && progress[progress.length - 1] !== s.status) progress.push(s.status);
      if (/failed/.test(s.status)) throw new Error(s.status);
      return s.word ? s : { error: s.status || "no test word yet" };
    }, 'the welcome page did not download the dictionary and start the check', 300);
    const info = await installed();
    h.say('welcome download', `asked “${asked.slice(0, 80)}”; after Enter: ${progress.slice(0, 2).join(' → ')} … ${progress.length} states; ${info.version} installed and the check started (“${ready.word}”) in ${((Date.now() - started) / 1000).toFixed(1)} s`);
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
    await h.open(`${origin}/options.html#about`);
    await h.until(() => b.evaluate('/options.html', () => { const x = [...document.querySelectorAll('[data-slot="button"]')].find((y) => y.getAttribute('aria-label') === 'Remove German'); if (!x) return null; x.focus(); return document.activeElement === x ? 1 : null; }), 'no “Remove German” in Settings → About', 20);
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
  console.log(`\nPack download checks passed in ${b.version}.`);
} catch (e) {
  console.error(`\n✗ ${h.step}: ${e.message}`);
  process.exitCode = 1;
} finally {
  await sleep(100);
  await b.close();
  site.close();
}
