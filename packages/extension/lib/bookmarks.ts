/**
 * SUB-18: lines the learner bookmarked while watching, to decide later what to mine. A bookmark keeps
 * the line, its translation, who said it and the moment (the same `SceneSource` a card keeps, on the
 * video's clock), but no picture or sound: those are stored per card by the card pipeline, and a card
 * made by opening the moment again gets both (docs/architecture.md, "Watching tools").
 *
 * Kept in `storage.local` under `lineBookmarks:<lang>`, newest first, and written only by the background
 * (`overlay:bookmark` and friends in lib/overlay/handler.ts), so two tabs never undo each other's writes.
 */
import { browser } from 'wxt/browser';
import type { SceneSource } from './cards.ts';

export interface LineBookmark {
  id: string;
  lang: string;
  /** The line as shown, line breaks as spaces. */
  text: string;
  translation?: string;
  speaker?: string;
  /** Where and when; `startMs`/`endMs` on the video's clock, like a card's scene. */
  source: SceneSource;
  /** When it was saved. */
  at: number;
}

export type NewBookmark = Omit<LineBookmark, 'id' | 'at'>;

/** At most this many per language; the oldest go first. */
export const MAX_BOOKMARKS = 2000;
/** Two bookmarks of the same text this close in time are the same line. */
const SAME_LINE_MS = 1500;

export const bookmarkKey = (lang: string) => `lineBookmarks:${lang}`;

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
    const result = toggled(await loadBookmarks(line.lang), line, () => ({ id: crypto.randomUUID(), at: Date.now() }));
    await browser.storage.local.set({ [bookmarkKey(line.lang)]: result.list });
    return { saved: result.saved, bookmark: result.bookmark };
  });
}

export function removeBookmark(lang: string, id: string): Promise<boolean> {
  return queued(async () => {
    const list = await loadBookmarks(lang);
    const kept = list.filter((b) => b.id !== id);
    if (kept.length === list.length) return false;
    await browser.storage.local.set({ [bookmarkKey(lang)]: kept });
    return true;
  });
}
