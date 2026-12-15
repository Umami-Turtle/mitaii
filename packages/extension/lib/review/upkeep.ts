/**
 * The cards' background upkeep, started once with the background service: the due counts on the
 * toolbar icon (SRS-31) and, once, moving old frames into files (MINE-25).
 */
import { migrateFramesIfNeeded } from '../frames.ts';
import { startDueBadge } from './badge.ts';

export function startCardUpkeep(): void {
  startDueBadge();
  // A little after start-up, so opening the extension is not slowed by it.
  setTimeout(() => {
    void migrateFramesIfNeeded()
      .then((report) => report && report.moved && console.info('[mitaii] moved card pictures into files', report))
      .catch((error) => console.warn('[mitaii] moving card pictures into files failed; it is tried again at the next start', error));
  }, 5000);
}
