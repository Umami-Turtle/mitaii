/**
 * Known web players, read from inside the page (the page-world half of the any-site adapter).
 *
 * Some players keep their subtitle list to themselves and load a language only when it is
 * selected: on Vidstack sites the video's own text tracks stay empty, and the files are made on
 * demand as `blob:` URLs. Asking the player is then the only way to every language. JW Player
 * lists its caption files in the playlist item, which saves waiting for it to fetch them.
 */
import type { RawCue } from './page-tracks.ts';

export interface PlayerTrackInfo {
  /** Stable within the page: used to recognise a track already reported. */
  key: string;
  lang?: string;
  label?: string;
  /** Set when the track is a plain file the page can fetch; otherwise `load` asks the player. */
  url?: string;
}

export interface PlayerAdapter {
  name: string;
  /** Whether this player is on the page (in this frame). */
  present(): boolean;
  tracks(): PlayerTrackInfo[];
  load(key: string): Promise<RawCue[]>;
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

export const PLAYERS: PlayerAdapter[] = [vidstack(), jwPlayer()];
