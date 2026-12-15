// Bilibili, logged out, with mitaii turned on for the site (W29, for SUB-43/SUB-44 and
// docs/burned-in-subtitles.md). Facts, not a feature check: there is no Bilibili adapter yet.
//
// For a normal video (the first one on Bilibili's popular list with a Chinese subtitle track) and a
// free bangumi episode (罗小黑战记 episode 1):
//
// - overlay   what mitaii shows today, before anything is dropped (expected: nothing usable)
// - tracks    whether the page itself asks `/x/v2/dm/view`, and what `dm/view` lists when asked
//             from the page (logged out, with the page's cookies)
// - frames    whether the <video>'s picture can be drawn to a canvas and read: in the page; in
//             mitaii's content script (Chromium, through the DevTools protocol); and in both browsers
//             by mitaii itself, by mining a card from a subtitle file dropped on the video (the track
//             converted from Bilibili's BCC JSON, or placeholder lines where there is none) and
//             reading the card's picture and sound back
//
//   node bilibili.mjs <chromium|firefox> [--shots dir] [--only video,bangumi] [--no-build]
import { setUp, sleep } from './lib/harness.mjs';

const BANGUMI = { url: 'https://www.bilibili.com/bangumi/play/ep32374', part: 'bangumi/play/ep32374', epId: 32374, title: '罗小黑战记 第1集' };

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
    if (v.duration < 60 || v.duration > 1800) continue;
    const view = await get(`https://api.bilibili.com/x/v2/dm/view?type=1&oid=${v.cid}&pid=${v.aid}`);
    const subs = view.data?.subtitle?.subtitles ?? [];
    if (subs.some((s) => /zh/.test(s.lan))) found.push({ bvid: v.bvid, aid: v.aid, cid: v.cid, title: v.title, duration: v.duration });
    if (found.length >= 5) break;
  }
  return found.length ? found : { error: `no popular video with a Chinese track (code ${popular.code})` };
};

/** `dm/view` for a video, asked from the page; with `withCues`, the first Chinese track's file turned into SRT. */
const TRACKS = async ([aid, cid, withCues]) => {
  const view = await (await fetch(`https://api.bilibili.com/x/v2/dm/view?type=1&oid=${cid}&pid=${aid}`, { credentials: 'include' })).json();
  const subs = view.data?.subtitle?.subtitles ?? [];
  const out = { code: view.code, tracks: subs.map((s) => `${s.lan} (${s.lan_doc})`) };
  const zh = subs.find((s) => s.lan === 'ai-zh') ?? subs.find((s) => /zh/.test(s.lan));
  if (withCues && zh) {
    // Listed as http:// (or //): an https page cannot fetch that.
    const url = zh.subtitle_url.replace(/^(https?:)?\/\//, 'https://');
    out.listedUrl = zh.subtitle_url.slice(0, 40);
    const res = await fetch(url);
    out.cors = res.headers.get('access-control-allow-origin');
    const bcc = await res.json();
    const stamp = (s) => new Date(Math.round(s * 1000)).toISOString().slice(11, 23).replace('.', ',');
    out.cues = bcc.body.length;
    out.first = bcc.body.slice(0, 3).map((c) => `${c.from}–${c.to} ${c.content}`);
    // A line of at least 1.5 s, from 8 s on, to mine.
    out.pick = bcc.body.find((c) => c.from >= 8 && c.to - c.from >= 1.5 && /[\u4e00-\u9fff]{3}/.test(c.content));
    out.chinese = Boolean(out.pick);
    out.pick ??= bcc.body[0];
    out.srt = bcc.body.map((c, i) => `${i + 1}\n${stamp(c.from)} --> ${stamp(c.to)}\n${c.content}\n`).join('\n');
  }
  return out;
};

/** The episode's aid and cid, from the season API, asked from the page. */
const EPISODE = async (epId) => {
  const season = await (await fetch(`https://api.bilibili.com/pgc/view/web/season?ep_id=${epId}`, { credentials: 'include' })).json();
  const ep = season.result?.episodes?.find((e) => e.ep_id === epId || e.id === epId);
  return ep ? { aid: ep.aid, cid: ep.cid, title: `${season.result.title} ${ep.title} ${ep.long_title ?? ''}`.trim(), badge: ep.badge ?? '' } : { error: `no episode ${epId} (code ${season.code})` };
};

/** What the player's own `/x/player/wbi/v2` answer lists as subtitles (asked again from the page, same URL). */
const PLAYER_V2 = async () => {
  const url = performance.getEntriesByType('resource').map((e) => e.name).find((u) => /\/x\/player\/(wbi\/)?v2/.test(u));
  if (!url) return 'the page did not ask /x/player/wbi/v2';
  const j = await (await fetch(url, { credentials: 'include' })).json();
  const sub = j.data?.subtitle ?? {};
  const list = sub.subtitles ?? [];
  return `code ${j.code}; login ${j.data?.login_mid ? 'yes' : 'no'}; need_login_subtitle ${j.data?.need_login_subtitle}; ${list.length} tracks${list.length ? ` (${list.map((x) => `${x.lan}${x.subtitle_url ? '' : ' without url'}`).join(', ')})` : ''}`;
};

/** The line as written, without the reading mitaii adds above or after it. */
const LINE_TEXT = () => {
  const line = document.querySelector('[data-mitaii="overlay"]')?.shadowRoot?.querySelector('.line');
  if (!line) return '';
  const copy = line.cloneNode(true);
  copy.querySelectorAll('rt, rp, .reading').forEach((x) => x.remove());
  return copy.textContent;
};

/** The playing video, the page's own subtitle requests, and mitaii's overlay. */
const STATE = () => {
  const v = [...document.querySelectorAll('video')].filter((x) => x.currentSrc).sort((x, y) => y.clientWidth * y.clientHeight - x.clientWidth * x.clientHeight)[0];
  const host = document.querySelector('[data-mitaii="overlay"]');
  const r = host?.shadowRoot;
  const requests = performance.getEntriesByType('resource').map((e) => e.name);
  return {
    t: v?.currentTime ?? 0,
    paused: v?.paused ?? true,
    ready: v?.readyState ?? 0,
    size: v ? `${v.videoWidth}×${v.videoHeight}` : '',
    src: (v?.currentSrc ?? '').slice(0, 60),
    mediaKeys: Boolean(v?.mediaKeys),
    overlay: Boolean(r),
    words: r ? r.querySelectorAll('.line .word').length : 0,
    line: r?.querySelector('.line')?.textContent ?? '',
    message: r?.querySelector('.message:not([hidden])')?.textContent ?? '',
    toast: r?.querySelector('.toast.open')?.innerText.replace(/\n+/g, ' | ') ?? '',
    dmView: requests.filter((u) => u.includes('/x/v2/dm/view')).map((u) => u.replace(/^https:\/\/api\.bilibili\.com/, '').slice(0, 90)),
    playerV2: requests.filter((u) => /\/x\/player\/(wbi\/)?v2/.test(u)).length,
    subtitleFiles: requests.filter((u) => /aisubtitle|\/bfs\/subtitle|subtitle.*\.json/.test(u)).length,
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

/** Drops a subtitle file on the video, as a learner would. */
const DROP = ([name, text]) => {
  const v = [...document.querySelectorAll('video')].filter((x) => x.currentSrc).sort((x, y) => y.clientWidth * y.clientHeight - x.clientWidth * x.clientHeight)[0];
  const r = v.getBoundingClientRect();
  const dt = new DataTransfer();
  dt.items.add(new File([text], name));
  const at = { bubbles: true, cancelable: true, clientX: r.left + r.width / 2, clientY: r.top + r.height / 2, dataTransfer: dt };
  v.dispatchEvent(new DragEvent('dragover', at));
  v.dispatchEvent(new DragEvent('drop', at));
  return 1;
};

/** Chromium: runs `fn` in mitaii's content-script world of the tab (DevTools protocol). */
async function inContentScript(urlPart, fn) {
  const page = (await b.browser.pages()).find((p) => p.url().includes(urlPart));
  const session = await page.createCDPSession();
  const contexts = [];
  session.on('Runtime.executionContextCreated', (e) => contexts.push(e.context));
  await session.send('Runtime.enable');
  await sleep(300);
  const ctx = contexts.find((c) => c.origin?.startsWith('chrome-extension://') && c.auxData?.frameId === page.mainFrame()._id);
  if (!ctx) { await session.detach(); return 'no content-script world found'; }
  const reply = await session.send('Runtime.evaluate', { expression: `(${fn})()`, contextId: ctx.id, returnByValue: true });
  await session.detach();
  return reply.exceptionDetails ? `error ${reply.exceptionDetails.text}` : reply.result.value;
}

/** The card's picture (how bright, from the video or the poster) and sound (length, loudness), read back. */
async function cardMedia(sceneId) {
  return h.inExtension(async (sceneId) => {
    const db = await new Promise((res) => { const r = indexedDB.open('mitaii'); r.onsuccess = () => res(r.result); });
    const m = await new Promise((res) => { const r = db.transaction('media').objectStore('media').get(sceneId); r.onsuccess = () => res(r.result); });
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

/**
 * Opens a Bilibili page, plays it, and reports the overlay, the page's track requests and the canvas
 * reads; then drops `srt` on the video and mines the line at `pick` to see mitaii read a frame itself.
 */
async function visit(name, url, part, { aid, cid, srt, pick }) {
  const out = {};
  await h.open(url);
  await h.until(() => h.evaluate(part, () => ([...document.querySelectorAll('video')].some((v) => v.currentSrc) ? 1 : null)), `${name}: no playing video on the page`, 45);
  await sleep(3000); // the page's player sets itself up
  await h.evaluate(part, PLAY, null);
  const playing = await h.until(async () => { await h.evaluate(part, PLAY, null); const s = await h.evaluate(part, STATE); return s.t > 6 ? s : { error: JSON.stringify(s) }; }, `${name}: the video did not play`, 60);
  out.video = `${playing.size}, ${playing.src.startsWith('blob:') ? 'Media Source (blob:)' : playing.src}, mediaKeys ${playing.mediaKeys}`;
  out.overlayBefore = playing.overlay ? (playing.line ? `line “${playing.line}”` : `overlay attached, no line; message “${playing.message || '(none)'}”`) : 'no overlay';
  out.pageAsked = `dm/view requests by the page: ${playing.dmView.length ? playing.dmView.join(', ') : 'none'}; player/v2 requests ${playing.playerV2}; subtitle files fetched ${playing.subtitleFiles}`;
  out.playerV2 = await h.evaluate(part, PLAYER_V2);
  out.canvasPage = await h.evaluate(part, CANVAS);
  if (b.name === 'chromium') out.canvasContentScript = await inContentScript(part, CANVAS);
  await h.shot(part, `${name}-playing`);

  // mitaii reads the frame itself: a dropped file gives it a line to mine.
  await h.evaluate(part, DROP, [`${name}.zh.srt`, srt]);
  await h.evaluate(part, PLAY, Math.max(0, pick.from - 1.2));
  const shown = await h.until(async () => { const s = await h.evaluate(part, STATE); return s.words > 0 && s.t > pick.from + 0.4 ? s : { error: JSON.stringify(s) }; }, `${name}: the dropped file shows no line`, 30);
  const mined = await h.evaluate(part, async () => {
    const r = document.querySelector('[data-mitaii="overlay"]').shadowRoot;
    const copy = r.querySelector('.line').cloneNode(true);
    copy.querySelectorAll('rt, rp, .reading').forEach((x) => x.remove());
    const line = copy.textContent;
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'e', code: 'KeyE', bubbles: true }));
    let toast = '';
    for (let i = 0; i < 60 && !/saved/i.test(toast); i++) { await new Promise((res) => setTimeout(res, 100)); toast = r.querySelector('.toast.open')?.innerText.replace(/\n+/g, ' | ') ?? ''; }
    return { line, toast };
  });
  await h.shot(part, `${name}-line`);
  const said = new Set();
  await h.until(async () => { const s = await h.evaluate(part, STATE); if (s.message) said.add(s.message); return s.t > pick.to + 1.5 ? s : { error: JSON.stringify(s) }; }, `${name}: the video stopped before the mined line ended`, 30).catch((e) => h.note(e.message));
  let card;
  for (let i = 0; i < 30; i++) {
    card = (await h.records('cards')).filter((c) => c.kind === 'sentence').find((c) => c.scenes[0].sentence.replace(/\s/g, '') === mined.line.replace(/\s/g, ''));
    if (card && card.scenes[0].hasAudio !== undefined) break;
    const s = await h.evaluate(part, STATE);
    if (s.message) said.add(s.message);
    await sleep(500);
  }
  out.line = `“${await h.evaluate(part, LINE_TEXT)}” at ${shown.t.toFixed(1)} s`;
  out.mined = card ? { line: mined.line, toast: mined.toast, ...(await cardMedia(card.scenes[0].id)), hasAudio: card.scenes[0].hasAudio, notes: [...said] } : { line: mined.line, toast: mined.toast, error: 'no card' };
  return out;
}

try {
  await sleep(1500);
  await h.extensionOrigin();
  await h.inExtension(async () => { await (globalThis.browser ?? chrome).storage.local.set({ sites: { hosts: ['bilibili.com'], all: false } }); return 1; });
  await h.open('https://www.bilibili.com/');
  await sleep(2000);

  if (h.wants('video')) {
    h.step = 'video';
    const candidates = await h.evaluate('bilibili.com', PICK);
    if (candidates.error) throw new Error(candidates.error);
    let picked;
    let tracks;
    for (const c of candidates) {
      picked = c;
      tracks = await h.evaluate('bilibili.com', TRACKS, [c.aid, c.cid, true]);
      if (tracks.chinese) break;
      h.note(`${c.bvid}: its Chinese track has no Chinese line to mine (${tracks.first?.[0] ?? 'empty'}); next`);
    }
    h.note(`normal video ${picked.bvid} “${picked.title}” (${picked.duration} s): dm/view from the page lists ${tracks.tracks.join(', ')}; the Chinese file (listed as ${tracks.listedUrl}…) has ${tracks.cues} lines, fetched from the page over https (the file server allows it)`);
    const seen = await visit('video', `https://www.bilibili.com/video/${picked.bvid}`, `video/${picked.bvid}`, { ...picked, srt: tracks.srt, pick: tracks.pick });
    facts.video = { picked: `${picked.bvid} ${picked.title}`, tracks: tracks.tracks, ...seen };
    for (const [k, v] of Object.entries(seen)) h.note(`${k}: ${typeof v === 'string' ? v : JSON.stringify(v)}`);
    h.say('normal video', `${seen.canvasPage}; mined card picture ${seen.mined.frameSource} ${seen.mined.size ?? ''} brightness ${seen.mined.brightness}, sound ${seen.mined.ms ?? 0} ms RMS ${seen.mined.rms ?? 0}`);
  }

  if (h.wants('bangumi')) {
    h.step = 'bangumi';
    const ep = await h.evaluate('bilibili.com', EPISODE, BANGUMI.epId);
    if (ep.error) throw new Error(ep.error);
    const tracks = await h.evaluate('bilibili.com', TRACKS, [ep.aid, ep.cid, true]);
    h.note(`bangumi ep${BANGUMI.epId} “${ep.title}” ${ep.badge}: dm/view from the page lists ${tracks.tracks.length ? tracks.tracks.join(', ') : 'no tracks'} (code ${tracks.code})`);
    // No track: placeholder lines, every 4 s from 4 s on, so mitaii has a line to mine and a frame to read.
    const stamp = (s) => new Date(s * 1000).toISOString().slice(11, 23).replace('.', ',');
    const srt = tracks.srt ?? Array.from({ length: 60 }, (_, i) => `${i + 1}\n${stamp(4 + i * 4)} --> ${stamp(7 + i * 4)}\n这是一个测试句子。\n`).join('\n');
    const pick = tracks.pick ?? { from: 20, to: 23 };
    const seen = await visit('bangumi', BANGUMI.url, BANGUMI.part, { ...ep, srt, pick });
    facts.bangumi = { episode: `ep${BANGUMI.epId} ${ep.title}`, tracks: tracks.tracks, ...seen };
    for (const [k, v] of Object.entries(seen)) h.note(`${k}: ${typeof v === 'string' ? v : JSON.stringify(v)}`);
    h.say('bangumi episode', `${seen.canvasPage}; mined card picture ${seen.mined.frameSource} ${seen.mined.size ?? ''} brightness ${seen.mined.brightness}, sound ${seen.mined.ms ?? 0} ms RMS ${seen.mined.rms ?? 0}`);
  }

  console.log(`\nfacts (${b.version}):\n${JSON.stringify(facts, null, 1)}`);
} catch (error) {
  console.error(`\n✗ failed at ${h.step}: ${error.message}`);
  if (process.env.E2E_DEBUG) console.error(error.stack);
  console.log(JSON.stringify(facts, null, 1));
  process.exitCode = 1;
} finally {
  await b.close();
  site.close();
}
