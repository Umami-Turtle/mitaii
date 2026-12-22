/**
 * Known web players, read from inside the page (the page-world half of the any-site adapter).
 *
 * Some players keep their subtitle list to themselves and load a language only when it is
 * selected: on Vidstack sites the video's own text tracks stay empty, and the files are made on
 * demand as `blob:` URLs. Asking the player is then the only way to every language. JW Player
 * lists its caption files in the playlist item, which saves waiting for it to fetch them.
 */
import type { RawCue } from './page-tracks.ts';
import type { AudioTrack } from './watch/dubbed.ts'; // W63

export interface PlayerTrackInfo {
  /** Stable within the page: used to recognise a track already reported. */
  key: string;
  lang?: string;
  label?: string;
  /** Set when the track is a plain file the page can fetch; otherwise `load` asks the player. */
  url?: string;
}

/** Languages subtitle menus name most; any other name leaves the language to be read from the text. */
const NAMED = 'ar bg ca cs da de el en es et fa fi fr he hi hr hu id is it ja ko lt lv ms nl no pl pt ro ru sk sl sr sv ta te th tr uk ur vi zh'.split(' ');
let names: Map<string, string> | undefined;

/** W63 (SUB-75): the language of a menu's entry that is just a language's name, in its own words, English or German. */
export function namedLanguage(label: string): string | undefined {
  if (!names) {
    names = new Map();
    for (const code of NAMED) for (const inLang of [code, 'en', 'de']) {
      const name = new Intl.DisplayNames([inLang], { type: 'language', fallback: 'none' }).of(code);
      if (name) names.set(name.toLowerCase(), code);
    }
  }
  return names.get(label.trim().toLowerCase());
}

export interface PlayerAdapter {
  name: string;
  /** Whether this player is on the page (in this frame). */
  present(): boolean;
  tracks(): PlayerTrackInfo[];
  load(key: string): Promise<RawCue[]>;
  /** W63 (ACQ-14): its sound tracks, where it lists them. */
  audio?(): AudioTrack[];
  /** Stop the player drawing its own captions, or let it again. */
  setCaptionsHidden(hidden: boolean): void;
}

const SUBTITLE_KINDS = ['subtitles', 'captions'];

/** Elements with this tag, inside open shadow roots too (players are often custom elements in one). */
export function findDeep(tag: string, root: Document | ShadowRoot = document, out: Element[] = []): Element[] {
  for (const el of root.querySelectorAll(tag)) out.push(el);
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_ELEMENT);
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    const shadow = (node as Element).shadowRoot;
    if (shadow) findDeep(tag, shadow, out);
  }
  return out;
}

// ------------------------------------------------------------------------------- Vidstack

interface VdsCue {
  startTime: number;
  endTime: number;
  text: string;
}
interface VdsTrack {
  id?: string;
  kind: string;
  label?: string;
  language?: string;
  mode: 'showing' | 'hidden' | 'disabled';
  readyState?: number;
  cues: readonly VdsCue[];
}
interface VdsList {
  length: number;
  toArray?: () => VdsTrack[];
  [index: number]: VdsTrack;
}
type VdsPlayer = HTMLElement & { textTracks?: VdsList };

function vdsTracks(player: VdsPlayer): VdsTrack[] {
  const list = player.textTracks;
  if (!list) return [];
  const all = typeof list.toArray === 'function' ? list.toArray() : Array.from({ length: list.length }, (_, i) => list[i]!);
  return all.filter((t) => t && SUBTITLE_KINDS.includes(t.kind));
}

const vdsKey = (t: VdsTrack, i: number) => `vds:${t.id || `${i}:${t.language ?? ''}:${t.label ?? ''}`}`;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

function vidstack(): PlayerAdapter {
  /** Tracks the player showed before mitaii hid them, to show again when it stops. */
  let hiddenByUs: VdsTrack[] = [];
  let hiding = false;
  /** One track at a time: showing one hides the others, which could cut a load short. */
  let queue: Promise<unknown> = Promise.resolve();
  const loading = new Set<VdsTrack>();
  // Only pages that defined the element are walked, shadow roots included.
  const players = () => (customElements.get('media-player') ? (findDeep('media-player') as VdsPlayer[]) : []);
  const all = () => players().flatMap((p) => vdsTracks(p).map((t, i) => ({ t, key: vdsKey(t, i), p })));

  async function select(t: VdsTrack, p: VdsPlayer): Promise<void> {
    // Selecting a track is what makes the player load it.
    const before = vdsTracks(p).find((x) => x.mode === 'showing' && x !== t);
    loading.add(t);
    t.mode = 'showing';
    for (let i = 0; i < 60 && !(t.cues.length && t.readyState === 2); i++) await sleep(250);
    loading.delete(t);
    // Then the captions go back to how they were: hidden while mitaii shows the line, else the learner's choice.
    if (hiding) {
      if (before && !hiddenByUs.includes(before)) hiddenByUs.push(before);
      t.mode = 'disabled';
    } else if (before) {
      before.mode = 'showing';
    } else {
      t.mode = 'disabled';
    }
  }

  return {
    name: 'vidstack',
    present: () => players().some((p) => p.textTracks),
    tracks: () => all().map(({ t, key }) => ({ key, lang: t.language || undefined, label: t.label || undefined })),
    async load(key) {
      const found = all().find((x) => x.key === key);
      if (!found) throw new Error('the player no longer has that track');
      const { t, p } = found;
      if (!t.cues.length) {
        const run = queue.then(() => select(t, p));
        queue = run.catch(() => {});
        await run;
      }
      return t.cues.map((c) => ({ start: c.startTime, end: c.endTime, text: c.text }));
    },
    setCaptionsHidden(hidden) {
      hiding = hidden;
      if (hidden) {
        for (const p of players()) {
          for (const t of vdsTracks(p)) {
            if (t.mode !== 'showing' || loading.has(t)) continue;
            if (!hiddenByUs.includes(t)) hiddenByUs.push(t);
            t.mode = 'disabled';
          }
        }
      } else {
        for (const t of hiddenByUs) if (t.mode === 'disabled') t.mode = 'showing';
        hiddenByUs = [];
      }
    },
  };
}

// ------------------------------------------------------------------------------- JW Player

interface JwTrack {
  file?: string;
  label?: string;
  kind?: string;
  language?: string;
}
interface JwPlayer {
  getPlaylistItem?: () => { tracks?: JwTrack[] } | undefined;
  getCurrentCaptions?: () => number;
  setCurrentCaptions?: (index: number) => void;
}

function jwPlayer(): PlayerAdapter {
  let restore: number | undefined;
  const api = (): JwPlayer | undefined => {
    const jw = (window as unknown as { jwplayer?: () => JwPlayer }).jwplayer;
    try {
      return typeof jw === 'function' ? jw() : undefined;
    } catch {
      return undefined;
    }
  };
  return {
    name: 'jwplayer',
    present: () => typeof api()?.getPlaylistItem === 'function',
    tracks: () =>
      (api()?.getPlaylistItem?.()?.tracks ?? [])
        .filter((t) => t.file && SUBTITLE_KINDS.includes(t.kind ?? ''))
        .map((t) => {
          const url = new URL(t.file!, location.href).href;
          return { key: `jw:${url}`, url, lang: t.language, label: t.label };
        }),
    load: () => Promise.reject(new Error('JW Player tracks are files')),
    setCaptionsHidden(hidden) {
      const p = api();
      if (!p?.getCurrentCaptions || !p.setCurrentCaptions) return;
      if (hidden) {
        const current = p.getCurrentCaptions();
        if (current > 0) {
          restore = current;
          p.setCurrentCaptions(0);
        }
      } else if (restore !== undefined) {
        p.setCurrentCaptions(restore);
        restore = undefined;
      }
    },
  };
}

// ------------------------------------------------------------------------------- W63 (SUB-75)

// Other known players need nothing here, checked against the libraries themselves or their documentation:
// Plyr leaves its captions in the video's own `<track>`s; hls.js and Shaka read theirs from the stream's
// manifest, which mitaii reads too (`page-tracks.ts`). Bitmovin's instances cannot be found from a page.

interface VjsTrack {
  kind: string;
  label?: string;
  language?: string;
  mode: 'showing' | 'hidden' | 'disabled';
  /** The file, for tracks the page gave one (Video.js draws them itself, outside the browser's own tracks). */
  src?: string;
}
interface VjsAudio {
  kind?: string;
  label?: string;
  language?: string;
  enabled: boolean;
}
interface VjsList<T> {
  length: number;
  [index: number]: T;
}
interface VjsPlayer {
  textTracks?: () => VjsList<VjsTrack>;
  audioTracks?: () => VjsList<VjsAudio>;
}

const listOf = <T>(list: VjsList<T> | undefined): T[] => (list ? Array.from({ length: list.length }, (_, i) => list[i]!) : []);

/** Video.js takes the page's `<track>`s away and keeps them in a list of its own (except in Safari). */
function videoJs(): PlayerAdapter {
  let hiddenByUs: VjsTrack[] = [];
  const players = (): VjsPlayer[] => {
    const vjs = (window as unknown as { videojs?: { getAllPlayers?: () => VjsPlayer[] } }).videojs;
    return typeof vjs?.getAllPlayers === 'function' ? vjs.getAllPlayers() : [];
  };
  const all = () => players().flatMap((p) => listOf(p.textTracks?.()).filter((t) => SUBTITLE_KINDS.includes(t.kind)));
  return {
    name: 'videojs',
    present: () => players().length > 0,
    // Without a file they come from the stream, whose manifest is read elsewhere.
    tracks: () =>
      all()
        .filter((t) => t.src)
        .map((t) => {
          const url = new URL(t.src!, location.href).href;
          return { key: `vjs:${url}`, url, lang: t.language || undefined, label: t.label || undefined };
        }),
    load: () => Promise.reject(new Error('Video.js tracks are files')),
    audio: () =>
      players()
        .map((p) => listOf(p.audioTracks?.()))
        .filter((list) => list.length > 1)
        .flatMap((list) => list.map((a) => ({ name: a.label || a.language || '', lang: a.language || undefined, on: a.enabled, ...(a.kind === 'translation' && { dubbed: true }) }))),
    setCaptionsHidden(hidden) {
      if (hidden) {
        for (const t of all()) {
          if (t.mode !== 'showing') continue;
          if (!hiddenByUs.includes(t)) hiddenByUs.push(t);
          t.mode = 'hidden';
        }
      } else {
        for (const t of hiddenByUs) if (t.mode === 'hidden') t.mode = 'showing';
        hiddenByUs = [];
      }
    },
  };
}

interface ArtChoice {
  html?: unknown;
  name?: string;
  url?: unknown;
}
interface ArtPlayer {
  option?: { subtitle?: { url?: string; name?: string }; settings?: { selector?: ArtChoice[] }[] };
  subtitle?: { show: boolean };
}

const SUBTITLE_FILE = /\.(?:vtt|srt|ass|ssa)$/i;

/** ArtPlayer has one subtitle file at a time; the other languages are choices in the menu the page made. */
function artPlayer(): PlayerAdapter {
  let hiddenByUs: ArtPlayer[] = [];
  const players = (): ArtPlayer[] => {
    const list = (window as unknown as { Artplayer?: { instances?: ArtPlayer[] } }).Artplayer?.instances;
    return Array.isArray(list) ? list : [];
  };
  const plain = (html: unknown) => (typeof html === 'string' ? html.replace(/<[^>]*>/g, '').trim() : '');
  return {
    name: 'artplayer',
    present: () => players().length > 0,
    tracks() {
      const found = new Map<string, PlayerTrackInfo>();
      const put = (address: unknown, label: string) => {
        if (typeof address !== 'string' || !address) return;
        const url = new URL(address, location.href);
        // The first name wins; the menu's choices also hold qualities and episodes: only subtitle files count.
        if (!found.has(url.href)) found.set(url.href, { key: `art:${url.href}`, url: url.href, lang: namedLanguage(label), label: label || undefined });
      };
      for (const p of players()) {
        for (const s of p.option?.settings ?? []) for (const c of s.selector ?? []) if (typeof c.url === 'string' && SUBTITLE_FILE.test(c.url.split(/[?#]/)[0]!)) put(c.url, plain(c.html));
        put(p.option?.subtitle?.url, p.option?.subtitle?.name ?? '');
      }
      return [...found.values()];
    },
    load: () => Promise.reject(new Error('ArtPlayer subtitles are files')),
    setCaptionsHidden(hidden) {
      if (hidden) {
        for (const p of players()) {
          if (!p.subtitle?.show) continue;
          if (!hiddenByUs.includes(p)) hiddenByUs.push(p);
          p.subtitle.show = false;
        }
      } else {
        for (const p of hiddenByUs) if (p.subtitle) p.subtitle.show = true;
        hiddenByUs = [];
      }
    },
  };
}

export const PLAYERS: PlayerAdapter[] = [vidstack(), jwPlayer(), videoJs(), artPlayer()];
