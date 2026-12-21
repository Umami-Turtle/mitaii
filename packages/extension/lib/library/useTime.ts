/**
 * DISC-13 (W55): a page's time in the immersion log, counted like the reader's own reading time
 * (READ-07, `readingTimeToAdd`): only while the page is shown and the learner did something in the last
 * two minutes; ticks every 15 seconds and when the page is hidden.
 */
import { useEffect } from 'react';
import { readingTimeToAdd } from '../reader/marks.ts';
import { library } from './client.ts';
import type { TimeKind } from './timelog.ts';

export const TICK_MS = 15_000;

export function useImmersionTime(kind: TimeKind, lang: string | undefined, source: string | undefined): void {
  useEffect(() => {
    if (!lang || !source) return;
    let last = Date.now();
    let activity = Date.now();
    const active = () => (activity = Date.now());
    const tick = () => {
      const now = Date.now();
      const add = readingTimeToAdd(now - last, now - activity, document.visibilityState === 'visible');
      last = now;
      if (add > 0) void library.logTime(kind, lang, add, source).catch(() => {});
    };
    const onHide = () => document.visibilityState === 'hidden' && tick();
    const events = ['pointermove', 'pointerdown', 'keydown', 'wheel', 'scroll'] as const;
    for (const e of events) window.addEventListener(e, active, { passive: true, capture: true });
    document.addEventListener('visibilitychange', onHide);
    const timer = window.setInterval(tick, TICK_MS);
    return () => {
      tick();
      clearInterval(timer);
      document.removeEventListener('visibilitychange', onHide);
      for (const e of events) window.removeEventListener(e, active, { capture: true });
    };
  }, [kind, lang, source]);
}
