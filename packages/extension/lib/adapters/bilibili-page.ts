/**
 * Bilibili adapter, page-world half (SUB-43). Started from the any-site page-world script
 * (`entrypoints/generic-main.content.ts`) on Bilibili's own pages, at document start.
 *
 * - Reads what is playing from Bilibili's player (`window.player.getManifest()`: aid, cid, part,
 *   episode) and says when it moves to another video, part or episode (the site changes video
 *   without loading a new page).
 * - Keeps the player's own `/x/player/wbi/v2` answers: logged in, they list the subtitle tracks,
 *   so nothing has to be signed again (WBI) to get them.
 * - Asks `/x/v2/dm/view`, which lists the tracks without login, with the page's cookies.
 * - Fetches subtitle files from the page (the file server allows any origin).
 *
 * Nothing about the account is kept: only whether the player's answer said someone is logged in.
 */
import { BILI_FROM_PAGE, BILI_TO_PAGE, BILI_VIDEO_CHANGED, type BilibiliInfo, type BilibiliReply, type BilibiliRequest } from './bilibili-bridge.ts';
import { mergeTracks, tracksFromAnswer } from './bilibili-tracks.ts';
import { httpsUrl } from './bilibili-urls.ts';
import { pageEndpoints } from './profiles/page.ts';

/** The fields of the player's manifest that are used. */
export interface PlayerManifest {
  p?: number;
  aid?: number;
  cid?: number;
  bvid?: string | null;
  seasonId?: number | null;
  episodeId?: number | null;
}

interface BilibiliPlayer {
  getManifest?: () => PlayerManifest | undefined;
}

const PLAYER_API = /\/x\/player\/(?:wbi\/)?v2\?/;
const POLL_MS = 1000;
/** Player answers kept, newest last (one per video watched in this tab). */
const KEEP_ANSWERS = 8;

type Fetch = typeof fetch;

export interface BilibiliPageOptions {
  win?: Window & typeof globalThis;
  /** For tests: the fetch used for Bilibili's API and subtitle files. */
  fetch?: Fetch;
  /** For tests: no polling timer. */
  poll?: boolean;
}

/** Installs the page-world half; returns a function that removes the listeners (for tests). */
export function installBilibiliPage(options: BilibiliPageOptions = {}): () => void {
  const win = options.win ?? window;
  const doc = win.document;
  const endpoint = pageEndpoints(doc, 'bilibili.com');
  const nativeFetch: Fetch = options.fetch ?? win.fetch.bind(win);
  /** The player's answers, by cid. */
  const playerAnswers = new Map<number, unknown>();
  const titles = new Map<string, Promise<Partial<BilibiliInfo>>>();

  function keepPlayerAnswer(url: string, body: unknown): void {
    try {
      const cid = Number(new URL(url, win.location.href).searchParams.get('cid'));
      if (!cid) return;
      playerAnswers.delete(cid);
      playerAnswers.set(cid, body);
      while (playerAnswers.size > KEEP_ANSWERS) playerAnswers.delete(playerAnswers.keys().next().value!);
    } catch {
      // Not an address we understand.
    }
  }

  // The player's requests, by fetch and by XMLHttpRequest: only its own API answer is read.
  if (!options.fetch) {
    const pageFetch = win.fetch;
    win.fetch = function (input: RequestInfo | URL, init?: RequestInit) {
      const promise = pageFetch.call(win, input, init);
      const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
      if (PLAYER_API.test(url)) {
        void promise
          .then((res) => res.clone().json())
          .then((body) => keepPlayerAnswer(url, body))
          .catch(() => {});
      }
      return promise;
    } as Fetch;
    const XHR = win.XMLHttpRequest;
    if (XHR) {
      const open = XHR.prototype.open;
      XHR.prototype.open = function (this: XMLHttpRequest, method: string, url: string | URL, ...rest: unknown[]) {
        const href = String(url);
        if (PLAYER_API.test(href)) {
          this.addEventListener('load', () => {
            try {
              const body = this.responseType === 'json' ? this.response : this.responseType === '' || this.responseType === 'text' ? JSON.parse(this.responseText) : undefined;
              if (body) keepPlayerAnswer(href, body);
            } catch {
              // Not JSON.
            }
          });
        }
        return (open as (...args: unknown[]) => void).call(this, method, url, ...rest);
      } as typeof open;
    }
  }

  const player = () => (win as unknown as { player?: BilibiliPlayer }).player;
  function manifest(): PlayerManifest | undefined {
    try {
      const m = player()?.getManifest?.();
      return m && m.aid && m.cid ? m : undefined;
    } catch {
      return undefined;
    }
  }

  async function getJson(url: string, credentials: RequestCredentials = 'include'): Promise<unknown> {
    const res = await nativeFetch(url, { credentials });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return res.json();
  }

  /** Titles from Bilibili's public answers (cached per video or episode); empty if they fail. */
  function titlesFor(m: PlayerManifest): Promise<Partial<BilibiliInfo>> {
    const key = m.episodeId ? `ep${m.episodeId}` : `av${m.aid}`;
    let known = titles.get(key);
    if (!known) {
      known = (m.episodeId ? episodeTitles(m.episodeId) : videoTitles(m.aid!)).catch(() => ({}));
      titles.set(key, known);
    }
    return known;
  }

  async function videoTitles(aid: number): Promise<Partial<BilibiliInfo> & { pages?: { cid: number; page: number; part: string }[] }> {
    const answer = (await getJson(`${endpoint('video', 'https://api.bilibili.com/x/web-interface/view')}?aid=${aid}`)) as { data?: { title?: string; pages?: { cid: number; page: number; part: string }[] } };
    const data = answer.data;
    if (!data?.title) throw new Error('no title');
    return { title: data.title, parts: data.pages?.length, pages: data.pages };
  }

  async function episodeTitles(epId: number): Promise<Partial<BilibiliInfo>> {
    const answer = (await getJson(`${endpoint('season', 'https://api.bilibili.com/pgc/view/web/season')}?ep_id=${epId}`)) as {
      result?: { title?: string; episodes?: Episode[]; section?: { episodes?: Episode[] }[] };
    };
    const result = answer.result;
    if (!result?.title) throw new Error('no title');
    const all = [...(result.episodes ?? []), ...(result.section ?? []).flatMap((s) => s.episodes ?? [])];
    const ep = all.find((e) => e.ep_id === epId || e.id === epId);
    const number = ep && /^\d+$/.test(String(ep.title ?? '').trim()) ? Number(ep.title) : undefined;
    const episodeTitle = ep ? (ep.show_title || [ep.title, ep.long_title].filter(Boolean).join(' ')).trim() : undefined;
    return { title: result.title, episodeTitle: episodeTitle || undefined, episode: number };
  }

  async function info(): Promise<BilibiliInfo | undefined> {
    const m = manifest();
    if (!m) return undefined;
    const found = (await titlesFor(m)) as Partial<BilibiliInfo> & { pages?: { cid: number; page: number; part: string }[] };
    const p = m.p && m.p > 0 ? m.p : 1;
    const part = found.pages?.find((x) => x.cid === m.cid) ?? found.pages?.find((x) => x.page === p);
    const answer = playerAnswers.get(m.cid!) as { data?: { login_mid?: number } } | undefined;
    return {
      aid: m.aid!,
      cid: m.cid!,
      bvid: m.bvid || null,
      p,
      epId: m.episodeId || null,
      seasonId: m.seasonId || null,
      title: found.title || cleanTitle(doc.title),
      parts: found.parts,
      partTitle: found.parts && found.parts > 1 ? part?.part : undefined,
      episodeTitle: found.episodeTitle,
      episode: found.episode,
      loggedIn: answer ? Boolean(answer.data?.login_mid) : undefined,
    };
  }

  async function answer(request: BilibiliRequest): Promise<BilibiliReply> {
    if (request.cmd === 'info') {
      const found = await info();
      return found ? { ok: true, info: found } : { ok: false, error: 'the player is not ready' };
    }
    if (request.cmd === 'tracks') {
      const fromPlayer = playerAnswers.get(request.cid);
      let dmView: number | string;
      let listed: ReturnType<typeof tracksFromAnswer> = [];
      try {
        const viewAnswer = (await getJson(`${endpoint('tracks', 'https://api.bilibili.com/x/v2/dm/view')}?type=1&oid=${request.cid}&pid=${request.aid}`)) as { code?: number };
        listed = tracksFromAnswer(viewAnswer);
        dmView = viewAnswer.code === 0 || viewAnswer.code === undefined ? listed.length : `code ${viewAnswer.code}`;
      } catch (error) {
        dmView = error instanceof Error ? error.message : String(error);
      }
      const playerTracks = fromPlayer ? tracksFromAnswer(fromPlayer) : [];
      const needLogin = (fromPlayer as { data?: { need_login_subtitle?: boolean } } | undefined)?.data?.need_login_subtitle;
      if (typeof dmView === 'string' && !fromPlayer) return { ok: false, error: `Bilibili’s subtitle list did not load (${dmView})` };
      return { ok: true, tracks: mergeTracks(listed, playerTracks), listed: { dmView, player: fromPlayer ? playerTracks.length : 'not seen', needLogin } };
    }
    if (request.cmd === 'file') {
      // Asked without cookies: the file server answers any origin, and a fresh address carries its own key.
      const res = await nativeFetch(httpsUrl(request.url), { credentials: 'omit' });
      if (!res.ok) return { ok: false, error: `the subtitle file did not load (HTTP ${res.status})` };
      return { ok: true, text: await res.text() };
    }
    return { ok: false, error: 'unknown request' };
  }

  const onRequest = (event: Event) => {
    const { id, request } = JSON.parse((event as CustomEvent<string>).detail) as { id: number; request: BilibiliRequest };
    void answer(request)
      .catch((error: unknown): BilibiliReply => ({ ok: false, error: error instanceof Error ? error.message : String(error) }))
      .then((reply) => doc.dispatchEvent(new CustomEvent(BILI_FROM_PAGE, { detail: JSON.stringify({ id, reply }) })));
  };
  doc.addEventListener(BILI_TO_PAGE, onRequest);

  // Another video, part or episode in the same page: the extension-world half starts again.
  let last = '';
  const check = () => {
    const m = manifest();
    if (!m) return;
    const key = `${m.aid}:${m.cid}:${m.episodeId ?? ''}`;
    if (last && key !== last) doc.dispatchEvent(new CustomEvent(BILI_VIDEO_CHANGED, { detail: key }));
    last = key;
  };
  const timer = options.poll === false ? undefined : win.setInterval(check, POLL_MS);

  return () => {
    doc.removeEventListener(BILI_TO_PAGE, onRequest);
    if (timer !== undefined) win.clearInterval(timer);
  };
}

interface Episode {
  ep_id?: number;
  id?: number;
  title?: string;
  long_title?: string;
  show_title?: string;
}

/** The page's title without Bilibili's suffixes (`_哔哩哔哩_bilibili`, `-bilibili-哔哩哔哩`…). */
export function cleanTitle(title: string): string {
  return title
    .replace(/[_\-–]\s*(?:哔哩哔哩|bilibili)[\s\S]*$/i, '')
    .replace(/_[^_]*(?:视频|Videos?)$/i, '')
    .trim();
}
