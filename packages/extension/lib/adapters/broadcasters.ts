/**
 * Sites whose own answer about a programme lists its subtitles (W71).
 *
 * German public broadcasters (SUB-45): their pages ask the station's own service about a programme, and the answer
 * lists its subtitles whether or not the learner turned them on in the player. ARD puts the answer into the page
 * itself, so mitaii asks once more, from inside the page and the same way; ZDF's passes by and is read then.
 * Arte needs nothing here: its subtitles are in the streaming list any page is read for.
 *
 * WeTV (SUB-77): the player's question where the video is, asked with or without an account, is answered with every
 * language there is.
 */
import { shortLanguage, type Playing, type ServerTrack } from './media-server.ts';

export interface Programme {
  playing: Playing;
  tracks: (ServerTrack & { hls?: boolean })[];
}

export const isArd = (host: string) => /(?:^|\.)ardmediathek\.de$/.test(host);

const ARD_PAGE = /^\/(?:video|player)\/(?:[^/]+\/)*([A-Za-z0-9_-]{20,}={0,2})\/?$/;

/** The programme's id in an ARD address: the last part, after the names. */
export const ardId = (path: string): string | undefined => ARD_PAGE.exec(path)?.[1];

export const ARD_ITEM = 'https://api.ardmediathek.de/page-gateway/pages/ard/item/';

/** The same subtitles as the player fetches them once they are turned on. */
export const ARD_FILE = /^https:\/\/api\.ardmediathek\.de\/player-service\/subtitle\//;

interface ArdItem {
  title?: string;
  widgets?: { type?: string; mediaCollection?: { embedded?: { subtitles?: { languageCode?: string; kind?: string; sources?: { kind?: string; url?: string }[] }[] } } }[];
}

/** What ARD says about a programme; undefined when it has no player. */
export function readArd(id: string, page: string, text: string): Programme | undefined {
  let item: ArdItem;
  try {
    item = JSON.parse(text) as ArdItem;
  } catch {
    return undefined;
  }
  const media = item.widgets?.find((w) => w.mediaCollection)?.mediaCollection?.embedded;
  if (!media) return undefined;
  const tracks = (media.subtitles ?? []).flatMap((s): ServerTrack[] => {
    // The same lines in two formats: WebVTT has no colours to take apart.
    const file = s.sources?.find((x) => x.kind === 'webvtt') ?? s.sources?.find((x) => x.kind === 'ebutt');
    return file?.url?.startsWith('https://') ? [{ url: file.url, lang: shortLanguage(s.languageCode), label: 'ARD' }] : [];
  });
  return { playing: { id: `ard:${id}`, url: page.split(/[?#]/)[0]!, ...(item.title && { name: item.title, guess: { title: item.title } }) }, tracks };
}

/** ZDF's service that says where a programme's files are; its player asks when the programme starts. */
export const ZDF_ANSWER = /^https:\/\/api\.(?:zdf|3sat|phoenix)\.de\/tmd\//;

/** What ZDF says about a programme's files. */
export function readZdf(page: string, text: string): Programme | undefined {
  let captions: { uri?: string; language?: string; format?: string }[] | undefined;
  try {
    captions = (JSON.parse(text) as { captions?: typeof captions }).captions;
  } catch {
    return undefined;
  }
  if (!Array.isArray(captions)) return undefined;
  const files = captions.filter((c) => c.uri?.startsWith('https://'));
  const vtt = files.filter((c) => c.format === 'webvtt' || /\.vtt$/.test(c.uri!));
  const url = page.split(/[?#]/)[0]!;
  return { playing: { id: `zdf:${new URL(url).pathname}`, url }, tracks: (vtt.length ? vtt : files).map((c) => ({ url: c.uri!, lang: shortLanguage(c.language), label: 'ZDF' })) };
}

export const WETV_ANSWER = /^https:\/\/play\.wetv\.vip\/getvinfo\?/;

/** What WeTV says about a video: bare JSON, or handed to a function. */
export function readWetv(page: string, text: string): Programme | undefined {
  let files: { name?: string; lang?: string; url?: string }[] | undefined;
  try {
    files = (JSON.parse(text.slice(text.indexOf('{'), text.lastIndexOf('}') + 1)) as { sfl?: { fi?: typeof files } }).sfl?.fi;
  } catch {
    return undefined;
  }
  if (!Array.isArray(files)) return undefined;
  const url = page.split(/[?#]/)[0]!;
  const tracks = files.filter((f) => f.url?.startsWith('https://')).map((f) => ({ url: f.url!, lang: shortLanguage(f.lang?.replace(/^PH$/, 'fil')), label: f.name, hls: /\.m3u8(?:$|\?)/.test(f.url!) }));
  return { playing: { id: `wetv:${new URL(url).pathname}`, url }, tracks };
}

/**
 * Whether what plays is not what the subtitles are for, but something short before it (Arte shows an advert in the same
 * player): the lines go on long after its end.
 */
export function somethingBefore(durationS: number, lastLineMs: number | undefined): boolean {
  return durationS > 0 && durationS <= 120 && lastLineMs !== undefined && lastLineMs > durationS * 3000;
}

/**
 * WeTV takes that answer through a script tag, which hands it to a function of the page (`getinfo_callback_…`).
 * That function is wrapped before the script arrives; the page gets the same call as before.
 */
export function overhearWetv(root: Node, page: Record<string, unknown>, heard: (text: string) => void): MutationObserver {
  const wrapped = new Set<string>();
  const wrap = (src: string) => {
    if (!WETV_ANSWER.test(src)) return;
    for (const name of Object.keys(page)) {
      const real = /^getinfo_callback_\w+$/.test(name) && !wrapped.has(name) && page[name];
      if (typeof real !== 'function') continue;
      wrapped.add(name);
      page[name] = function (this: unknown, ...args: unknown[]) {
        try {
          heard(typeof args[0] === 'string' ? args[0] : JSON.stringify(args[0]));
        } catch {
          // Never break the page's own answer.
        }
        return Reflect.apply(real, this, args) as unknown;
      };
    }
  };
  const observer = new MutationObserver((all) => {
    for (const m of all) for (const n of m.addedNodes) if (n.nodeName === 'SCRIPT') wrap((n as HTMLScriptElement).src);
  });
  observer.observe(root, { childList: true, subtree: true });
  return observer;
}

/**
 * iQIYI's own subtitle format (`<dia><st>ms</st><et>ms</et><sub>…`), as WebVTT; undefined for any other XML. The player
 * loads the file of the language chosen in its menu, so that is the one there is to read.
 */
export function readIqiyi(text: string): string | undefined {
  if (!/^\s*(?:<\?xml[^>]*>\s*)?<xml>\s*<dia>/.test(text)) return undefined;
  const clock = (ms: number) => new Date(ms).toISOString().slice(11, 23);
  const plain = (line: string) => line.trim().replace(/\n\s*\n/g, '\n');
  const cues = [...text.matchAll(/<dia>\s*<st>(\d+)<\/st>\s*<et>(\d+)<\/et>\s*<sub>([\s\S]*?)<\/sub>/g)].map(([, from, to, body]) => {
    const raw = /^\s*<!\[CDATA\[([\s\S]*)\]\]>\s*$/.exec(body!)?.[1];
    // Inside CDATA a “<” is a “<”; WebVTT wants it written out, as the rest of the file has it already.
    return `${clock(Number(from))} --> ${clock(Number(to))}\n${plain(raw === undefined ? body! : raw.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;'))}`;
  });
  return cues.length ? `WEBVTT\n\n${cues.join('\n\n')}\n` : undefined;
}

/** Whether one of the names a site has for its adverts lies visibly over most of the video (iQIYI stops the film for them). */
export function advertOver(video: Element, names: string[]): boolean {
  const film = video.getBoundingClientRect();
  return names.some((name) => {
    try {
      return [...document.querySelectorAll(name)].some((el) => {
        const box = el.getBoundingClientRect();
        const width = Math.min(film.right, box.right) - Math.max(film.left, box.left);
        const height = Math.min(film.bottom, box.bottom) - Math.max(film.top, box.top);
        return width > 0 && height > 0 && width * height > (film.width * film.height) / 2 && (el.checkVisibility?.({ visibilityProperty: true }) ?? true);
      });
    } catch {
      return false;
    }
  });
}
