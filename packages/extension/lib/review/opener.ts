/**
 * READ-22, MINE-15: where a scene goes back to. Video scenes open the video a moment before the
 * line; a reader card opens the book at the paragraph it came from; a manga card (MINE-17) opens the
 * volume at its page. Book and manga places are kept as an address of mitaii's own page; the
 * extension's address changes between browsers and installs (Firefox gives each install its own),
 * so the page and its query are kept and put on this install's address.
 */
import type { Scene } from '../cards.ts';
import { bilibiliMomentUrl } from '../adapters/bilibili-urls.ts';
import { localMomentUrl } from '../local-video/source.ts';
import { anySiteMoment } from '../adapters/moment.ts'; // W53 (PLAT-24)

export type OpenerKind = 'video' | 'book' | 'manga' | 'page';

export interface SceneOpener {
  url: string;
  kind: OpenerKind;
}

/** mitaii's own pages that scenes can come from, by site. */
const OWN_PAGES: Record<string, string> = { reader: 'reader.html', manga: 'manga.html' };

/** The page and query of an address on mitaii's own pages, with this install's address in front. */
function ownPage(stored: string, page: string | undefined, getURL: (path: string) => string): string | undefined {
  let parsed: URL | undefined;
  try {
    parsed = new URL(stored, 'https://mitaii.invalid/');
  } catch {
    return undefined;
  }
  const file = parsed.pathname.split('/').filter(Boolean).at(-1) ?? page;
  if (!file || !/\.html$/.test(file)) return page ? getURL(`/${page}`) : undefined;
  return `${getURL(`/${file}`)}${parsed.search}${parsed.hash}`;
}

/** Where "open" takes the learner for this scene; undefined when there is nowhere to go (an Anki import). */
export function sceneOpener(scene: Pick<Scene, 'source'>, getURL: (path: string) => string): SceneOpener | undefined {
  const source = scene.source;
  const site = source.site as string;
  const seconds = Math.max(0, Math.floor(source.startMs / 1000) - 1);
  if (site === 'local') return { url: localMomentUrl(source as Parameters<typeof localMomentUrl>[0], getURL), kind: 'video' };
  if (site in OWN_PAGES || /^(chrome|moz)-extension:/.test(source.url)) {
    const url = ownPage(source.url, OWN_PAGES[site], getURL);
    return url ? { url, kind: site === 'manga' ? 'manga' : site === 'reader' ? 'book' : 'page' } : undefined;
  }
  if (!source.url) return undefined;
  // W33 (SUB-41): Netflix starts a title at a second given as `?t=`.
  if (site === 'netflix') return { url: `${source.url.split('?')[0]}?t=${seconds}`, kind: 'video' };
  // W30 (SUB-43): Bilibili reads `t` in seconds, next to the part (`?p=`).
  if (site === 'bilibili') return { url: bilibiliMomentUrl(source.url, seconds), kind: 'video' };
  if (site === 'youtube') return { url: `${source.url}&t=${seconds}s`, kind: 'video' };
  // W53 (PLAT-24): other sites through mitaii's moment page, which has the video seek there.
  return { url: anySiteMoment(source.url, seconds, getURL), kind: 'video' };
}
