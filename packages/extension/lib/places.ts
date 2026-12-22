/**
 * mitaii's own pages as the toolbar popup offers them (UX-14): the ones the learner opens most in
 * front, the rest behind "More".
 *
 * Usage is a count per page that halves every two weeks, kept in `storage.local` on this computer
 * only. The order changes slowly on purpose, so a tile stays where the hand expects it: a page
 * takes the place of a front one only when it is used clearly more (`MARGIN`), and it takes exactly
 * that place; the other front tiles do not move. Nothing moves while the popup is open.
 */
import { browser } from 'wxt/browser';
import type { Key } from './i18n/index.ts';

export type PlaceId = 'dictionary' | 'reader' | 'video' | 'library' | 'manga' | 'cards' | 'progress';

/** The tiles' own texts, none of which takes values. */
type Text = Extract<Key, `popup.place.${string}`>;

export interface Place {
  id: PlaceId;
  /** The page, from the extension's root. */
  path: string;
  /** Its short name on the tile, what it is for, and other words people type for it. */
  name: Text;
  about: Text;
  synonyms: Text;
}

/** In the order a new learner sees them. */
export const PLACES: readonly Place[] = [
  { id: 'dictionary', path: '/dictionary.html', name: 'popup.place.dictionary', about: 'popup.place.dictionary.about', synonyms: 'popup.place.dictionary.syn' },
  { id: 'reader', path: '/reader.html', name: 'popup.place.reader', about: 'popup.place.reader.about', synonyms: 'popup.place.reader.syn' },
  { id: 'video', path: '/player.html', name: 'popup.place.video', about: 'popup.place.video.about', synonyms: 'popup.place.video.syn' },
  { id: 'library', path: '/library.html', name: 'popup.place.library', about: 'popup.place.library.about', synonyms: 'popup.place.library.syn' },
  { id: 'manga', path: '/manga.html', name: 'popup.place.manga', about: 'popup.place.manga.about', synonyms: 'popup.place.manga.syn' },
  { id: 'cards', path: '/cards.html', name: 'popup.place.cards', about: 'popup.place.cards.about', synonyms: 'popup.place.cards.syn' },
  { id: 'progress', path: '/progress.html', name: 'popup.place.progress', about: 'popup.place.progress.about', synonyms: 'popup.place.progress.syn' },
];

/** How many pages are always in sight; the others are behind "More". */
export const FRONT = 3;
export const USAGE_KEY = 'popup:usage';
const HALF_LIFE_MS = 14 * 86_400_000;
/** How much more a page must be used than a front one to take its place. */
const MARGIN = 1.3;

export interface Usage {
  /** Per page: its count at the time `at`. */
  counts: Partial<Record<PlaceId, { n: number; at: number }>>;
  /** The order shown last, so that it only changes when there is a reason to. */
  order: PlaceId[];
}

const isPlace = (id: unknown): id is PlaceId => PLACES.some((p) => p.id === id);

/** A page's count now: halved for every two weeks since it was last opened. */
export function scoreOf(usage: Usage, id: PlaceId, now: number): number {
  const c = usage.counts[id];
  return c ? c.n * 2 ** (-Math.max(0, now - c.at) / HALF_LIFE_MS) : 0;
}

/** One more opening of `id`. */
export function counted(usage: Usage, id: PlaceId, now: number): Usage {
  return { ...usage, counts: { ...usage.counts, [id]: { n: scoreOf(usage, id, now) + 1, at: now } } };
}

/** The order to show: the last one, with pages used clearly more moved into the front places. */
export function ordered(usage: Usage, now: number): PlaceId[] {
  const known = [...new Set(usage.order.filter(isPlace))];
  const order = [...known, ...PLACES.map((p) => p.id).filter((id) => !known.includes(id))];
  const score = (id: PlaceId) => scoreOf(usage, id, now);
  for (;;) {
    const front = order.slice(0, FRONT);
    const back = order.slice(FRONT);
    const weakest = front.reduce((a, b) => (score(b) <= score(a) ? b : a));
    const strongest = back.reduce((a, b) => (score(b) > score(a) ? b : a));
    // The first opening of a page is no habit yet: it takes two to move.
    if (!(score(strongest) > Math.max(score(weakest) * MARGIN, 1.5))) return order;
    const [i, j] = [order.indexOf(weakest), order.indexOf(strongest)];
    [order[i], order[j]] = [strongest, weakest];
  }
}

/** The stored usage, whatever state it is in. */
export async function loadUsage(): Promise<Usage> {
  try {
    const value = (await browser.storage.local.get(USAGE_KEY))[USAGE_KEY] as Partial<Usage> | undefined;
    const counts: Usage['counts'] = {};
    for (const [id, c] of Object.entries(value?.counts ?? {})) if (isPlace(id) && Number.isFinite(c?.n) && Number.isFinite(c?.at)) counts[id] = { n: c!.n, at: c!.at };
    return { counts, order: Array.isArray(value?.order) ? value.order.filter(isPlace) : [] };
  } catch {
    return { counts: {}, order: [] };
  }
}

/** Without storage the pages still open; only their order is not kept. */
async function saveUsage(usage: Usage): Promise<void> {
  try {
    await browser.storage.local.set({ [USAGE_KEY]: usage });
  } catch {
    // Nothing to do about it here.
  }
}

/** The order for a popup that opens now; kept, so the next one starts from it. */
export async function orderNow(now = Date.now()): Promise<PlaceId[]> {
  const usage = await loadUsage();
  const order = ordered(usage, now);
  if (order.join() !== usage.order.join()) await saveUsage({ ...usage, order });
  return order;
}

/** Counts an opening from the popup. */
export async function countPlace(id: PlaceId, now = Date.now()): Promise<void> {
  await saveUsage(counted(await loadUsage(), id, now));
}

/** A page's address, for the language being learned where the page takes one. */
export function placeUrl(id: PlaceId, lang?: string): string {
  const place = PLACES.find((p) => p.id === id)!;
  return (browser.runtime.getURL as (path: string) => string)(`${place.path}${id === 'dictionary' && lang ? `?lang=${encodeURIComponent(lang)}` : ''}`);
}
