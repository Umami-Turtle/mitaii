// Language packs downloaded from the published release, in a build with no packs bundled (as
// the store build is): install German from the packs repository's index, check every file was
// unpacked and verified, then look words up with it.
//
//   node packs.mjs <chromium|firefox>
import assert from 'node:assert/strict';
import { setUp, sleep } from './lib/harness.mjs';

const h = await setUp('packs.mjs', { env: { MITAII_STORE_BUILD: '1', WXT_E2E_PACKS: '1' } });
const { b, site } = h;
try {
  h.step = 'before';
  await h.extensionOrigin();
  const before = await h.message({ type: 'packs:info', lang: 'de' });
  assert.ok(before?.latest, `the published index was not read: ${JSON.stringify(before).slice(0, 300)}`);
  assert.notEqual(before.source, 'bundled', 'this build should have no bundled packs');
  h.say('before', `index read: German ${before.latest}, ${(before.downloadSize / 1e6).toFixed(1)} MB to download; source now: ${before.source}`);

  h.step = 'install';
  const started = Date.now();
  void h.message({ type: 'packs:install', lang: 'de' }).catch(() => {});
  const info = await h.until(async () => {
    const i = await h.message({ type: 'packs:info', lang: 'de' });
    if (i?.install?.error) throw new Error(i.install.error);
    return i?.source === 'installed' && i.version ? i : { error: `${i?.source} ${i?.install?.state} ${i?.install?.received}/${i?.install?.total}` };
  }, 'the German pack did not install', 300);
  h.say('install', `${info.version} downloaded, unpacked and verified in ${((Date.now() - started) / 1000).toFixed(1)} s`);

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
  console.log(`\nPack download checks passed in ${b.version}.`);
} catch (e) {
  console.error(`\n✗ ${h.step}: ${e.message}`);
  process.exitCode = 1;
} finally {
  await sleep(100);
  await b.close();
  site.close();
}
