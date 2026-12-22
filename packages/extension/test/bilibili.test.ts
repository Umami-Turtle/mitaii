// @vitest-environment jsdom
/**
 * SUB-43 Bilibili: addresses, track lists and BCC files (shapes recorded from Bilibili on
 * 2026-12-15, logged out, with the keys in addresses replaced), the page-world half against a
 * stand-in player and stand-in answers, and the extension-world half filling a stand-in session.
 * No network.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { bilibiliMomentUrl, bilibiliVideoId, bilibiliVideoUrl, httpsUrl, isBilibiliHost, isBilibiliWatchPath } from '../lib/adapters/bilibili-urls.ts';
import { bccToCues, bestTrack, mergeTracks, orderTracks, tracksFromAnswer, type BilibiliTrack } from '../lib/adapters/bilibili-tracks.ts';
import { askBilibili, BILI_VIDEO_CHANGED, type BilibiliInfo, type BilibiliReply } from '../lib/adapters/bilibili-bridge.ts';
import { cleanTitle, installBilibiliPage, type PlayerManifest } from '../lib/adapters/bilibili-page.ts';

vi.mock('wxt/browser', () => ({ browser: { storage: { onChanged: { addListener() {} }, local: { get: async () => ({}), set: async () => {} } }, runtime: { sendMessage: async () => ({ ok: true }) } } }));
vi.mock('../lib/protocol.ts', () => ({ send: vi.fn(async () => true), loadSettings: async () => ({ enabled: true, targetLang: 'zh', nativeLang: 'en' }) }));
vi.mock('../lib/overlay/i18n.ts', () => ({
  ensureOverlayI18n: async () => {},
  languageNameOf: (code: string) => new Intl.DisplayNames(['en'], { type: 'language' }).of(code) ?? code,
}));
vi.mock('../lib/adapters/run.ts', () => ({ runAdapter: vi.fn(() => ({ stop() {}, restart: async () => {} })) }));

globalThis.ResizeObserver ??= class {
  observe() {}
  unobserve() {}
  disconnect() {}
} as unknown as typeof ResizeObserver;

const { bilibili, bilibiliTitle, trackLabel } = await import('../lib/adapters/bilibili.ts');
const { forgetPageProfile, PageProfile } = await import('../lib/adapters/profiles/use.ts');

// ---------------------------------------------------------------- recorded shapes

const AI_ZH = 'http://aisubtitle.hdslb.com/bfs/ai_subtitle/prod/1177544808270854429886600801b0c8423e830995e72d5a501ef64a78?auth_key=1797339219-k1-0-s1';
const AI_EN = 'http://aisubtitle.hdslb.com/bfs/ai_subtitle/prod/1a97812c1053c0f985a5c4c8b15fac06?auth_key=1797339219-k2-0-s2';

/** `/x/v2/dm/view?type=1&oid=44298866008&pid=117754480827085`, logged out (BV1uPCvzzEGC). */
const DM_VIEW = {
  code: 0,
  message: '0',
  data: {
    subtitle: {
      lan: '',
      lan_doc: '',
      subtitles: [
        { id: 2169634630343793200, id_str: '2169634630343793152', lan: 'ai-zh', lan_doc: '中文（自动生成）', subtitle_url: AI_ZH, type: 1, ai_type: 0, ai_status: 2, role: 0, video_detext: false, video_mouth_shape_change: false, subtitle_height: null },
        { id: 2171168590890650600, id_str: '2171168590890650624', lan: 'ai-en', lan_doc: '英语（自动翻译）', subtitle_url: AI_EN, type: 1, ai_type: 1, ai_status: 2, role: 0, video_detext: false, video_mouth_shape_change: false, subtitle_height: null },
      ],
      position: null,
      font_size_type: 0,
    },
  },
};

/** The player's `/x/player/wbi/v2` answer logged out: tracks exist but are not listed. */
const PLAYER_LOGGED_OUT = { code: 0, data: { login_mid: 0, need_login_subtitle: true, subtitle: { allow_submit: false, lan: '', lan_doc: '', subtitles: [] } } };

/** The same answer logged in, with an uploader track (shape per bilibili-API-collect). */
const PLAYER_LOGGED_IN = {
  code: 0,
  data: {
    login_mid: 12345,
    need_login_subtitle: false,
    subtitle: {
      subtitles: [
        { id: 1, id_str: '1', lan: 'zh-CN', lan_doc: '中文（中国）', subtitle_url: '//i0.hdslb.com/bfs/subtitle/uploader.json', ai_type: 0, ai_status: 0 },
        { id: 2169634630343793200, id_str: '2169634630343793152', lan: 'ai-zh', lan_doc: '中文（自动生成）', subtitle_url: '//aisubtitle.hdslb.com/bfs/ai_subtitle/prod/fresh?auth_key=1', ai_type: 0, ai_status: 2 },
      ],
    },
  },
};

/** A BCC file (`ai-zh`), shortened. */
const BCC = {
  font_size: 0.4,
  font_color: '#FFFFFF',
  background_alpha: 0.5,
  background_color: '#9C27B0',
  Stroke: 'none',
  type: 'AIsubtitle',
  lang: 'zh',
  version: 'v1.6.0.4',
  body: [
    { from: 3.48, to: 5.2, sid: 2, location: 2, content: '你们这些小巫师', music: 0 },
    { from: 0.6, to: 3.12, sid: 1, location: 2, content: '欢迎来到魔药课', music: 0 },
    { from: 5.2, to: 5.2, sid: 3, location: 2, content: '零长度', music: 0 },
    { from: 6, to: 8.5, sid: 4, location: 2, content: '  ', music: 0 },
    { from: 9, to: 11.25, sid: 5, location: 2, content: '第一行\n第二行', music: 0.2 },
  ],
};

const track = (over: Partial<BilibiliTrack>): BilibiliTrack => ({ key: over.key ?? `${over.kind}:${over.lang}`, lang: 'zh', name: 'x', url: 'https://x.invalid/a.json', kind: 'speech', ...over });

// ---------------------------------------------------------------- addresses

describe('Bilibili addresses', () => {
  it('knows which pages have the player', () => {
    for (const path of ['/video/BV1uPCvzzEGC', '/video/BV1uPCvzzEGC/', '/en/video/BV1uPCvzzEGC/', '/video/av170001', '/bangumi/play/ep32374', '/bangumi/play/ss1733', '/festival/2026bnj', '/list/watchlater', '/medialist/play/ml123'])
      expect(isBilibiliWatchPath(path), path).toBe(true);
    for (const path of ['/', '/v/popular/all', '/anime/', '/video/', '/bangumi/media/md28339', '/read/cv123'])
      expect(isBilibiliWatchPath(path), path).toBe(false);
    expect(isBilibiliHost('www.bilibili.com')).toBe(true);
    expect(isBilibiliHost('player.bilibili.com')).toBe(false);
  });

  it('names videos, parts and episodes, and starts them at a moment', () => {
    expect(bilibiliVideoId({ bvid: 'BV1uPCvzzEGC', aid: 1, p: 1 })).toBe('BV1uPCvzzEGC');
    expect(bilibiliVideoId({ bvid: 'BV1WBUAz9ERF', p: 2 })).toBe('BV1WBUAz9ERF:p2');
    expect(bilibiliVideoId({ aid: 170001, bvid: null })).toBe('av170001');
    expect(bilibiliVideoId({ aid: 1082731, epId: 32374, p: 1 })).toBe('ep32374');
    expect(bilibiliVideoUrl({ bvid: 'BV1WBUAz9ERF', p: 2 })).toBe('https://www.bilibili.com/video/BV1WBUAz9ERF/?p=2');
    expect(bilibiliVideoUrl({ bvid: 'BV1uPCvzzEGC', p: 1 })).toBe('https://www.bilibili.com/video/BV1uPCvzzEGC/');
    expect(bilibiliVideoUrl({ epId: 32374 })).toBe('https://www.bilibili.com/bangumi/play/ep32374');
    expect(bilibiliMomentUrl('https://www.bilibili.com/video/BV1WBUAz9ERF/?p=2', 83.7)).toBe('https://www.bilibili.com/video/BV1WBUAz9ERF/?p=2&t=83');
    expect(bilibiliMomentUrl('https://www.bilibili.com/bangumi/play/ep32374', 12)).toBe('https://www.bilibili.com/bangumi/play/ep32374?t=12');
  });

  it('turns listed subtitle addresses into https', () => {
    expect(httpsUrl(AI_ZH)).toMatch(/^https:\/\/aisubtitle\.hdslb\.com\//);
    expect(httpsUrl('//i0.hdslb.com/bfs/subtitle/a.json')).toBe('https://i0.hdslb.com/bfs/subtitle/a.json');
    expect(httpsUrl('https://a.invalid/x')).toBe('https://a.invalid/x');
  });
});

// ---------------------------------------------------------------- tracks

describe('Bilibili tracks', () => {
  it('reads dm/view: speech recognition and machine translation, over https', () => {
    const tracks = tracksFromAnswer(DM_VIEW);
    expect(tracks).toEqual([
      { key: '2169634630343793152', lang: 'zh', name: '中文（自动生成）', url: httpsUrl(AI_ZH), kind: 'speech' },
      { key: '2171168590890650624', lang: 'en', name: '英语（自动翻译）', url: httpsUrl(AI_EN), kind: 'translation' },
    ]);
  });

  it('reads the player answer: nothing logged out, uploader tracks logged in', () => {
    expect(tracksFromAnswer(PLAYER_LOGGED_OUT)).toEqual([]);
    expect(tracksFromAnswer({ code: -400, data: null })).toEqual([]);
    const tracks = tracksFromAnswer(PLAYER_LOGGED_IN);
    expect(tracks.map((t) => [t.kind, t.lang, t.url])).toEqual([
      ['uploader', 'zh-CN', 'https://i0.hdslb.com/bfs/subtitle/uploader.json'],
      ['speech', 'zh', 'https://aisubtitle.hdslb.com/bfs/ai_subtitle/prod/fresh?auth_key=1'],
    ]);
  });

  it('lists each track once when both lists have it', () => {
    const merged = mergeTracks(tracksFromAnswer(DM_VIEW), tracksFromAnswer(PLAYER_LOGGED_IN));
    expect(merged.map((t) => `${t.kind}:${t.lang}`)).toEqual(['speech:zh', 'translation:en', 'uploader:zh-CN']);
  });

  it('puts the learner’s language first, and an uploader track before the machine-made ones', () => {
    const tracks = [track({ kind: 'translation', lang: 'en' }), track({ kind: 'speech', lang: 'zh' }), track({ kind: 'uploader', lang: 'zh-CN' }), track({ kind: 'uploader', lang: 'en-US' })];
    expect(orderTracks(tracks, 'zh').map((t) => `${t.kind}:${t.lang}`)).toEqual(['uploader:zh-CN', 'speech:zh', 'uploader:en-US', 'translation:en']);
    expect(orderTracks(tracks, 'en').map((t) => `${t.kind}:${t.lang}`)).toEqual(['uploader:en-US', 'translation:en', 'uploader:zh-CN', 'speech:zh']);
    expect(bestTrack(tracks, 'zh')?.kind).toBe('uploader');
    expect(bestTrack(tracks, 'ja')).toBeUndefined();
  });

  it('turns a BCC file into cues in time order, without empty lines', () => {
    expect(bccToCues(JSON.stringify(BCC))).toEqual([
      { startMs: 600, endMs: 3120, text: '欢迎来到魔药课' },
      { startMs: 3480, endMs: 5200, text: '你们这些小巫师' },
      { startMs: 9000, endMs: 11250, text: '第一行\n第二行' },
    ]);
    expect(bccToCues({ body: [] })).toEqual([]);
    expect(() => bccToCues('{"code":-404}')).toThrow(/not a Bilibili subtitle file/);
  });
});

// ---------------------------------------------------------------- page-world half

interface Stand {
  manifest: PlayerManifest | undefined;
  answers: Record<string, unknown>;
  requests: { url: string; credentials?: RequestCredentials }[];
}

function standIn(): Stand {
  const stand: Stand = { manifest: { p: 1, aid: 117754480827085, cid: 44298866008, bvid: 'BV1uPCvzzEGC', seasonId: null, episodeId: null }, answers: {}, requests: [] };
  (window as unknown as { player: unknown }).player = { getManifest: () => stand.manifest };
  window.fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    stand.requests.push({ url, credentials: init?.credentials });
    const key = Object.keys(stand.answers).find((k) => url.includes(k));
    if (!key) return new Response('not found', { status: 404 });
    const body = stand.answers[key];
    return new Response(typeof body === 'string' ? body : JSON.stringify(body), { status: 200 });
  }) as typeof fetch;
  return stand;
}

describe('Bilibili page-world half', () => {
  let remove: (() => void) | undefined;
  let stand: Stand;
  const realFetch = window.fetch;

  beforeEach(() => {
    stand = standIn();
    stand.answers['/x/web-interface/view?aid=117754480827085'] = { code: 0, data: { title: '沈腾·斯内普在霍格沃茨的第一堂课', pages: [{ cid: 44298866008, page: 1, part: '沈腾·斯内普在霍格沃茨的第一堂课' }] } };
    stand.answers['/x/v2/dm/view'] = DM_VIEW;
    stand.answers['aisubtitle.hdslb.com'] = BCC;
  });
  afterEach(() => {
    remove?.();
    remove = undefined;
    window.fetch = realFetch;
    vi.useRealTimers();
  });

  it('says what is playing, with the video’s title', async () => {
    remove = installBilibiliPage({ poll: false });
    const reply = await askBilibili<Extract<BilibiliReply, { info: BilibiliInfo }>>({ cmd: 'info' });
    expect(reply).toMatchObject({ ok: true, info: { aid: 117754480827085, cid: 44298866008, bvid: 'BV1uPCvzzEGC', p: 1, epId: null, title: '沈腾·斯内普在霍格沃茨的第一堂课', parts: 1 } });
    expect(reply.info.partTitle).toBeUndefined();
  });

  it('names the part of a multi-part video and the episode of a series', async () => {
    stand.manifest = { p: 2, aid: 117788119144853, cid: 44462704719, bvid: 'BV1WBUAz9ERF', episodeId: null };
    stand.answers['/x/web-interface/view?aid=117788119144853'] = { code: 0, data: { title: '《原神》角色预告', pages: [{ cid: 44462639095, page: 1, part: '中' }, { cid: 44462704719, page: 2, part: '日' }] } };
    remove = installBilibiliPage({ poll: false });
    const part = await askBilibili<Extract<BilibiliReply, { info: BilibiliInfo }>>({ cmd: 'info' });
    expect(part.info).toMatchObject({ p: 2, parts: 2, partTitle: '日' });
    expect(bilibiliTitle(part.info)).toBe('《原神》角色预告 · P2 日');

    stand.manifest = { p: 1, aid: 1082731, cid: 34441989712, bvid: null, seasonId: 1733, episodeId: 32374 };
    stand.answers['/pgc/view/web/season?ep_id=32374'] = { code: 0, result: { title: '罗小黑战记', episodes: [{ ep_id: 32374, title: '1', long_title: '喵', show_title: '第1话 喵', aid: 1082731, cid: 34441989712 }], section: [] } };
    const ep = await askBilibili<Extract<BilibiliReply, { info: BilibiliInfo }>>({ cmd: 'info' });
    expect(ep.info).toMatchObject({ epId: 32374, title: '罗小黑战记', episodeTitle: '第1话 喵', episode: 1 });
    expect(bilibiliTitle(ep.info)).toBe('罗小黑战记 第1话 喵');
    expect(bilibiliVideoUrl(ep.info)).toBe('https://www.bilibili.com/bangumi/play/ep32374');
  });

  it('falls back to the page title when Bilibili’s answer fails, and waits for the player', async () => {
    delete stand.answers['/x/web-interface/view?aid=117754480827085'];
    document.title = '沈腾·斯内普在霍格沃茨的第一堂课_哔哩哔哩_bilibili';
    remove = installBilibiliPage({ poll: false });
    expect((await askBilibili<Extract<BilibiliReply, { info: BilibiliInfo }>>({ cmd: 'info' })).info.title).toBe('沈腾·斯内普在霍格沃茨的第一堂课');
    stand.manifest = undefined;
    expect(await askBilibili({ cmd: 'info' })).toEqual({ ok: false, error: 'the player is not ready' });
  });

  it('lists tracks from dm/view with the page’s cookies, and from the player’s own answer', async () => {
    remove = installBilibiliPage({ poll: false });
    // The player asks for its answer itself; the page-world half only reads it.
    stand.answers['/x/player/wbi/v2'] = PLAYER_LOGGED_IN;
    await window.fetch('https://api.bilibili.com/x/player/wbi/v2?aid=117754480827085&cid=44298866008&w_rid=abc&wts=1');
    await new Promise((r) => setTimeout(r, 0));
    const reply = await askBilibili<Extract<BilibiliReply, { tracks: BilibiliTrack[] }>>({ cmd: 'tracks', aid: 117754480827085, cid: 44298866008 });
    expect(reply.ok).toBe(true);
    expect(reply.tracks.map((t) => `${t.kind}:${t.lang}`)).toEqual(['speech:zh', 'translation:en', 'uploader:zh-CN']);
    expect(reply.listed).toEqual({ dmView: 2, player: 2, needLogin: false });
    const view = stand.requests.find((r) => r.url.includes('/x/v2/dm/view'))!;
    expect(view.url).toBe('https://api.bilibili.com/x/v2/dm/view?type=1&oid=44298866008&pid=117754480827085');
    expect(view.credentials).toBe('include');
  });

  it('still lists through the player when dm/view fails, and says so when both fail', async () => {
    remove = installBilibiliPage({ poll: false });
    delete stand.answers['/x/v2/dm/view'];
    expect(await askBilibili({ cmd: 'tracks', aid: 1, cid: 2 })).toEqual({ ok: false, error: 'Bilibili’s subtitle list did not load (HTTP 404)' });
    stand.answers['/x/player/v2'] = PLAYER_LOGGED_OUT;
    await window.fetch('https://api.bilibili.com/x/player/v2?aid=1&cid=2');
    await new Promise((r) => setTimeout(r, 0));
    expect(await askBilibili({ cmd: 'tracks', aid: 1, cid: 2 })).toEqual({ ok: true, tracks: [], listed: { dmView: 'HTTP 404', player: 0, needLogin: true } });
  });

  it('fetches a subtitle file over https without cookies', async () => {
    remove = installBilibiliPage({ poll: false });
    const reply = await askBilibili<Extract<BilibiliReply, { text: string }>>({ cmd: 'file', url: AI_ZH });
    expect(JSON.parse(reply.text).body).toHaveLength(5);
    const file = stand.requests.find((r) => r.url.includes('aisubtitle'))!;
    expect(file.url.startsWith('https://')).toBe(true);
    expect(file.credentials).toBe('omit');
  });

  it('says when the player moves to another part', async () => {
    vi.useFakeTimers();
    remove = installBilibiliPage();
    const seen: string[] = [];
    const listen = (e: Event) => seen.push((e as CustomEvent<string>).detail);
    document.addEventListener(BILI_VIDEO_CHANGED, listen);
    vi.advanceTimersByTime(1100);
    expect(seen).toEqual([]);
    stand.manifest = { ...stand.manifest!, p: 2, cid: 44462704719 };
    vi.advanceTimersByTime(1100);
    expect(seen).toEqual(['117754480827085:44462704719:']);
    vi.advanceTimersByTime(3000);
    expect(seen).toHaveLength(1);
    document.removeEventListener(BILI_VIDEO_CHANGED, listen);
  });

  it('cleans page titles', () => {
    expect(cleanTitle('沈腾·斯内普在霍格沃茨的第一堂课_哔哩哔哩_bilibili')).toBe('沈腾·斯内普在霍格沃茨的第一堂课');
    expect(cleanTitle('日-《原神》角色预告-「达妮卡：锚刃旋游」_Bilibili')).toBe('日-《原神》角色预告-「达妮卡：锚刃旋游」');
    expect(cleanTitle('罗小黑战记：第1集-番剧-全集-高清独家在线观看-bilibili-哔哩哔哩')).toBe('罗小黑战记：第1集-番剧-全集-高清独家在线观看');
  });
});

// ---------------------------------------------------------------- extension-world half

interface Added {
  info: { id?: string; label: string; lang?: string; origin: string };
  load: () => Promise<{ cues: unknown[]; lang?: string; format: string }>;
}

function fakeSession(offer?: (reason: 'no-track') => Promise<boolean>) {
  const added: Added[] = [];
  const messages: string[] = [];
  const session = {
    added,
    messages,
    isAlive: true,
    overlay: { hasCues: false },
    addSource: (info: Added['info'], load: Added['load']) => {
      added.push({ info, load });
      return info.id ?? 'x';
    },
    setMessage: (text: string) => messages.push(text),
    ...(offer ? { offerPictureReading: offer } : {}),
  };
  return session;
}

describe('Bilibili adapter', () => {
  let remove: (() => void) | undefined;
  let stand: Stand;
  const realFetch = window.fetch;
  const settings = { enabled: true, targetLang: 'zh', nativeLang: 'en', showTranslation: true } as never;
  const ctx = { settings, stale: () => false };

  beforeEach(() => {
    stand = standIn();
    stand.answers['/x/web-interface/view?aid=117754480827085'] = { code: 0, data: { title: '沈腾·斯内普在霍格沃茨的第一堂课', pages: [{ cid: 44298866008, page: 1, part: 'p1' }] } };
    stand.answers['/x/v2/dm/view'] = DM_VIEW;
    stand.answers['aisubtitle.hdslb.com'] = BCC;
    forgetPageProfile(new PageProfile(undefined, 'www.bilibili.com')); // W71 (PLAT-11)
    document.body.innerHTML = '<div class="bpx-player-container"><div class="bpx-player-primary-area"><div class="bpx-player-video-area"><div class="bpx-player-video-perch"><div class="bpx-player-video-wrap"><video></video></div></div><div class="bpx-player-render-dm-wrap"></div><div class="bpx-player-control-wrap"></div></div></div></div>';
    remove = installBilibiliPage({ poll: false });
  });
  afterEach(() => {
    bilibili.cleanup?.();
    remove?.();
    window.fetch = realFetch;
  });

  it('finds the video and mounts the overlay in a layer of its own inside the player', async () => {
    const found = await bilibili.findVideo(ctx);
    expect(found?.video).toBe(document.querySelector('video'));
    const layer = found!.mount!;
    expect(layer.parentElement?.className).toBe('bpx-player-video-area');
    expect(layer.style.zIndex).toBe('80');
    expect(layer.style.pointerEvents).toBe('none');
    expect(bilibili.videoId()).toBe('BV1uPCvzzEGC');
    expect(bilibili.url()).toBe('https://www.bilibili.com/video/BV1uPCvzzEGC/');
    expect(bilibili.guess?.()).toEqual({ title: '沈腾·斯内普在霍格沃茨的第一堂课', episode: undefined });
    bilibili.cleanup?.();
    expect(layer.isConnected).toBe(false);
  });

  it('offers every track, the learner’s language first, labelled as machine-made, and loads cues', async () => {
    await bilibili.findVideo(ctx);
    const session = fakeSession();
    await bilibili.addTracks(session as never, ctx);
    expect(session.added.map((a) => [a.info.label, a.info.lang, a.info.origin])).toEqual([
      ['Bilibili: Chinese (machine-made from the speech)', 'zh', 'site'],
      ['Bilibili: English (machine translation)', 'en', 'site'],
    ]);
    const parsed = await session.added[0]!.load();
    expect(parsed).toMatchObject({ format: 'bilibili', lang: 'zh' });
    expect(parsed.cues).toHaveLength(3);
    // Bilibili's own subtitles are hidden while ours show.
    expect(document.head.textContent).toContain('.bpx-player-subtitle-wrap{display:none!important}');
    expect(session.messages).toEqual([]);
  });

  it('lists the tracks again when a file’s address has run out', async () => {
    await bilibili.findVideo(ctx);
    const session = fakeSession();
    await bilibili.addTracks(session as never, ctx);
    const expired = stand.answers['aisubtitle.hdslb.com'];
    delete stand.answers['aisubtitle.hdslb.com'];
    stand.answers['/bfs/ai_subtitle/prod/renewed'] = expired;
    stand.answers['/x/v2/dm/view'] = { ...DM_VIEW, data: { subtitle: { subtitles: [{ ...DM_VIEW.data.subtitle.subtitles[0], subtitle_url: 'http://aisubtitle.invalid/bfs/ai_subtitle/prod/renewed?auth_key=2' }] } } };
    const parsed = await session.added[0]!.load();
    expect(parsed.cues).toHaveLength(3);
  });

  it('hands over to reading the picture when there is no track in the learner’s language', async () => {
    stand.answers['/x/v2/dm/view'] = { code: 0, data: { subtitle: { subtitles: [] } } };
    await bilibili.findVideo(ctx);
    const offer = vi.fn(async () => true);
    const session = fakeSession(offer);
    await bilibili.addTracks(session as never, ctx);
    expect(offer).toHaveBeenCalledWith('no-track');
    expect(session.messages).toEqual([]);
  });

  it('says plainly what to do when there is no track and the picture cannot be read', async () => {
    stand.answers['/x/v2/dm/view'] = { code: 0, data: { subtitle: { subtitles: [] } } };
    await bilibili.findVideo(ctx);
    const session = fakeSession(async () => false);
    await bilibili.addTracks(session as never, ctx);
    expect(session.messages).toHaveLength(1);
    expect(session.messages[0]).toMatch(/^This video has no subtitle track on Bilibili\. Its subtitles are probably part of the picture\. Drop a subtitle file onto the video, or press .+ to search online\.$/);

    const english = fakeSession();
    stand.answers['/x/v2/dm/view'] = { code: 0, data: { subtitle: { subtitles: [DM_VIEW.data.subtitle.subtitles[1]] } } };
    await bilibili.addTracks(english as never, ctx);
    expect(english.added).toHaveLength(1);
    expect(english.messages[0]).toMatch(/^This video has no Chinese subtitle track on Bilibili\./);
  });

  it('says when Bilibili’s list cannot be read', async () => {
    await bilibili.findVideo(ctx);
    delete stand.answers['/x/v2/dm/view'];
    const session = fakeSession();
    await bilibili.addTracks(session as never, ctx);
    expect(session.messages[0]).toMatch(/^Bilibili’s list of subtitles could not be read/);
  });

  it('labels tracks in the interface language', () => {
    expect(trackLabel(track({ kind: 'uploader', lang: 'zh-CN' }))).toBe('Bilibili: Chinese (China)');
  });
});
