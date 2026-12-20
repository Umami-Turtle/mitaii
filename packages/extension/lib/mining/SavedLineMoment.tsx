/**
 * SUB-78 (W51): a saved line's moment on the cards page: its picture and a button for its sound, loaded
 * when the line scrolls into view; and the space all saved lines' media take, with a way to free it.
 */
import { Button } from '@ui-sdk/react/button';
import { useEffect, useRef, useState } from 'react';
import type { AudioClip } from '../capture/clip.ts';
import type { MomentInfo } from '../capture/moments.ts';
import { playClip } from '../capture/player.ts';
import { formatBytes } from './format.ts';
import './mining.css';
import { useT } from '../i18n/react.tsx';
import { callModule } from '../modules/types.ts';

/** What is stored for each saved line of a language; reloads when `version` changes. */
export function useMoments(lang: string, version: unknown): Record<string, MomentInfo> {
  const [moments, setMoments] = useState<Record<string, MomentInfo>>({});
  useEffect(() => {
    let alive = true;
    void callModule<Record<string, MomentInfo>>({ type: 'mining:moments', lang }).then((m) => alive && setMoments(m ?? {}), () => {});
    return () => {
      alive = false;
    };
  }, [lang, version]);
  return moments;
}

export function SavedLineMoment({ id, info, text }: { id: string; info?: MomentInfo; text: string }) {
  const t = useT();
  const box = useRef<HTMLDivElement>(null);
  const [media, setMedia] = useState<{ frame?: string; audio?: AudioClip }>();
  useEffect(() => {
    if (!info || media || !box.current) return;
    const load = () => void callModule<{ frame?: string; audio?: AudioClip }>({ type: 'mining:moment', id }).then(setMedia, () => setMedia({}));
    if (typeof IntersectionObserver === 'undefined') return load();
    const seen = new IntersectionObserver((entries) => {
      if (entries.some((e) => e.isIntersecting)) {
        seen.disconnect();
        load();
      }
    });
    seen.observe(box.current);
    return () => seen.disconnect();
  }, [id, info, media]);
  if (!info || (!info.frame && !info.audio)) return null;
  return (
    <div ref={box} className="saved-moment">
      {media?.frame && <img src={media.frame} alt="" className="saved-moment-frame" />}
      {info.audio && (
        <Button data-variant="ghost" disabled={!media?.audio} aria-label={t('mining.saved.playName', { text })} onClick={() => media?.audio && void playClip(media.audio).done}>
          {t('mining.saved.play')}
        </Button>
      )}
    </div>
  );
}

/** The space saved lines' pictures and sounds take, and a button that removes them (the lines stay). */
export function MomentStorage({ onRemoved }: { onRemoved?: () => void }) {
  const t = useT();
  const [used, setUsed] = useState<{ count: number; bytes: number }>();
  const [status, setStatus] = useState('');
  const load = () => void callModule<{ moments: { count: number; bytes: number } }>({ type: 'mining:storage' }).then((s) => setUsed(s.moments), () => {});
  useEffect(load, []);
  if (!used?.count) return null;
  return (
    <p className="muted saved-storage">
      {t('mining.saved.storage', { count: used.count, size: formatBytes(used.bytes) })}{' '}
      <Button
        data-variant="ghost"
        onClick={() =>
          void callModule<{ count: number; bytes: number }>({ type: 'mining:removeMoments' }).then((r) => {
            setStatus(t('mining.saved.removed', { count: r.count, size: formatBytes(r.bytes) }));
            load();
            onRemoved?.();
          })
        }
      >
        {t('mining.saved.remove')}
      </Button>
      <span role="status">{status}</span>
    </p>
  );
}
