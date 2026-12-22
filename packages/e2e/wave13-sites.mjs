// Wave 13, W71: sites and players, in a real browser on the local video site.
//
// - profiles (PLAT-11, SUB-65): a newer file of site profiles is taken and used by the next page (its caption name
//   is hidden there); a broken, an older or a missing one changes nothing;
// - players (SUB-75): the real Video.js, Plyr, ArtPlayer, Shaka and Vidstack (fetched once, checked by their published
//   hashes): every language of their lists is there, their own captions are hidden while the line shows, the line and
//   its translation stay above their controls and come down with them, and the hard stretches are drawn once.
// - jellyfin (SUB-48; only when asked for with --only jellyfin: 113 MB the first time): the real Jellyfin server with its
//   web player, signed in with a made-up account: every subtitle and the name of the episode from its own answer, its
//   captions hidden, the line above its controls, and the next episode with its own subtitles and its own memory. Its
//   sound is Japanese, so a card mined there has none and says why (ACQ-31).
// - couch (SUB-21): Shift+G, larger text, arrows and OK by real key presses, and a game controller: a stand-in,
//   the browser's answer replaced in mitaii's own world.
// - fixes (SUB-81): a line fixed in one file is fixed in another release's file, at that file's time.
// - archive (ACQ-28): a 7-Zip and a RAR archive read by the background.
//
//   TMPDIR=… node wave13-sites.mjs <chromium|firefox> [--shots <dir>] [--visible] [--only a,b] [--no-build]
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { setUp, sleep } from './lib/harness.mjs';
import { moveMouse } from './lib/mouse.mjs';
import { firefoxChrome, press as pressKey } from './lib/keys.mjs';
import { LOGIN, startJellyfin } from './lib/jellyfin.mjs';
import { GERMAN_LINES } from './lib/site.mjs';

const h = await setUp('wave13-sites.mjs');
const { b, site } = h;

// Firefox can drop the helper page while a video page is the only other tab (as wave12-watch.mjs says).
const inExtension = h.inExtension.bind(h);
h.inExtension = async (fn, arg) => {
  if (b.name === 'firefox' && h.origin && !(await b.tabs()).some((u) => u.includes('e2e-helper'))) {
    h.note('(the helper tab was gone; opened it again from the browser window)');
    await firefoxChrome(b.rdp, `
      const win = Services.wm.getMostRecentWindow('navigator:browser');
      win.gBrowser.addTab(${JSON.stringify(`${h.origin}/options.html?e2e-helper`)}, { triggeringPrincipal: Services.scriptSecurityManager.getSystemPrincipal(), inBackground: true });
      return 1;
    `);
    await h.until(async () => ((await b.tabs()).some((u) => u.includes('e2e-helper')) && (await b.evaluate('e2e-helper', () => document.readyState === 'complete' || null))), 'the helper extension page did not open again');
  }
  return inExtension(fn, arg);
};
/** One part of the run; the parts after it still run when it fails. */
const broken = [];
async function section(name, run) {
  if (!h.wants(name)) return;
  try {
    await run();
  } catch (error) {
    broken.push(name);
    console.error(`✗ ${h.step}: ${error.stack}`);
  }
}
async function again(what, fn) {
  for (let i = 0; ; i++) {
    try {
      return await fn();
    } catch (error) {
      if (i >= 3 || !/detached Frame|context was destroyed|Target closed/i.test(error.message)) throw error;
      h.note(`(${what}: ${error.message.slice(0, 80)}; trying again)`);
      await sleep(1500);
    }
  }
}

// ------------------------------------------------------------------ fixtures
const put = (name, text) => { fs.mkdirSync(path.dirname(path.join(site.dir, name)), { recursive: true }); fs.writeFileSync(path.join(site.dir, name), text); };
const page = (title, body, head = '') => `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>${title}</title><style>body{margin:0;background:#111;color:#eee;font-family:sans-serif}.box{position:relative;width:960px;height:540px;margin:20px auto;background:#000}</style>${head}</head><body>${body}</body></html>`;

/** A player library as its makers publish it: fetched once into target/, its published hash checked. Only what is named is taken out. */
async function library(name, version, integrity, files) {
  const dir = path.join(import.meta.dirname, '../../target/e2e-players', `${name}-${version}`);
  if (!files.every((f) => fs.existsSync(path.join(dir, 'package', f)))) {
    const res = await fetch(`https://registry.npmjs.org/${name}/-/${name}-${version}.tgz`, { signal: AbortSignal.timeout(120_000) });
    const body = Buffer.from(await res.arrayBuffer());
    assert.equal(`sha512-${createHash('sha512').update(body).digest('base64')}`, integrity, `${name} ${version} is not the published file`);
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, 'p.tgz'), body);
    execFileSync('tar', ['-xzf', 'p.tgz', ...files.map((f) => `package/${f}`)], { cwd: dir });
    fs.rmSync(path.join(dir, 'p.tgz'));
  }
  return { path: (f) => path.join(dir, 'package', f), css: (f) => `<style>${fs.readFileSync(path.join(dir, 'package', f), 'utf8')}</style>`, copy: (f, to = path.basename(f)) => fs.cpSync(path.join(dir, 'package', f), path.join(site.dir, to), { recursive: true }) };
}

// ------------------------------------------------------------------ helpers
const STATE = () => {
  const r = document.querySelector('[data-mitaii="overlay"]')?.shadowRoot;
  const v = document.querySelector('video');
  const line = r?.querySelector('.line:not(.other)');
  const box = (el) => { const b = el?.getBoundingClientRect(); return b && b.width && b.height ? { top: Math.round(b.top), bottom: Math.round(b.bottom), left: Math.round(b.left), width: Math.round(b.width) } : null; };
  const translation = r?.querySelector('.translation');
  const map = r?.querySelector('.diffmap');
  return {
    has: !!r, t: v?.currentTime ?? 0, paused: v?.paused ?? true,
    line: line && !line.hidden ? line.textContent : '', lineBox: box(line),
    translation: translation?.textContent ?? '', translationBox: box(translation),
    clear: r?.querySelector('.frame')?.style.getPropertyValue('--mitaii-clear') ?? '',
    video: box(v), ownMap: box(map), strips: document.querySelectorAll('[data-mitaii="difficulty"]').length,
  };
};
const state = (p) => h.evaluate(p, STATE);
const until = (check, what, seconds, p) => h.until(async () => { const s = await state(p); return check(s) ? s : { error: JSON.stringify(s) }; }, what, seconds);
const seek = (s, p) => h.evaluate(p, async (s) => {
  const v = document.querySelector('video');
  if (!v.readyState) await new Promise((done) => { v.addEventListener('loadedmetadata', done, { once: true }); setTimeout(done, 8000); });
  await new Promise((done) => { v.addEventListener('seeked', done, { once: true }); v.currentTime = s; setTimeout(done, 3000); });
  return v.currentTime;
}, s);
const play = (p) => h.evaluate(p, async () => { const v = document.querySelector('video'); v.muted = true; await v.play().catch(() => {}); return v.paused ? 'paused' : 'playing'; });
const pause = (p) => h.evaluate(p, () => { document.querySelector('video').pause(); return 1; });
const store = (values) => h.inExtension(async (values) => { await (globalThis.browser ?? chrome).storage.local.set(values); return 1; }, values);
const read = (name) => h.inExtension(async (name) => (await (globalThis.browser ?? chrome).storage.local.get(name))[name] ?? null, name);
const tell = (p, message) => h.inExtension(async ([p, m]) => {
  const api = globalThis.browser ?? chrome;
  const tab = (await api.tabs.query({})).find((t) => t.url?.includes(p));
  const reply = await api.tabs.sendMessage(tab.id, m, { frameId: 0 });
  if (!reply?.ok) throw new Error(reply?.error ?? 'no reply');
  return reply.value;
}, [p, message]);
const openPage = async (p) => {
  await h.open(`${site.origin}/${p}`);
  await until((s) => s.has, `no overlay on ${p}`, 30, p);
};
/** Box and visibility of the first element a name finds. */
const part = (p, name) => h.evaluate(p, (name) => {
  const el = document.querySelector(name);
  if (!el) return null;
  const r = el.getBoundingClientRect();
  return { top: Math.round(r.top + (parseFloat(getComputedStyle(el).paddingTop) || 0)), bottom: Math.round(r.bottom), height: Math.round(r.height), text: el.textContent.trim().slice(0, 80), shows: r.height > 0 && el.checkVisibility({ opacityProperty: true, visibilityProperty: true }) };
}, name);

try {
  await again('the extension\'s address', () => { h.origin = undefined; return h.extensionOrigin(); });
  await again('closing the welcome page', () => h.closeWelcome());
  const settings = (await again('reading the settings', () => read('settings'))) ?? {};
  await store({ settings: { ...settings, targetLang: 'de', nativeLang: 'en' } });

  // ---------------------------------------------------------------- site profiles as data
  await section('profiles', async () => {
    h.step = 'profiles';
    const P = 'w13own.html';
    // A site nobody described: it draws its captions in markup of its own.
    put(P, page('Own captions', `<div class="box"><video id="v" src="video.mp4" muted playsinline width="960" height="540"><track kind="subtitles" srclang="de" label="Deutsch" src="de.vtt" default></video><div class="site-words" style="position:absolute;bottom:60px;left:0;right:0;text-align:center">SITE CAPTION</div></div>`));
    const bundled = JSON.parse(fs.readFileSync(path.join(import.meta.dirname, '../extension/lib/adapters/profiles/sites.json'), 'utf8'));
    const file = (version, edit = () => {}) => { const f = structuredClone(bundled); f.version = version; edit(f); return JSON.stringify(f); };
    const mine = (f) => f.players.push({ id: 'local', captions: ['.site-words'] });
    const offer = (name) => h.message({ type: 'e2e:profiles', url: `${site.origin}/${name}` });
    await openPage(P);
    await seek(1.5, P);
    await until((s) => s.line === GERMAN_LINES[0], 'no line on the page', 20, P);
    assert.equal((await part(P, '.site-words')).shows, true, 'the site\'s captions are hidden without anything naming them');

    put('new.json', file(bundled.version + 10, mine));
    put('old.json', file(bundled.version + 5));
    put('bad.json', file(bundled.version + 20, (f) => f.sites.push({ id: 'x', hosts: ['127.0.0.1'], captions: ['.x{} body{display:none} .y'] })));
    assert.equal(await offer('new.json'), true, 'the newer file was not taken');
    for (const name of ['old.json', 'bad.json', 'missing.json']) assert.equal(await offer(name), false, `${name} was taken`);
    const kept = await read('siteProfiles');
    assert.equal(kept.profiles.version, bundled.version + 10, `the wrong file is kept: ${kept.profiles.version}`);
    assert.match(kept.error, /404/);

    await openPage(P);
    await seek(1.5, P);
    await until((s) => s.line === GERMAN_LINES[0], 'no line with the new profiles', 20, P);
    await h.until(async () => ((await part(P, '.site-words')).shows ? null : 1), 'the caption the new profile names still shows', 10);
    await h.shot(P, 'profiles');
    await h.inExtension(async () => { await (globalThis.browser ?? chrome).storage.local.remove('siteProfiles'); return 1; });
    h.say('profiles', `version ${kept.profiles.version} taken and its caption name hidden on the next page; an older, a broken and a missing file changed nothing (“${kept.error}”)`);
  });

  // ---------------------------------------------------------------- the real players
  await section('players', async () => {
    h.step = 'players';
    await h.message({ type: 'onboarding:level', lang: 'de', level: 'A2' });
    const HARD = 'Die Quantenchromodynamik postuliert Gluonenselbstwechselwirkungen unaufhörlich.';
    const lines = Array.from({ length: 14 }, (_, i) => (i === 0 ? GERMAN_LINES[0] : i < 8 ? 'Ja, das ist gut.' : HARD));
    const vtt = (lines, head = '') => `WEBVTT\n${head}\n` + lines.map((l, i) => `00:${String(i * 4 + 1).padStart(2, '0')}.000 --> 00:${String(i * 4 + 4).padStart(2, '0')}.000\n${l}`).join('\n\n') + '\n';
    const EN = lines.map((_, i) => (i === 0 ? 'Unfortunately I have no time today.' : 'Yes, that is good.'));
    put('w13de.vtt', vtt(lines));
    put('w13en.vtt', vtt(EN));
    const tracks = `<track kind="subtitles" src="w13de.vtt" srclang="de" label="Deutsch" default><track kind="subtitles" src="w13en.vtt" srclang="en" label="English">`;
    // Two languages in an HLS stream, as Shaka's own demo has them.
    for (const [lang, text] of [['de', lines], ['en', EN]]) {
      put(`hls/w13${lang}.vtt`, vtt(text, 'X-TIMESTAMP-MAP=MPEGTS:126000,LOCAL:00:00:00.000\n'));
      put(`hls/w13${lang}.m3u8`, `#EXTM3U\n#EXT-X-TARGETDURATION:60\n#EXT-X-VERSION:3\n#EXT-X-PLAYLIST-TYPE:VOD\n#EXTINF:60.0,\nw13${lang}.vtt\n#EXT-X-ENDLIST\n`);
    }
    put('hls/w13.m3u8', `#EXTM3U\n${[['de', 'Deutsch'], ['en', 'English']].map(([c, n]) => `#EXT-X-MEDIA:TYPE=SUBTITLES,GROUP-ID="subs",NAME="${n}",LANGUAGE="${c}",DEFAULT=NO,AUTOSELECT=NO,URI="w13${c}.m3u8"`).join('\n')}\n#EXT-X-STREAM-INF:BANDWIDTH=800000,RESOLUTION=640x360,CODECS="avc1.42c01e,mp4a.40.2",SUBTITLES="subs"\nvideo.m3u8\n`);

    const videojs = await library('video.js', '8.24.1', 'sha512-Qh2WxVyiw6BEvpS95KCoZM8wt10r2iDvembOjHPftVcxY4QR53WVTDQlJEuI1J46Yo9Zw+6rRDIe62C+J+edfQ==', ['dist/video.min.js', 'dist/video-js.min.css']);
    const plyr = await library('plyr', '3.8.5', 'sha512-SqGU1s76fq4lI8ABYhi1uxwrcLGYqmyiMazFAUIOQKKwt6S7FfflEMljLaM3SV8HUUb1KdZ04FY/SNFRpPZHUw==', ['dist/plyr.min.js', 'dist/plyr.css', 'dist/plyr.svg']);
    const art = await library('artplayer', '5.4.0', 'sha512-2B+plbx8N2yNsjK4nJU3+EOG8TULm1LRZk/QPkWRAMEX2Ee/MSnZG/WJYz8kcoZxZuLKcQ3uXifqLuPxZOH29A==', ['dist/artplayer.js']);
    const shaka = await library('shaka-player', '5.3.9', 'sha512-QPewSXHQ/S2iFgrD0CtauQ+BD4pJkl1TWd60/B1/Agexthx5BaPbd8e/6m84f0RWk4Y4BA28x2yB82NSZn03FA==', ['dist/shaka-player.ui.js', 'dist/controls.css']);
    const vidstack = await library('vidstack', '1.15.7', 'sha512-Zx6cXtEjrZ9VVnztR38qK3yZFfyjXP/ZlVeo2PO8O67QvJa/CV/2o2fTOdTU5QoWzLaXT9ugDoPSfWKkjBs5Uw==', ['cdn/with-layouts', 'player/styles/default/theme.css', 'player/styles/default/layouts/video.css']);
    videojs.copy('dist/video.min.js'); plyr.copy('dist/plyr.min.js'); plyr.copy('dist/plyr.svg'); art.copy('dist/artplayer.js'); shaka.copy('dist/shaka-player.ui.js'); vidstack.copy('cdn/with-layouts', 'vidstack');

    const PLAYERS = {
      videojs: {
        html: page('Video.js', `<div class="box"><video id="v" class="video-js" controls muted playsinline width="960" height="540"><source src="video.mp4" type="video/mp4">${tracks}</video></div><script src="video.min.js"></script><script>videojs('v');</script>`, videojs.css('dist/video-js.min.css')),
        controls: '.vjs-control-bar', captions: '.vjs-text-track-display',
      },
      plyr: {
        html: page('Plyr', `<div class="box"><video id="v" muted playsinline width="960" height="540"><source src="video.mp4" type="video/mp4">${tracks}</video></div><script src="plyr.min.js"></script><script>new Plyr('#v', { iconUrl: 'plyr.svg', storage: { enabled: false }, captions: { active: true, language: 'de' } });</script>`, plyr.css('dist/plyr.css')),
        controls: '.plyr__controls', captions: '.plyr__captions',
      },
      artplayer: {
        html: page('ArtPlayer', `<div id="art" class="box"></div><script src="artplayer.js"></script><script>new Artplayer({ container: '#art', url: 'video.mp4', muted: true, setting: true, subtitle: { url: 'w13de.vtt', name: 'Deutsch' }, settings: [{ html: 'Untertitel', selector: [{ html: 'Deutsch', url: 'w13de.vtt', default: true }, { html: 'English', url: 'w13en.vtt' }] }] });</script>`),
        controls: '.art-progress', captions: '.art-subtitle',
      },
      shaka: {
        html: page('Shaka', `<div id="box" class="box"><video id="v" muted playsinline style="width:100%;height:100%"></video></div><script src="shaka-player.ui.js"></script><script>(async () => { shaka.polyfill.installAll(); const v = document.getElementById('v'); const player = new shaka.Player(); const ui = new shaka.ui.Overlay(player, document.getElementById('box'), v); await player.attach(v); await player.load('hls/w13.m3u8'); player.selectTextTrack(player.getTextTracks().find((t) => t.language === 'de')); window.__shaka = player; })().catch((e) => { document.title = 'Shaka failed ' + (e.code ?? e.message); });</script>`, shaka.css('dist/controls.css')),
        controls: '.shaka-seek-bar-container', captions: '.shaka-text-container',
      },
      vidstack: {
        html: page('Vidstack', `<div class="box"><media-player src="video.mp4" muted playsinline style="width:960px;height:540px"><media-provider>${tracks}</media-provider><media-video-layout></media-video-layout></media-player></div><script type="module" src="vidstack/vidstack.js"></script>`, vidstack.css('player/styles/default/theme.css') + vidstack.css('player/styles/default/layouts/video.css')),
        controls: 'media-time-slider, .vds-time-slider', captions: '.vds-captions, media-captions',
      },
    };
    const only = process.env.W13_PLAYERS?.split(',');
    const told = [];
    const failed = [];
    for (const [name, p] of Object.entries(PLAYERS)) {
      if (only && !only.includes(name)) continue;
      const P = `w13${name}.html`;
      try {
        put(P, p.html);
        await openPage(P);
        await seek(1.5, P);
        const listed = await h.until(async () => {
          const l = (await tell(P, { type: 'session:state' })).sources.filter((s) => s.origin !== 'file').map((s) => `${s.label} (${s.lang ?? '?'})`);
          return l.some((s) => /\(de/.test(s)) && l.some((s) => /\(en/.test(s)) ? l : { error: JSON.stringify(l) };
        }, `${name}: not every language is there`, 25);
        await until((s) => s.line === GERMAN_LINES[0] && s.translation === EN[0], `${name}: no line with its translation`, 25, P);

        // The player shows its controls: it is played, the pointer moves over it, and it is paused.
        await play(P);
        const v = (await until((s) => s.t > 2.2, `${name} does not play`, 15, P)).video;
        await moveMouse(b, P, v.left + 200, v.top + 150);
        await pause(P);
        await seek(1.5, P);
        await moveMouse(b, P, v.left + 260, v.top + 170);
        let nudge = 0;
        const up = await h.until(async () => {
          // Vidstack takes its controls away two seconds after the pointer rests, also while paused.
          await moveMouse(b, P, v.left + 260 + (nudge++ % 5) * 4, v.top + 170);
          const [s, c, own] = [await state(P), await part(P, p.controls), await part(P, p.captions)];
          const lowest = Math.max(s.lineBox?.bottom ?? 0, s.translationBox?.bottom ?? 0);
          return c?.shows && lowest && lowest <= c.top && lowest > c.top - 120 && !(own?.shows && own.text) ? { s, c, own, lowest } : { error: JSON.stringify({ s, c, own }) };
        }, `${name}: the line is not just above the controls, or the player still draws its captions`, 15);
        // Drawn once, on the player's own bar.
        const map = await h.until(async () => { const s = await state(P); return s.strips === 1 && !s.ownMap ? s : { error: JSON.stringify(s) }; }, `${name}: the hard stretches are not on its bar, or drawn twice`, 15);
        await moveMouse(b, P, v.left + 300, v.top + 170);
        await h.shot(P, name);
        // Playing without the pointer, the controls go and the line comes down again.
        await play(P);
        await moveMouse(b, P, 2, 2);
        const down = await h.until(async () => { const [s, c] = [await state(P), await part(P, p.controls)]; return !c?.shows && !parseFloat(s.clear) ? { ok: 1 } : { error: JSON.stringify([s.clear, c]) }; }, `${name}: the line does not come down with the controls`, 20);
        assert.ok(down);
        told.push(`${name}: ${listed.join(', ')}; translation ends at ${up.lowest}, controls start at ${up.c.top}; ${map.strips} map, on its bar`);
        h.note(told.at(-1));
      } catch (error) {
        await h.shot(P, `${name}-failed`);
        if (process.env.E2E_DEBUG) h.note(await h.evaluate(P, () => JSON.stringify({ title: document.title, player: document.querySelector('media-player')?.cloneNode(false).outerHTML, controls: [...document.querySelectorAll('.vds-controls, media-controls, .shaka-controls-container')].map((x) => x.cloneNode(false).outerHTML), sliders: document.querySelectorAll('media-time-slider').length })));
        failed.push(`${name}: ${error.message}`);
        h.note(`✗ ${failed.at(-1)}`);
      }
    }
    assert.deepEqual(failed, []);
    h.say('players', `${told.length} real players`);
  });

  // ---------------------------------------------------------------- couch mode and a controller
  await section('couch', async () => {
    h.step = 'couch';
    const P = 'w13couch.html';
    put(P, page('From the couch', '<div class="box"><video id="v" src="video.mp4" muted playsinline width="960" height="540"><track kind="subtitles" srclang="de" label="Deutsch" src="de.vtt" default></video></div>'));
    await openPage(P);
    await seek(1.5, P);
    await until((s) => s.line === GERMAN_LINES[0], 'no line', 20, P);
    const look = () => h.evaluate(P, () => {
      const r = document.querySelector('[data-mitaii="overlay"]').shadowRoot;
      const popup = r.querySelector('.popup');
      const line = r.querySelector('.line:not(.other)');
      const box = line.getBoundingClientRect();
      const frame = r.querySelector('.frame').getBoundingClientRect();
      return { couch: r.querySelector('.frame').classList.contains('couch'), size: parseFloat(getComputedStyle(line).fontSize), line: line.textContent, popup: popup && getComputedStyle(popup).display !== 'none' && popup.getBoundingClientRect().height > 0 ? popup.innerText.replace(/\s+/g, ' ').slice(0, 60) : '', panel: popup ? Math.round(popup.getBoundingClientRect().height) : 0, inside: box.left >= frame.left - 1 && box.right <= frame.right + 1 && box.bottom <= frame.bottom + 1, paused: document.querySelector('video').paused, toast: r.querySelector('.toast.open, .flash:not([hidden])')?.innerText.slice(0, 120) ?? '' };
    });
    const when = (check, what, seconds = 10) => h.until(async () => { const s = await look(); return check(s) ? s : { error: JSON.stringify(s) }; }, what, seconds);
    const key = (name, options) => pressKey(b, P, name, options);
    const before = await look();
    await key('KeyG', { shift: true });
    const on = await when((s) => s.couch && s.size > before.size * 1.3, 'Shift+G does not make the text larger');
    await h.shot(P, 'couch-line');
    await key('ArrowRight');
    await when((s) => s.line === GERMAN_LINES[1], '→ does not go to the next line');
    await key('ArrowLeft');
    await when((s) => s.line === GERMAN_LINES[0], '← does not go back');
    await key('ArrowDown');
    const word = await when((s) => s.popup, '↓ does not go into the words');
    await key('ArrowRight');
    const next = await when((s) => s.popup && s.popup !== word.popup && s.line === GERMAN_LINES[0], '→ does not go to the next word');
    await key('Enter');
    const pinned = await when((s) => s.panel > next.panel || s.popup.length > next.popup.length || s.panel > 200, 'OK does not open the word');
    assert.ok(pinned.inside, 'the larger line does not fit the video');
    await h.shot(P, 'couch-word');
    await key('Escape');
    await when((s) => !s.popup || s.panel < pinned.panel, 'Esc does not close the word');
    await key('Escape');
    await when((s) => !s.popup, 'Esc does not leave the words');
    await key('Enter');
    await when((s) => !s.paused, 'OK does not play');
    await key('Enter');
    await when((s) => s.paused, 'OK does not pause');
    await key('KeyG', { shift: true });
    const off = await when((s) => !s.couch, 'Shift+G does not end it');
    assert.equal(off.size, before.size, 'the text keeps the larger size');

    // The controller turns couch mode on by itself (not on a page where it was just turned off); the cross goes
    // from line to line; Start ends it.
    await openPage(P);
    await seek(1.5, P);
    await until((s) => s.line === GERMAN_LINES[0], 'no line after opening the page again', 20, P);
    // A stand-in controller: the browser's answer is replaced in mitaii's own world, where its scripts ask for it.
    const button = (n, down) => h.inExtension(async ([p, n, down]) => {
      const api = globalThis.browser ?? chrome;
      const tab = (await api.tabs.query({})).find((t) => t.url?.includes(p));
      const [{ result }] = await api.scripting.executeScript({
        target: { tabId: tab.id },
        args: [n, down],
        func: (n, down) => {
          globalThis.__buttons ??= Array.from({ length: 17 }, () => ({ pressed: false }));
          globalThis.__buttons[n] = { pressed: down };
          const pad = { connected: true, mapping: 'standard', index: 0, axes: [0, 0, 0, 0], buttons: globalThis.__buttons };
          navigator.getGamepads = () => [pad];
          window.dispatchEvent(new Event('gamepadconnected'));
          return navigator.getGamepads().length;
        },
      });
      return result;
    }, [P, n, down]);
    assert.equal(await button(8, false), 1);
    // Held long enough for a busy machine to draw a frame meanwhile, and shorter than the 500 ms after which it repeats.
    const push = async (n) => { await button(n, true); await sleep(350); await button(n, false); await sleep(350); };
    await seek(1.5, P);
    // The page must be in front: a controller is not for a tab behind (and Firefox tells such a tab nothing).
    await key('Shift');
    await push(8); // (the first press only tells the page that there is one)
    for (let i = 0; i < 3 && (await look()).couch !== true; i++) await push(5);
    await when((s) => s.couch, 'a button of the controller does not turn couch mode on');
    await key('Escape');
    await seek(1.5, P);
    await when((s) => s.line === GERMAN_LINES[0], 'no line for the controller');
    await push(15);
    await when((s) => s.line === GERMAN_LINES[1], 'the cross does not go to the next line');
    await push(13);
    await when((s) => s.popup, 'the cross does not go into the words');
    await h.shot(P, 'couch-controller');
    await push(1);
    await when((s) => !s.popup, 'B does not leave the word');
    await push(9);
    await when((s) => !s.couch, 'Start does not end couch mode');
    h.say('couch', `text ${before.size} → ${on.size} px; arrows, OK and Esc by key; the same with a stand-in controller`);
  });

  // ---------------------------------------------------------------- a fix in another release's file
  await section('fixes', async () => {
    h.step = 'fixes';
    const P = 'w13fixes.html';
    const FIXED = 'Ich habe heute leider gar keine Zeit!';
    put(P, page('Das andere Ufer S01E01', '<div class="box"><video id="v" src="video.mp4" muted playsinline width="960" height="540"><track kind="subtitles" srclang="de" label="Deutsch" src="de.vtt" default></video></div>'));
    await openPage(P);
    await seek(1.5, P);
    await until((s) => s.line === GERMAN_LINES[0], 'no line', 20, P);
    await h.evaluate(P, () => { document.dispatchEvent(new KeyboardEvent('keydown', { key: 'L', code: 'KeyL', shiftKey: true, bubbles: true, cancelable: true })); return 1; });
    const editor = () => document.querySelector('[data-mitaii="overlay"]').shadowRoot.querySelector('.line-editor:not([hidden]) .line-editor-text') ? 1 : null;
    await h.until(() => h.evaluate(P, editor), 'Shift+L did not open the line', 8);
    await h.evaluate(P, (text) => {
      const area = document.querySelector('[data-mitaii="overlay"]').shadowRoot.querySelector('.line-editor .line-editor-text');
      area.value = text;
      area.dispatchEvent(new Event('input', { bubbles: true }));
      area.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', code: 'Enter', ctrlKey: true, bubbles: true, cancelable: true, composed: true }));
      return 1;
    }, FIXED);
    await until((s) => s.line === FIXED, 'the line was not fixed', 8, P);
    // Another release: an opening line of its own, everything 5.5 s later, dots for the comma's dash.
    const time = (s) => `00:00:${String(Math.floor(s)).padStart(2, '0')},${s % 1 ? '500' : '000'}`;
    const other = `1\n00:00:01,000 --> 00:00:03,000\nWas bisher geschah.\n\n${GERMAN_LINES.slice(0, 8).map((l, i) => `${i + 2}\n${time(6.5 + i * 4)} --> ${time(9.5 + i * 4)}\n${i ? l : '- Ich habe heute leider keine Zeit...'}\n`).join('\n')}`;
    const parsed = await h.message({ type: 'readSubtitleFile', base64: Buffer.from(other).toString('base64'), name: 'Other.release.de.srt' });
    await tell(P, { type: 'session:load', role: 'subtitles', label: 'Other.release.de.srt', origin: 'file', parsed });
    await seek(1.5, P);
    await until((s) => s.line === 'Was bisher geschah.', 'the other file does not show', 10, P);
    await seek(7, P);
    const there = await until((s) => s.line === FIXED, 'the fix did not follow its line', 10, P);
    await seek(11, P);
    await until((s) => s.line === GERMAN_LINES[1], 'a line that was not fixed changed', 10, P);
    await h.shot(P, 'fixes');
    h.say('fixes', `“${there.line}” at 7 s in the other file, fixed at 1.5 s in the first`);
  });

  // ---------------------------------------------------------------- archives of subtitles
  await section('archive', async () => {
    h.step = 'archive';
    const file = (name) => fs.readFileSync(path.join(import.meta.dirname, '../extension/test/fixtures', name)).toString('base64');
    // (Asked for as an answer: over Firefox's debugging port an error of a promise does not arrive.)
    const readFile = (name, as) => h.inExtension(async (m) => { const r = await (globalThis.browser ?? chrome).runtime.sendMessage(m); return r?.ok ? r.value.cues[0]?.text ?? 'read' : (r?.error ?? 'no answer'); }, { type: 'readSubtitleFile', base64: file(name), name: as });
    const read7z = await readFile('subs.7z', 'subs.7z');
    assert.match(read7z, /Folge \d: Der Fluss/, `the 7-Zip archive: ${read7z}`);
    const locked = await readFile('cbr/rar5-locked.cbr', 'a.rar');
    assert.match(locked, /password/, `the locked RAR archive: ${locked}`);
    const pictures = await readFile('cbr/rar5-stored.cbr', 'a.rar');
    assert.doesNotMatch(pictures, /damaged|RAR archives/, `the open RAR archive: ${pictures}`);
    h.say('archive', `7-Zip: “${read7z}”; RAR opened (“${pictures}”); locked RAR: “${locked}”`);
  });

  // ---------------------------------------------------------------- a home media server
  if (h.only?.includes('jellyfin')) {
    h.step = 'jellyfin';
    const EN = GERMAN_LINES.map((_, i) => `English line ${i + 1}.`);
    const jf = await startJellyfin(site.dir, Number(process.env.E2E_SITE_PORT || 8765) + 150, path.join(site.dir, 'video.mp4'), GERMAN_LINES, EN);
    try {
      const W = '/web/';
      const route = (hash) => h.evaluate(W, (hash) => { location.hash = hash; return 1; }, hash);
      const press = (selector, what) => h.until(() => h.evaluate(W, (selector) => { const el = [...document.querySelectorAll(selector)].find((x) => x.getBoundingClientRect().height > 0); el?.click(); return el ? 1 : null; }, selector), what, 40);
      await h.open(`${jf.origin}/web/`);
      await h.until(() => h.evaluate(W, () => (document.querySelector('#txtManualName')?.getBoundingClientRect().height > 0 ? 1 : (document.querySelector('.btnManual, .manualLoginForm') && (document.querySelector('.btnManual')?.click(), null)))), 'no sign-in form', 40);
      await h.evaluate(W, ({ name, password }) => { document.querySelector('#txtManualName').value = name; document.querySelector('#txtManualPassword').value = password; document.querySelector('.manualLoginForm button[type="submit"], .manualLoginForm .button-submit').click(); return 1; }, LOGIN);
      await h.until(() => h.evaluate(W, () => (/#\/home/.test(location.hash) ? 1 : { error: location.hash })), 'not signed in', 30);
      await h.shot(W, 'jellyfin-home');
      const episode = async (n) => {
        await route(`#/details?id=${jf.episodes[n]}`);
        await h.until(() => h.evaluate(W, () => (document.querySelector('#itemDetailPage:not(.hide) .nameContainer, .itemDetailPage:not(.hide) .nameContainer')?.textContent ? 1 : null)), `no page for episode ${n + 1}`, 20);
        await press('.page:not(.hide) .btnPlay, .page:not(.hide) .btnResume', `no play button for episode ${n + 1}`);
        await h.until(() => h.evaluate(W, () => (/#\/video/.test(location.hash) && document.querySelector('.osdPositionSlider') ? 1 : { error: `${location.hash}, page ${[...document.querySelectorAll('.page:not(.hide)')].map((p) => p.id || p.className)}` })), 'Jellyfin did not open its player page', 30);
        await until((s) => s.has, 'no overlay on Jellyfin', 30, W);
        const listed = await h.until(async () => { const st = await tell(W, { type: 'session:state' }); const l = st.sources.filter((s) => s.origin !== 'file').map((s) => `${s.label} (${s.lang ?? '?'})`); return l.length ? { l, title: st.title } : { error: JSON.stringify(st.sources) }; }, 'no tracks from Jellyfin', 25);
        await pause(W);
        await seek(1.5, W);
        return listed;
      };
      const first = await episode(0);
      await h.shot(W, 'jellyfin-first');
      assert.deepEqual(first.l.sort(), ['English (en)', 'German (de)'], 'the tracks of the first episode');
      const one = await until((s) => s.line === GERMAN_LINES[0] && s.translation === EN[0], 'no line in the first episode', 25, W);
      assert.match((await tell(W, { type: 'session:state' })).title, /Der Fluss S01E01/);
      const up = await h.until(async () => {
        await moveMouse(b, W, one.video.left + 260 + Math.round(Math.random() * 20), one.video.top + 170);
        const [s, c, own] = [await state(W), await part(W, '.videoOsdBottom .osdControls'), await part(W, '.videoSubtitles')];
        const lowest = Math.max(s.lineBox?.bottom ?? 0, s.translationBox?.bottom ?? 0);
        return c?.shows && lowest && lowest <= c.top && !own?.shows ? { lowest, c } : { error: JSON.stringify({ s, c, own }) };
      }, 'the line is not above Jellyfin’s controls, or its captions still show', 15);
      await h.shot(W, 'jellyfin');
      // ACQ-31: the episode speaks Japanese; its sound is no sound for a German card.
      await seek(1.2, W);
      await play(W);
      await until((s) => s.t > 2 && s.line === GERMAN_LINES[0], 'it does not play', 15, W);
      const toast = await h.evaluate(W, async () => {
        const r = document.querySelector('[data-mitaii="overlay"]').shadowRoot;
        document.dispatchEvent(new KeyboardEvent('keydown', { key: 'e', code: 'KeyE', bubbles: true }));
        const said = new Set();
        for (let i = 0; i < 60; i++) { await new Promise((res) => setTimeout(res, 100)); for (const el of r.querySelectorAll('.toast.open, .message:not([hidden])')) said.add(el.innerText.replace(/\s+/g, ' ')); }
        return [...said].join(' | ');
      });
      await pause(W);
      const card = await h.until(async () => (await h.records('cards')).find((x) => x.kind === 'sentence' && x.scenes[0].hasAudio !== undefined), 'no card from Jellyfin', 25);
      assert.equal(card.scenes[0].hasAudio, false, 'the card has the Japanese sound');
      assert.match(toast, /without sound: the video is playing in Japanese/, `what was said about the sound: ${toast}`);
      await h.shot(W, 'jellyfin-card');
      await h.evaluate(W, () => { history.back(); return 1; });
      await h.until(() => h.evaluate(W, () => (document.querySelector('video') ? null : 1)), 'the player did not close', 15);
      const second = await episode(1);
      assert.deepEqual(second.l.sort(), ['English (en)', 'German (de)'], 'the tracks of the second episode (none left from the first)');
      await until((s) => s.line === GERMAN_LINES.at(-1), 'the second episode shows other lines', 25, W);
      assert.match((await tell(W, { type: 'session:state' })).title, /Der Fluss S01E02/);
      h.say('jellyfin', `Jellyfin ${jf.version}: ${first.l.join(', ')}, “${first.title}”; line ends at ${up.lowest}, controls start at ${up.c.top}; card without the Japanese sound; the next episode has its own`);
    } catch (error) {
      await h.shot('/web/', 'jellyfin-failed');
      throw error;
    } finally {
      jf.stop();
    }
  }

  if (broken.length) throw new Error(`these parts failed: ${broken.join(', ')}; passed: ${h.results.join(', ')}`);
  console.log(`\nall passed: ${h.results.join(', ')}`);
} catch (error) {
  console.error(`✗ ${h.step}: ${error.stack}`);
  process.exitCode = 1;
} finally {
  await b.close();
  site.close();
}
