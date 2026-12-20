/**
 * SUB-72: which kinds of text the subtitle line and the translation line leave out. Kept in
 * `storage.local` under `subtitleCleanup`; the subtitle manager changes it and every open video
 * follows at once. The cleanup itself is the engine's (`cleanupCues`), and it is only a view:
 * the file's own text is never changed.
 */
import type { CleanupOptions, NormaliseOptions } from '@mitaii/engine';
import { browser } from 'wxt/browser';
import type { SubtitleRole } from '../protocol.ts';

export const CLEANUP_KEY = 'subtitleCleanup';

/** W53 (SUB-73): each line also has the line normalisation rules, applied after the cleanup. */
export type CleanupSettings = Record<SubtitleRole, Required<CleanupOptions> & Required<NormaliseOptions>>;

/**
 * The subtitle line shows what is said: notes for the hard of hearing, speaker names and music
 * symbols go. The translation line keeps them, to follow the scene in the learner's own language.
 */
export const DEFAULT_CLEANUP: CleanupSettings = {
  // W53 (SUB-73): joining broken lines and tidying phrase spaces are on (measured safe on real tracks:
  // docs/architecture.md section "Fixing, exporting and tidying lines"); splitting long lines guesses
  // their timing, so it waits to be turned on.
  subtitles: { hearingImpaired: true, speakers: true, music: true, joinBroken: true, splitLong: false, cjkSpaces: true },
  translation: { hearingImpaired: false, speakers: false, music: false, joinBroken: true, splitLong: false, cjkSpaces: true },
};

export function normalizeCleanup(raw: unknown): CleanupSettings {
  const value = (raw ?? {}) as Partial<Record<SubtitleRole, Partial<CleanupOptions>>>;
  const role = (r: SubtitleRole) => {
    const v = value[r] ?? {};
    const d = DEFAULT_CLEANUP[r];
    const n = v as Partial<NormaliseOptions>;
    return { hearingImpaired: v.hearingImpaired ?? d.hearingImpaired, speakers: v.speakers ?? d.speakers, music: v.music ?? d.music, joinBroken: n.joinBroken ?? d.joinBroken, splitLong: n.splitLong ?? d.splitLong, cjkSpaces: n.cjkSpaces ?? d.cjkSpaces };
  };
  return { subtitles: role('subtitles'), translation: role('translation') };
}

export async function loadCleanup(): Promise<CleanupSettings> {
  return normalizeCleanup((await browser.storage.local.get(CLEANUP_KEY))[CLEANUP_KEY]);
}

export async function saveCleanup(settings: CleanupSettings): Promise<void> {
  await browser.storage.local.set({ [CLEANUP_KEY]: settings });
}

/** Whether any option is on. */
export const cleansAnything = (o: CleanupOptions & NormaliseOptions) => Boolean(o.hearingImpaired || o.speakers || o.music || normalises(o));

/** W53 (SUB-73): whether any line normalisation rule is on (they apply to every track, not only ones with notes). */
export const normalises = (o: NormaliseOptions) => Boolean(o.joinBroken || o.splitLong || o.cjkSpaces);
