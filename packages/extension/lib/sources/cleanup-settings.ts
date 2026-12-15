/**
 * SUB-72: which kinds of text the subtitle line and the translation line leave out. Kept in
 * `storage.local` under `subtitleCleanup`; the subtitle manager changes it and every open video
 * follows at once. The cleanup itself is the engine's (`cleanupCues`), and it is only a view:
 * the file's own text is never changed.
 */
import type { CleanupOptions } from '@mitaii/engine';
import { browser } from 'wxt/browser';
import type { SubtitleRole } from '../protocol.ts';

export const CLEANUP_KEY = 'subtitleCleanup';

export type CleanupSettings = Record<SubtitleRole, Required<CleanupOptions>>;

/**
 * The subtitle line shows what is said: notes for the hard of hearing, speaker names and music
 * symbols go. The translation line keeps them, to follow the scene in the learner's own language.
 */
export const DEFAULT_CLEANUP: CleanupSettings = {
  subtitles: { hearingImpaired: true, speakers: true, music: true },
  translation: { hearingImpaired: false, speakers: false, music: false },
};

export function normalizeCleanup(raw: unknown): CleanupSettings {
  const value = (raw ?? {}) as Partial<Record<SubtitleRole, Partial<CleanupOptions>>>;
  const role = (r: SubtitleRole) => {
    const v = value[r] ?? {};
    const d = DEFAULT_CLEANUP[r];
    return { hearingImpaired: v.hearingImpaired ?? d.hearingImpaired, speakers: v.speakers ?? d.speakers, music: v.music ?? d.music };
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
export const cleansAnything = (o: CleanupOptions) => Boolean(o.hearingImpaired || o.speakers || o.music);
