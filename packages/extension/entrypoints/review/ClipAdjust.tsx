/**
 * Moving the part of a card's recording that plays (MINE-04 "adjustable afterwards"): the clip was
 * cut with a second of recording kept on both sides, so its start and end can be nudged here
 * without re-encoding anything. Each change is saved at once (`adjustSceneAudio`) and the caller
 * plays the new range.
 */
import { Button } from '@ui-sdk/react/button';
import { useState } from 'react';
import type { AudioClip } from '../../lib/capture/clip.ts';
import { adjustRange } from '../../lib/capture/clip.ts';
import { formatNumber } from '../../lib/i18n/format.ts';
import { useT } from '../../lib/i18n/react.tsx';

/** How far one press moves the start or the end. */
export const CLIP_STEP_MS = 200;

const seconds = (ms: number) => formatNumber(ms / 1000, { minimumFractionDigits: 1, maximumFractionDigits: 1 });

export function ClipAdjust({ clip, onAdjust }: { clip: AudioClip; onAdjust: (startMs: number, endMs: number) => Promise<AudioClip | undefined> }) {
  const t = useT();
  const [state, setState] = useState<'idle' | 'saved' | 'failed'>('idle');
  const [busy, setBusy] = useState(false);
  const { clipStartMs: start, clipEndMs: end, durationMs: total } = clip;

  const move = async (startMs: number, endMs: number) => {
    const next = adjustRange(clip, startMs, endMs);
    if (next.clipStartMs === start && next.clipEndMs === end) return;
    setBusy(true);
    try {
      setState((await onAdjust(next.clipStartMs, next.clipEndMs)) ? 'saved' : 'failed');
    } catch {
      setState('failed');
    }
    setBusy(false);
  };

  const params = { start: seconds(start), end: seconds(end), total: seconds(total) };
  // Buttons that reach a limit stay focusable (disabled), so the keyboard focus is not lost.
  const buttons = [
    { key: 'startEarlier', label: t('clipAdjust.startEarlier'), off: start <= 0, run: () => move(start - CLIP_STEP_MS, end) },
    { key: 'startLater', label: t('clipAdjust.startLater'), off: start + CLIP_STEP_MS > end - 200, run: () => move(start + CLIP_STEP_MS, end) },
    { key: 'endEarlier', label: t('clipAdjust.endEarlier'), off: end - CLIP_STEP_MS < start + 200, run: () => move(start, end - CLIP_STEP_MS) },
    { key: 'endLater', label: t('clipAdjust.endLater'), off: end >= total, run: () => move(start, end + CLIP_STEP_MS) },
  ];
  return (
    <div className="clip-adjust" role="group" aria-label={t('clipAdjust.group')}>
      <div className="clip-adjust-buttons">
        {buttons.map((b) => (
          <Button key={b.key} data-variant="ghost" data-clip={b.key} disabled={busy || b.off} focusableWhenDisabled onClick={() => void b.run()}>
            {b.label}
          </Button>
        ))}
      </div>
      <p className={`muted clip-range${state === 'failed' ? ' error' : ''}`} role="status">
        {state === 'failed' ? t('clipAdjust.failed') : state === 'saved' ? t('clipAdjust.saved', params) : t('clipAdjust.range', params)}
      </p>
    </div>
  );
}
