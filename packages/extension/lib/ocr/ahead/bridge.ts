/**
 * Messages between the reading side (content script, ahead.ts) and the page-world half (page.ts) of
 * reading ahead (W39). They travel as JSON strings in `CustomEvent`s on the document, which reach the
 * other world unchanged in Chromium and Firefox (as the Bilibili adapter's bridge does).
 */
import type { EngineOptions, FromEngine, ToEngine } from './engine.ts';

export const AHEAD_TO_PAGE = 'mitaii-ahead-to-page';
export const AHEAD_FROM_PAGE = 'mitaii-ahead-from-page';

export type ToPage =
  /** How many bytes of each video buffer to keep (0: reading ahead is not wanted in this tab). */
  | { type: 'keep'; bytes: number }
  /** Start a copy of the video whose `src` is this `blob:` address. */
  | { type: 'open'; id: string; src: string; options: EngineOptions }
  | { type: 'engine'; id: string; message: ToEngine }
  /** What reading ahead is doing, kept in the page as `__mitaiiAheadStatus` for tests and diagnostics (counts only, no text). */
  | { type: 'status'; status: unknown };

export type FromPage =
  | { type: 'opened'; id: string; mime: string }
  /** `not-mse`: the page did not make that address from a media source here (a file, a worker). */
  | { type: 'unavailable'; id: string; why: 'not-mse' | 'no-video' | 'no-api' | 'protected' }
  | { type: 'engine'; id: string; message: FromEngine };

export function sendToPage(doc: Document, message: ToPage): void {
  doc.dispatchEvent(new CustomEvent(AHEAD_TO_PAGE, { detail: JSON.stringify(message) }));
}

export function sendFromPage(doc: Document, message: FromPage): void {
  doc.dispatchEvent(new CustomEvent(AHEAD_FROM_PAGE, { detail: JSON.stringify(message) }));
}

/** The message in an event, or undefined when it is not one of ours. */
export function readDetail<T extends { type: string }>(event: Event): T | undefined {
  const detail = (event as CustomEvent<unknown>).detail;
  if (typeof detail !== 'string') return undefined;
  try {
    const value = JSON.parse(detail) as T;
    return value && typeof value.type === 'string' ? value : undefined;
  } catch {
    return undefined;
  }
}
