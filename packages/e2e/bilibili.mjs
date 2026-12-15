// Bilibili, logged out, with mitaii turned on for the site (SUB-43; W29 facts, W30 adapter).
//
// - video      a popular video with Bilibili's automatic Chinese track: the overlay shows its lines
//              (checked against the track's own file), hovering a word opens its popup, E saves a card
//              whose source is the Bilibili video and whose picture and sound come from the video;
//              the page's frames read through a canvas (W29's fact, kept)
// - screen     web-fullscreen and fullscreen keep the overlay inside the player, its line above the
//              danmaku and the control bar (nothing covers its middle)
// - parts      a multi-part video: moving to part 2 starts again on part 2 (new overlay, part 2's
//              lines, a card for `?p=2`); the card's "Replay the moment" address opens part 2 at its time
// - bangumi    an episode with no track (its subtitles are burned in): the plain message, or the
//              picture reader (SUB-44) when it is there
//
//   node bilibili.mjs <chromium|firefox> [--shots dir] [--only video,screen,parts,bangumi] [--no-build]
import assert from 'node:assert/strict';
import { setUp, sleep } from './lib/harness.mjs';

/** Episodes with no track that played logged out from Germany (2026-12-15), first that works wins. */
const NO_TRACK_EPISODES = [277090, 1840773, 775776];

const h = await setUp('bilibili.mjs', { env: { WXT_E2E_ALL_SITES: '1', WXT_DEFAULT_TARGET: 'zh' } });
const { b, site } = h;
const facts = {};

// ------------------------------------------------------------------ page-side helpers

/** Popular videos (1–30 min) whose `dm/view` lists a Chinese track. Runs on bilibili.com. */
const PICK = async () => {
  const get = async (url) => { try { return await (await fetch(url, { credentials: 'include' })).json(); } catch (e) { throw new Error(`${url.slice(0, 70)}: ${e.message} (page ${location.href})`); } };
  const popular = await get('https://api.bilibili.com/x/web-interface/popular?ps=20&pn=1');
  const found = [];
  for (const v of popular.data?.list ?? []) {
    // Some entries are episodes that redirect to a bangumi page.
    if (v.duration < 60 || v.duration > 1800 || v.redirect_url) continue;
    const view = await get(`https://api.bilibili.com/x/v2/dm/view?type=1&oid=${v.cid}&pid=${v.aid}`);
    const subs = view.data?.subtitle?.subtitles ?? [];
    if (subs.some((s) => /zh/.test(s.lan))) found.push({ bvid: v.bvid, aid: v.aid, cid: v.cid, title: v.title, duration: v.duration });
    if (found.length >= 5) break;
  }
  return found.length ? found : { error: `no popular video with a Chinese track (code ${popular.code})` };
};

/** A popular multi-part video whose second part has a Chinese track (or, failing that, any multi-part one). */
const PICK_PARTS = async () => {
  const get = async (url) => (await fetch(url, { credentials: 'include' })).json();
  let fallback;
  for (let pn = 1; pn <= 6; pn++) {
    const popular = await get(`https://api.bilibili.com/x/web-interface/popular?ps=50&pn=${pn}`);
    for (const v of popular.data?.list ?? []) {
      if (v.videos < 2 || v.redirect_url) continue;
      const view = await get(`https://api.bilibili.com/x/web-interface/view?aid=${v.aid}`);
      const p2 = view.data?.pages?.[1];
      if (!p2 || p2.duration < 30) continue;
      const dm = await get(`https://api.bilibili.com/x/v2/dm/view?type=1&oid=${p2.cid}&pid=${v.aid}`);
      const subs = (dm.data?.subtitle?.subtitles ?? []).map((s) => s.lan);
      const pick = { bvid: v.bvid, aid: v.aid, cid2: p2.cid, part2: p2.part, title: v.title, subs };
      if (subs.some((s) => /zh/.test(s))) return pick;
      fallback ??= pick;
    }
  }
  return fallback ?? { error: 'no multi-part video on the popular list' };
};

/** `dm/view` for a video, asked from the page; with `withCues`, the first Chinese track's lines. */
const TRACKS = async ([aid, cid, withCues]) => {
  const view = await (await fetch(`https://api.bilibili.com/x/v2/dm/view?type=1&oid=${cid}&pid=${aid}`, { credentials: 'include' })).json();
  const subs = view.data?.subtitle?.subtitles ?? [];
  const out = { code: view.code, tracks: subs.map((s) => `${s.lan} (${s.lan_doc})`) };
  const zh = subs.find((s) => s.lan === 'ai-zh') ?? subs.find((s) => /zh/.test(s.lan));
  if (withCues && zh) {
    const bcc = await (await fetch(zh.subtitle_url.replace(/^(https?:)?\/\//, 'https://'))).json();
    out.cues = bcc.body.length;
    out.texts = bcc.body.map((c) => c.content.replace(/\s/g, ''));
    // A line of at least 1.5 s, from 8 s on, to mine.
    out.pick = bcc.body.find((c) => c.from >= 8 && c.to - c.from >= 1.5 && /[一-鿿]{3}/.test(c.content)) ?? bcc.body[0];
    out.chinese = /[一-鿿]{3}/.test(out.pick?.content ?? '');
  }
  return out;
};

/** The episode's aid and cid, from the season API, asked from the page. */
const EPISODE = async (epId) => {
  const season = await (await fetch(`https://api.bilibili.com/pgc/view/web/season?ep_id=${epId}`, { credentials: 'include' })).json();
  const ep = season.result?.episodes?.find((e) => e.ep_id === epId || e.id === epId);
  if (!ep) return { error: `no episode ${epId} (code ${season.code})` };
  const play = await (await fetch(`https://api.bilibili.com/pgc/player/web/playurl?ep_id=${epId}&cid=${ep.cid}&fnval=16&qn=32`, { credentials: 'include' })).json();
  return { aid: ep.aid, cid: ep.cid, title: `${season.result.title} ${ep.show_title ?? ep.title}`.trim(), playable: play.code === 0 && !play.result?.is_preview };
};

/** The line as written, without the reading mitaii adds above or after it. */
const LINE_TEXT = () => {
  const line = document.querySelector('[data-mitaii="overlay"]')?.shadowRoot?.querySelector('.line');
  if (!line) return '';
  const copy = line.cloneNode(true);
  copy.querySelectorAll('rt, rp, .reading').forEach((x) => x.remove());
  return copy.textContent;
};

/** The playing video, the player, and mitaii's overlay. */
const STATE = () => {
  const v = [...document.querySelectorAll('video')].filter((x) => x.currentSrc).sort((x, y) => y.clientWidth * y.clientHeight - x.clientWidth * x.clientHeight)[0];
  const host = document.querySelector('[data-mitaii="overlay"]');
  const r = host?.shadowRoot;
  const line = r?.querySelector('.line');
  let text = '';
  if (line) { const copy = line.cloneNode(true); copy.querySelectorAll('rt, rp, .reading').forEach((x) => x.remove()); text = copy.textContent; }
  let manifest;
  try { manifest = window.player?.getManifest?.(); } catch { /* not ready */ }
  return {
    t: v?.currentTime ?? 0,
    paused: v?.paused ?? true,
    size: v ? `${v.videoWidth}×${v.videoHeight}` : '',
    src: (v?.currentSrc ?? '').slice(0, 60),
    mediaKeys: Boolean(v?.mediaKeys),
    overlay: Boolean(r),
    stamped: host?.dataset.e2e ?? '',
    inPlayer: Boolean(host?.closest('.bpx-player-video-area')),
    words: r ? r.querySelectorAll('.line .word').length : 0,
    line: text,
    message: r?.querySelector('.message:not([hidden])')?.textContent ?? '',
    toast: r?.querySelector('.toast.open')?.innerText.replace(/\n+/g, ' | ') ?? '',
    p: manifest?.p, cid: manifest?.cid, ep: manifest?.episodeId,
    url: location.href,
  };
};

/**
 * Mutes and plays the video (from `at` seconds, if given). Through the page's own player when it has
 * one (`window.player`): a bare `video.play()` before the player is ready is paused again by it (seen
 * in Firefox).
 */
const PLAY = async (at) => {
  const v = [...document.querySelectorAll('video')].filter((x) => x.currentSrc).sort((x, y) => y.clientWidth * y.clientHeight - x.clientWidth * x.clientHeight)[0];
  if (!v) return 0;
  v.muted = true;
  if (at != null) await new Promise((done) => { v.addEventListener('seeked', done, { once: true }); v.currentTime = at; setTimeout(done, 8000); });
  if (v.paused) {
    try { window.player?.play?.(); } catch { /* not this player */ }
    await new Promise((res) => setTimeout(res, 300));
    if (v.paused) await v.play().catch(() => {});
  }
  return v.readyState;
};

/** Can a canvas read the video's picture? */
const CANVAS = () => {
  const v = [...document.querySelectorAll('video')].filter((x) => x.currentSrc).sort((x, y) => y.clientWidth * y.clientHeight - x.clientWidth * x.clientHeight)[0];
  if (!v) return 'no video';
  try {
    const c = document.createElement('canvas');
    c.width = 32; c.height = 18;
    const x = c.getContext('2d');
    x.drawImage(v, 0, 0, 32, 18);
    const d = x.getImageData(0, 0, 32, 18).data;
    let sum = 0;
    for (let i = 0; i < d.length; i += 4) sum += d[i] + d[i + 1] + d[i + 2];
    const mean = Math.round(sum / (d.length / 4) / 3);
    return `readable, mean brightness ${mean}${mean < 4 ? ' (black)' : ''}`;
  } catch (e) {
    return `${e.name}: ${e.message}`.slice(0, 140);
  }
};

/** Hovers a word of the line and reads the popup. */
const LOOKUP = async () => {
  const pause = (ms) => new Promise((res) => setTimeout(res, ms));
  const r = document.querySelector('[data-mitaii="overlay"]').shadowRoot;
  const words = [...r.querySelectorAll('.line .word')];
  const word = words.find((w) => /[一-鿿]{2}/.test(w.textContent)) ?? words[0];
  r.querySelector('.stack').dispatchEvent(new MouseEvent('mouseenter'));
  word.dispatchEvent(new MouseEvent('mouseover', { bubbles: true }));
  await pause(1500);
  const p = r.querySelector('.popup');
  const out = { word: word.textContent, open: Boolean(p && getComputedStyle(p).display !== 'none' && p.innerText.trim()), text: p?.innerText.split('\n').slice(0, 4).join(' | ') ?? '' };
  word.dispatchEvent(new MouseEvent('mouseout', { bubbles: true }));
  r.querySelector('.stack').dispatchEvent(new MouseEvent('mouseleave'));
  await pause(400);
  return out;
};

/** Presses E with a line up and waits for the "saved" toast. */
const MINE = async () => {
  const r = document.querySelector('[data-mitaii="overlay"]').shadowRoot;
  const copy = r.querySelector('.line').cloneNode(true);
  copy.querySelectorAll('rt, rp, .reading').forEach((x) => x.remove());
  const line = copy.textContent;
  document.dispatchEvent(new KeyboardEvent('keydown', { key: 'e', code: 'KeyE', bubbles: true }));
  let toast = '';
  for (let i = 0; i < 60 && !/saved/i.test(toast); i++) { await new Promise((res) => setTimeout(res, 100)); toast = r.querySelector('.toast.open')?.innerText.replace(/\n+/g, ' | ') ?? ''; }
  return { line, toast };
};

/**
 * Where the line is and what covers it: the element at the middle of the line (the overlay's host
 * when nothing is on top), the line against the control bar, and the fullscreen element.
 */
const COVER = () => {
  const host = document.querySelector('[data-mitaii="overlay"]');
  const r = host?.shadowRoot;
  const line = r?.querySelector('.line');
  if (!line) return { error: 'no line' };
  const box = line.getBoundingClientRect();
  const area = document.querySelector('.bpx-player-video-area').getBoundingClientRect();
  const bar = document.querySelector('.bpx-player-control-wrap')?.getBoundingClientRect();
  const at = document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2);
  const container = document.querySelector('.bpx-player-container');
  return {
    words: r.querySelectorAll('.line .word').length,
    onTop: at === host,
    atMiddle: at === host ? 'overlay' : `${at?.tagName.toLowerCase()}.${[...(at?.classList ?? [])].join('.')}`,
    lineBottom: Math.round(box.bottom),
    barTop: bar ? Math.round(bar.top) : null,
    clearOfBar: !bar || box.bottom <= bar.top + 1,
    insideArea: box.top >= area.top - 1 && box.bottom <= area.bottom + 1,
    area: `${Math.round(area.width)}×${Math.round(area.height)}`,
    fullscreen: document.fullscreenElement ? `${document.fullscreenElement.className.split(' ')[0]}${document.fullscreenElement.contains(host) ? ' (holds the overlay)' : ' (WITHOUT the overlay)'}` : '',
    web: container?.dataset.screen ?? [...(container?.classList ?? [])].find((c) => /web|full/.test(c)) ?? '',
  };
};

/** The card's picture (how bright, from the video or the poster) and sound (length, loudness), read back. */
async function cardMedia(sceneId) {
  return h.inExtension(async (sceneId) => {
    const db = await new Promise((res) => { const r = indexedDB.open('mitaii'); r.onsuccess = () => res(r.result); });
    const m = await new Promise((res) => { const r = db.transaction('media').objectStore('media').get(sceneId); r.onsuccess = () => res(r.result); }); /* MINE-25: frames are files now */ for (const x of [m]) if (x && !x.data && x.frame instanceof Blob) x.data = await new Promise((ok) => { const fr = new FileReader(); fr.onload = () => ok(fr.result); fr.readAsDataURL(x.frame); });
    db.close();
    const out = { frameSource: m?.frameSource ?? (m?.data ? 'video' : 'none') };
    if (m?.data) {
      const img = await createImageBitmap(await (await fetch(m.data)).blob());
      const canvas = new OffscreenCanvas(64, 36);
      const ctx = canvas.getContext('2d');
      ctx.drawImage(img, 0, 0, 64, 36);
      const px = ctx.getImageData(0, 0, 64, 36).data;
      let sum = 0;
      for (let i = 0; i < px.length; i += 4) sum += (px[i] + px[i + 1] + px[i + 2]) / 3;
      Object.assign(out, { brightness: Math.round(sum / (px.length / 4)), size: `${img.width}×${img.height}` });
    }
    if (m?.audio?.data) {
      const decoded = await new OfflineAudioContext(1, 1, 48000).decodeAudioData(await (await fetch(m.audio.data)).arrayBuffer());
      const ch = decoded.getChannelData(0);
      let sum = 0;
      for (const x of ch) sum += x * x;
      Object.assign(out, { ms: Math.round(decoded.duration * 1000), rms: Number(Math.sqrt(sum / ch.length).toFixed(4)) });
    }
    return out;
  }, sceneId);
}

const norm = (s) => s.replace(/\s/g, '');

/** Opens a Bilibili page and plays it until it is past `seconds`. */
async function openAndPlay(name, url, part, seconds = 4) {
  await h.open(url);
  await sleep(1500);
  const now = (await b.tabs()).find((u) => u.includes('bilibili.com'));
  if (now && !now.includes(url.replace(/^https:\/\/www\.bilibili\.com\//, '').replace(/[/?].*$/, ''))) h.note(`${url} moved to ${now}`);
  await h.until(() => h.evaluate(part, () => ([...document.querySelectorAll('video')].some((v) => v.currentSrc) ? 1 : null)), `${name}: no playing video on the page`, 45);
  await sleep(3000); // the page's player sets itself up
  await h.evaluate(part, PLAY, null);
  return h.until(async () => { await h.evaluate(part, PLAY, null); const s = await h.evaluate(part, STATE); return s.t > seconds ? s : { error: JSON.stringify(s) }; }, `${name}: the video did not play`, 60);
}

/** Waits for a line from `texts` (the track's lines) over the video, from `from` seconds. */
async function lineFrom(name, part, texts, from) {
  if (from != null) await h.evaluate(part, PLAY, from);
  return h.until(async () => {
    await h.evaluate(part, PLAY, null);
    const s = await h.evaluate(part, STATE);
    return s.words > 0 && texts.includes(norm(s.line)) ? s : { error: JSON.stringify(s) };
  }, `${name}: no line from Bilibili’s track over the video`, 45);
}

/** Mines the line that is up and returns the card with its media, waiting for its sound. */
async function mineCard(part) {
  const mined = await h.evaluate(part, MINE);
  let card;
  for (let i = 0; i < 40; i++) {
    card = (await h.records('cards')).filter((c) => c.kind === 'sentence').find((c) => norm(c.scenes.at(-1).sentence) === norm(mined.line));
    if (card && card.scenes.at(-1).hasAudio !== undefined) break;
    await sleep(500);
  }
  assert.ok(card, `E saved no card for “${mined.line}” (toast “${mined.toast}”)`);
  const scene = card.scenes.at(-1);
  return { mined, scene, media: await cardMedia(scene.id) };
}

try {
  await sleep(1500);
  await h.extensionOrigin();
  await h.inExtension(async () => { await (globalThis.browser ?? chrome).storage.local.set({ sites: { hosts: ['bilibili.com'], all: false } }); return 1; });
  await h.open('https://www.bilibili.com/');
  await sleep(2000);

  if (h.wants('video') || h.wants('screen')) {
    h.step = 'video';
    const candidates = await h.evaluate('bilibili.com', PICK);
    if (candidates.error) throw new Error(candidates.error);
    let picked;
    let tracks;
    for (const c of candidates) {
      picked = c;
      tracks = await h.evaluate('bilibili.com', TRACKS, [c.aid, c.cid, true]);
      if (tracks.chinese) break;
    }
    // The driver's only Bilibili tab: some videos move to another address after loading (seen with
    // BV1eBUPzCEfz, which ends up at an address without its id).
    const part = 'www.bilibili.com';
    h.note(`normal video ${picked.bvid} “${picked.title}” (${picked.duration} s): dm/view lists ${tracks.tracks.join(', ')}; the Chinese file has ${tracks.cues} lines`);
    const playing = await openAndPlay('video', `https://www.bilibili.com/video/${picked.bvid}`, part);
    facts.video = { picked: `${picked.bvid} ${picked.title}`, tracks: tracks.tracks, video: `${playing.size}, ${playing.src.startsWith('blob:') ? 'Media Source (blob:)' : playing.src}, mediaKeys ${playing.mediaKeys}`, canvas: await h.evaluate(part, CANVAS) };
    const shown = await lineFrom('video', part, tracks.texts, Math.max(0, tracks.pick.from - 1.2));
    assert.ok(shown.inPlayer, 'the overlay is not inside Bilibili’s player');
    h.say('line from Bilibili’s track', `“${shown.line}” at ${shown.t.toFixed(1)} s (${shown.words} words); ${facts.video.video}; canvas ${facts.video.canvas}`);
    await h.shot(part, 'video-line');

    if (h.wants('video')) {
      h.step = 'lookup';
      await h.evaluate(part, () => { const v = document.querySelector('.bpx-player-video-area video'); v.pause(); return 1; });
      const looked = await h.evaluate(part, LOOKUP);
      assert.ok(looked.open, `hovering “${looked.word}” opened no popup`);
      h.say('lookup', `${looked.word}: ${looked.text}`);
      await h.shot(part, 'video-lookup');

      h.step = 'mine';
      // Play from just before the line, so the rolling recording holds all of it.
      await lineFrom('mine', part, [norm(tracks.pick.content)], Math.max(0, tracks.pick.from - 1.5));
      await sleep(Math.max(0, (tracks.pick.to - tracks.pick.from) * 1000 - 600));
      const { mined, scene, media } = await mineCard(part);
      facts.video.card = { line: mined.line, source: scene.source, ...media, hasAudio: scene.hasAudio };
      assert.equal(scene.source.site, 'bilibili');
      assert.equal(scene.source.id, picked.bvid);
      assert.equal(scene.source.url, `https://www.bilibili.com/video/${picked.bvid}/`);
      assert.equal(media.frameSource, 'video', `the card's picture is not from the video: ${JSON.stringify(media)}`);
      assert.ok(media.brightness > 3, `the card's picture is black: ${JSON.stringify(media)}`);
      assert.ok(scene.hasAudio && media.ms > 500 && media.rms > 0.005, `the card has no sound: ${JSON.stringify(media)}`);
      h.say('card', `“${mined.line}” from ${scene.source.site} ${scene.source.id} “${scene.source.title}”; picture ${media.size} brightness ${media.brightness}; sound ${media.ms} ms RMS ${media.rms}`);
    }

    if (h.wants('screen')) {
      h.step = 'web fullscreen';
      await lineFrom('screen', part, tracks.texts, null);
      const normal = await h.until(() => h.evaluate(part, COVER), 'no line to measure', 20);
      await h.evaluate(part, () => { document.querySelector('.bpx-player-ctrl-web')?.click(); return 1; });
      await sleep(1500);
      const web = await h.until(async () => { const c = await h.evaluate(part, COVER); return c.words && c.area !== normal.area ? c : { error: JSON.stringify(c) }; }, 'web-fullscreen did not enlarge the player, or the line went', 20);
      await h.shot(part, 'web-fullscreen');
      assert.ok(web.onTop && web.clearOfBar && web.insideArea, `web-fullscreen: the line is covered or misplaced: ${JSON.stringify(web)}`);
      h.say('web fullscreen', `player ${normal.area} → ${web.area}; line bottom ${web.lineBottom}, control bar from ${web.barTop}; nothing on top of the line`);
      await h.evaluate(part, () => { document.querySelector('.bpx-player-ctrl-web')?.click(); return 1; });
      await sleep(1500);

      h.step = 'fullscreen';
      await h.evaluate(part, () => { document.querySelector('.bpx-player-ctrl-full')?.click(); return 1; });
      await sleep(2500);
      // Firefox driven from script: the player's button does nothing there, so ask for the element it
      // makes fullscreen in Chromium (the player container) directly; the test profile allows that.
      // As media.mjs does: the tab and its window must have focus first.
      if (!(await h.evaluate(part, () => Boolean(document.fullscreenElement)))) {
        await h.inExtension(async () => {
          const api = globalThis.browser ?? chrome;
          const [tab] = await api.tabs.query({ url: '*://*.bilibili.com/*' });
          const within = (p) => Promise.race([p, new Promise((res) => setTimeout(res, 3000))]);
          if (tab) { await within(api.tabs.update(tab.id, { active: true })); await within(api.windows.update(tab.windowId, { focused: true })); }
          return 1;
        });
        await sleep(500);
      }
      const how = await h.evaluate(part, async () => {
        if (document.fullscreenElement) return 'the player’s fullscreen button';
        window.focus();
        await new Promise((res) => setTimeout(res, 200));
        const asked = document.querySelector('.bpx-player-container').requestFullscreen().then(() => 'granted', (e) => `denied: ${e.message}`);
        const answer = await Promise.race([asked, new Promise((res) => setTimeout(() => res('no answer within 5 s'), 5000))]);
        return `requestFullscreen() on the player container (${answer})`;
      });
      h.note(`fullscreen asked through ${how}`);
      const full = await h.until(async () => { const c = await h.evaluate(part, COVER); return c.fullscreen && c.words ? c : { error: JSON.stringify(c) }; }, 'the player did not go fullscreen with a line', 20).catch((e) => ({ error: e.message }));
      if (full.error) h.skip('fullscreen', `the browser did not enter fullscreen from script here (${full.error.slice(0, 200)})`);
      else {
        await h.shot(part, 'fullscreen');
        assert.ok(/holds the overlay/.test(full.fullscreen), `fullscreen without the overlay: ${JSON.stringify(full)}`);
        assert.ok(full.onTop && full.clearOfBar && full.insideArea, `fullscreen: the line is covered or misplaced: ${JSON.stringify(full)}`);
        h.say('fullscreen', `${how}: ${full.fullscreen}, player ${full.area}; line bottom ${full.lineBottom}, control bar from ${full.barTop}; nothing on top of the line`);
      }
      await h.evaluate(part, async () => { if (document.fullscreenElement) await document.exitFullscreen().catch(() => {}); return 1; });
    }
  }

  if (h.wants('parts')) {
    h.step = 'parts';
    const pick = await h.evaluate('bilibili.com', PICK_PARTS);
    if (pick.error) throw new Error(pick.error);
    h.note(`multi-part video ${pick.bvid} “${pick.title}”; part 2 “${pick.part2}” lists ${pick.subs.length ? pick.subs.join(', ') : 'no tracks'}`);
    const part = 'www.bilibili.com';
    await openAndPlay('parts', `https://www.bilibili.com/video/${pick.bvid}/?p=1`, part, 2);
    await h.until(async () => { const s = await h.evaluate(part, STATE); return s.overlay ? s : { error: JSON.stringify(s) }; }, 'part 1: no overlay', 30);
    await h.evaluate(part, () => { document.querySelector('[data-mitaii="overlay"]').dataset.e2e = 'part1'; return 1; });
    const clicked = await h.evaluate(part, () => { const items = [...document.querySelectorAll('[class*="pod__item"]')]; const el = items[1]?.querySelector('[class*="title"]') ?? items[1]; el?.click(); return items.length; });
    assert.ok(clicked > 1, 'no part list to click');
    const tracks2 = pick.subs.some((s) => /zh/.test(s)) ? await h.evaluate(part, TRACKS, [pick.aid, pick.cid2, true]) : undefined;
    const second = await h.until(async () => {
      await h.evaluate(part, PLAY, null);
      const s = await h.evaluate(part, STATE);
      const fresh = s.overlay && s.stamped !== 'part1' && s.p === 2 && s.cid === pick.cid2;
      return fresh && (tracks2 ? s.words > 0 && tracks2.texts.includes(norm(s.line)) : s.message) ? s : { error: JSON.stringify(s) };
    }, 'part 2 did not start a new overlay with its own lines or message', 60);
    h.say('part switch', `new overlay on part 2 (${second.url.replace(/^https:\/\/www\.bilibili\.com/, '')}); ${tracks2 ? `line “${second.line}”` : `message “${second.message}”`}`);
    if (!tracks2) h.skip('part card', 'part 2 of the only multi-part video found has no track to mine');
    else {
      await lineFrom('part card', part, [norm(tracks2.pick.content)], Math.max(0, tracks2.pick.from - 1.5));
      await sleep(Math.max(0, (tracks2.pick.to - tracks2.pick.from) * 1000 - 600));
      const { mined, scene, media } = await mineCard(part);
      assert.equal(scene.source.id, `${pick.bvid}:p2`);
      assert.equal(scene.source.url, `https://www.bilibili.com/video/${pick.bvid}/?p=2`);
      h.say('part card', `“${mined.line}” → ${scene.source.id} “${scene.source.title}”, picture ${media.frameSource} ${media.size ?? ''}, sound ${media.ms ?? 0} ms`);

      h.step = 'replay';
      const seconds = Math.max(0, Math.floor(scene.source.startMs / 1000) - 1);
      const moment = `${scene.source.url}&t=${seconds}`;
      await h.open(moment);
      const at = await h.until(async () => { await h.evaluate(part, PLAY, null); const s = await h.evaluate(part, STATE); return s.p === 2 && s.t >= seconds - 1 && s.t < seconds + 15 ? s : { error: JSON.stringify(s) }; }, `Replay the moment (${moment}) did not open part 2 at ${seconds} s`, 45);
      h.say('replay the moment', `${moment.replace(/^https:\/\/www\.bilibili\.com/, '')} opened part ${at.p} at ${at.t.toFixed(1)} s`);
    }
  }

  if (h.wants('bangumi')) {
    h.step = 'bangumi';
    let chosen;
    for (const epId of NO_TRACK_EPISODES) {
      const ep = await h.evaluate('bilibili.com', EPISODE, epId).catch((e) => ({ error: e.message }));
      if (ep.error || !ep.playable) { h.note(`ep${epId}: ${ep.error ?? 'does not play logged out here'}`); continue; }
      const tracks = await h.evaluate('bilibili.com', TRACKS, [ep.aid, ep.cid, false]);
      if (tracks.tracks.length) { h.note(`ep${epId}: has tracks now (${tracks.tracks.join(', ')})`); continue; }
      chosen = { epId, ...ep };
      break;
    }
    if (!chosen) h.skip('bangumi without a track', `none of ep${NO_TRACK_EPISODES.join(', ep')} plays without a track from here`);
    else {
      const part = `bangumi/play/ep${chosen.epId}`;
      await openAndPlay('bangumi', `https://www.bilibili.com/bangumi/play/ep${chosen.epId}`, part, 2);
      const said = await h.until(async () => {
        const s = await h.evaluate(part, STATE);
        return /no subtitle track on Bilibili/.test(s.message) || /picture/i.test(`${s.message} ${s.toast}`) ? s : { error: JSON.stringify(s) };
      }, 'the episode with no track gave no message', 40);
      facts.bangumi = { episode: `ep${chosen.epId} ${chosen.title}`, canvas: await h.evaluate(part, CANVAS), said: said.message || said.toast };
      await h.shot(part, 'bangumi-message');
      h.say('bangumi without a track', `ep${chosen.epId} “${chosen.title}”: “${said.message || said.toast}”; canvas ${facts.bangumi.canvas}`);
    }
  }

  console.log(`\nfacts (${b.version}):\n${JSON.stringify(facts, null, 1)}`);
  console.log(`\nall checks passed: ${h.results.join(', ')}`);
} catch (error) {
  console.error(`\n✗ failed at ${h.step}: ${error.message}`);
  if (process.env.E2E_DEBUG) console.error(error.stack);
  console.log(JSON.stringify(facts, null, 1));
  process.exitCode = 1;
} finally {
  await b.close();
  site.close();
}
