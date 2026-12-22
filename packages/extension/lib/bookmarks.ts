/**
 * SUB-18: lines the learner bookmarked while watching, to decide later what to mine. A bookmark keeps
 * the line, its translation, who said it and the moment (the same `SceneSource` a card keeps, on the
 * video's clock). W51 (SUB-78): the picture and sound of the moment are kept in the learner database
 * (lib/capture/moments.ts) until a card is made from the line, which then takes them, or the line is
 * removed; the background drops them through `onBookmarksRemoved`, so this file (which the overlay
 * imports) stays free of the database.
 *
 * Kept in `storage.local` under `lineBookmarks:<lang>`, newest first, and written only by the background
 * (`overlay:bookmark` and friends in lib/overlay/handler.ts), so two tabs never undo each other's writes.
 */
import { browser } from 'wxt/browser';
import type { AroundLines, SceneSource } from './cards.ts';

export interface LineBookmark {
  id: string;
  lang: string;
  /** The line as shown, line breaks as spaces. */
  text: string;
  translation?: string;
  speaker?: string;
  /** Where and when; `startMs`/`endMs` on the video's clock, like a card's scene. */
  source: SceneSource;
  /** W51 (MINE-08): the lines before and after, for a card made from it later. */
  around?: AroundLines;
  /** When it was saved. */
  at: number;
  /** W51 (SUB-78): the cards made from this line, newest last; a later card takes its media from the first. */
  cards?: { cardId: string; sceneId: string; headword: string }[];
}

export type NewBookmark = Omit<LineBookmark, 'id' | 'at'>;

/** At most this many per language; the oldest go first. */
export const MAX_BOOKMARKS = 2000;
/** Two bookmarks of the same text this close in time are the same line. */
const SAME_LINE_MS = 1500;

export const bookmarkKey = (lang: string) => `lineBookmarks:${lang}`;
/** Every saved-lines key starts with this (backups carry them all, W51). */
export const BOOKMARK_KEY_PREFIX = 'lineBookmarks:';

const removedListeners = new Set<(ids: string[]) => void>();

/** W51: called with the ids of saved lines that went away (B again, removed, or past the cap). */
export function onBookmarksRemoved(listener: (ids: string[]) => void): () => void {
  removedListeners.add(listener);
  return () => removedListeners.delete(listener);
}

function removed(ids: string[]): void {
  if (!ids.length) return;
  for (const listener of removedListeners) {
    try {
      listener(ids);
    } catch {
      // A listener's failure must not undo the removal.
    }
  }
}

/** Whether a bookmark is of this video (its site and the site's id for it). */
export function ofVideo(b: Pick<LineBookmark, 'source'>, video: Pick<SceneSource, 'site' | 'id'>): boolean {
  return b.source.site === video.site && b.source.id === video.id;
}

/** The bookmark already kept for this line of this video, if any. */
export function findSame(list: readonly LineBookmark[], line: NewBookmark): LineBookmark | undefined {
  return list.find((b) => ofVideo(b, line.source) && b.text === line.text && Math.abs(b.source.startMs - line.source.startMs) < SAME_LINE_MS);
}

/**
 * The bookmark key's toggle: a line not kept yet is added (newest first, the oldest dropped past the cap);
 * one already kept is taken away again.
 */
export function toggled(list: readonly LineBookmark[], line: NewBookmark, make: () => { id: string; at: number }): { list: LineBookmark[]; saved: boolean; bookmark: LineBookmark } {
  const same = findSame(list, line);
  if (same) return { list: list.filter((b) => b !== same), saved: false, bookmark: same };
  const bookmark: LineBookmark = { ...line, ...make() };
  return { list: [bookmark, ...list].slice(0, MAX_BOOKMARKS), saved: true, bookmark };
}

/**
 * Which cue each bookmark of this video stands for: the cue with the same text whose start (on the
 * video's clock, through `at`) is nearest the bookmark's. Bookmarks whose text is not in the track match none.
 */
export function bookmarkedCues(bookmarks: readonly LineBookmark[], cues: readonly { text: string; startMs: number }[], at: (startMs: number) => number): Set<number> {
  const byText = new Map<string, number[]>();
  cues.forEach((c, i) => {
    const text = c.text.replace(/\n/g, ' ');
    byText.set(text, [...(byText.get(text) ?? []), i]);
  });
  const out = new Set<number>();
  for (const b of bookmarks) {
    const candidates = byText.get(b.text);
    if (!candidates) continue;
    let best = candidates[0]!;
    for (const i of candidates) if (Math.abs(at(cues[i]!.startMs) - b.source.startMs) < Math.abs(at(cues[best]!.startMs) - b.source.startMs)) best = i;
    out.add(best);
  }
  return out;
}

// ---------------------------------------------------------------- storage (background only)

let queue: Promise<unknown> = Promise.resolve();

function queued<T>(work: () => Promise<T>): Promise<T> {
  const next = queue.then(work);
  queue = next.catch(() => {});
  return next;
}

export async function loadBookmarks(lang: string): Promise<LineBookmark[]> {
  const key = bookmarkKey(lang);
  const stored = (await browser.storage.local.get(key))[key];
  return Array.isArray(stored) ? (stored as LineBookmark[]) : [];
}

/** Adds the line, or takes it away when it was kept already. */
export function toggleBookmark(line: NewBookmark): Promise<{ saved: boolean; bookmark: LineBookmark }> {
  return queued(async () => {
    const before = await loadBookmarks(line.lang);
    const result = toggled(before, line, () => ({ id: crypto.randomUUID(), at: Date.now() }));
    await browser.storage.local.set({ [bookmarkKey(line.lang)]: result.list });
    const kept = new Set(result.list.map((b) => b.id));
    removed(before.filter((b) => !kept.has(b.id)).map((b) => b.id));
    return { saved: result.saved, bookmark: result.bookmark };
  });
}

export function removeBookmark(lang: string, id: string): Promise<boolean> {
  return queued(async () => {
    const list = await loadBookmarks(lang);
    const kept = list.filter((b) => b.id !== id);
    if (kept.length === list.length) return false;
    await browser.storage.local.set({ [bookmarkKey(lang)]: kept });
    removed([id]);
    return true;
  });
}

/** W51 (SUB-78): a card was made from a saved line; later cards from it take the media from this one. */
export function noteCardMade(lang: string, id: string, card: { cardId: string; sceneId: string; headword: string }): Promise<boolean> {
  return queued(async () => {
    const list = await loadBookmarks(lang);
    const at = list.findIndex((b) => b.id === id);
    if (at < 0) return false;
    const b = list[at]!;
    const next = [...list];
    next[at] = { ...b, cards: [...(b.cards ?? []).filter((c) => c.sceneId !== card.sceneId), card] };
    await browser.storage.local.set({ [bookmarkKey(lang)]: next });
    return true;
  });
}

/** W51: every saved line of every language, by storage key (for backups and the export). */
export async function allBookmarks(): Promise<Record<string, LineBookmark[]>> {
  const everything = (await browser.storage.local.get(null)) as Record<string, unknown>;
  return Object.fromEntries(Object.entries(everything).filter(([key, value]) => key.startsWith(BOOKMARK_KEY_PREFIX) && Array.isArray(value)) as [string, LineBookmark[]][]);
}

/** W74 (DATA-04): changes one language's list (by its storage key) in turn with every other change; removed lines lose their moments as usual. */
export function changeBookmarks(key: string, change: (list: LineBookmark[]) => LineBookmark[]): Promise<void> {
  return queued(async () => {
    const stored = (await browser.storage.local.get(key))[key];
    const before = Array.isArray(stored) ? (stored as LineBookmark[]) : [];
    const after = change(before);
    await browser.storage.local.set({ [key]: after });
    const kept = new Set(after.map((b) => b.id));
    removed(before.filter((b) => !kept.has(b.id)).map((b) => b.id));
  });
}

/** W51: put back saved lines from a backup, replacing those kept now. */
export function restoreBookmarks(lists: Record<string, unknown>): Promise<number> {
  return queued(async () => {
    const now = await allBookmarks();
    const wanted = Object.entries(lists).filter(([key, value]) => key.startsWith(BOOKMARK_KEY_PREFIX) && Array.isArray(value)) as [string, LineBookmark[]][];
    const gone = Object.keys(now).filter((key) => !wanted.some(([k]) => k === key));
    if (gone.length) await browser.storage.local.remove(gone);
    if (wanted.length) await browser.storage.local.set(Object.fromEntries(wanted.map(([k, v]) => [k, v.slice(0, MAX_BOOKMARKS)])));
    return wanted.reduce((sum, [, v]) => sum + v.length, 0);
  });
}
