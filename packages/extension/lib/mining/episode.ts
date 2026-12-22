/**
 * MINE-13, MINE-14, MINE-18, MINE-22 (W51): what the after-watching page knows about one episode, and the
 * overlay's side of keeping it. Framework-free and without the database: the overlay imports this.
 *
 * The overlay saves an `EpisodeRecord` with each watch summary (DISC-04, same id), so every session on the
 * progress page has its lines and lookups; the background keeps the latest in their own database
 * (episodes-db.ts). The page (entrypoints/episode/) reads it back with `mining:episode`.
 */
import type { KnowledgeRecord } from '@mitaii/engine/view';
import type { SceneSource } from '../cards.ts';
import { callModule } from '../modules/types.ts';

export interface EpisodeLine {
  text: string;
  /** On the video's clock, milliseconds (subtitle offsets applied). */
  startMs: number;
  endMs: number;
  translation?: string;
  speaker?: string;
}

export interface EpisodeRecord {
  /** The watch session's id (lib/knowledge/watch.ts). */
  id: string;
  lang: string;
  /** The video, without a moment. */
  source: Omit<SceneSource, 'startMs' | 'endMs'>;
  startedAt: number;
  savedAt: number;
  lines: EpisodeLine[];
  /** Words looked up (a glance or the full entry), by line index; each word once per line. */
  lookups: { line: number; key: string }[];
  /** W72 (AI-11, AI-13): the last line that was on screen; nothing after it is told to anyone who has not watched on. */
  seenTo?: number;
  /** The video reached its end (or its credits) while watching. */
  ended?: boolean;
  /** Cards made for this episode automatically (MINE-22), so they can be taken back. */
  autoMined?: BulkMade[];
}

/** One card a bulk or automatic mining made, enough to take it back. */
export interface BulkMade {
  cardId: string;
  sceneId: string;
  /** As in `MineUndo`: the word's record before a new card changed it (taking the card back replays it, KNOW-25). */
  previous?: KnowledgeRecord | null;
  itemKey?: string;
  created: boolean;
}

/** Most lines kept for one episode (a feature film has about 1,500). */
export const MAX_EPISODE_LINES = 4000;

/** Sends the episode's lines and lookups to the background (the overlay calls this with each summary save). */
export function saveEpisode(record: Omit<EpisodeRecord, 'savedAt'>): Promise<unknown> {
  return callModule({ type: 'mining:saveEpisode', record: { ...record, lines: record.lines.slice(0, MAX_EPISODE_LINES) } });
}

/**
 * The video ended: the record is marked so, and when the learner chose to (MINE-22) a card is made for every
 * word looked up this episode. Resolves to what was made (for the overlay's note with its undo).
 */
export function finishEpisode(id: string): Promise<{ made: number; undo: BulkMade[] } | null> {
  return callModule<{ made: number; undo: BulkMade[] } | null>({ type: 'mining:finishEpisode', id });
}

/** Takes back cards made in one go (the overlay's undo for MINE-22). */
export function undoBulk(made: BulkMade[]): Promise<unknown> {
  return callModule({ type: 'mining:undoBulk', made });
}

/** Opens the after-watching page for a session. */
export function openEpisode(id: string): Promise<unknown> {
  return callModule({ type: 'mining:openEpisode', id });
}
