/**
 * W63 (DISC-03): priming opened from the player (`#ready`): the lines of the video that waits in its tab,
 * and back to it afterwards.
 */
import { useCallback, useEffect, useState } from 'react';
import { useT } from '../../lib/i18n/react.tsx';
import { ready, type ReadyPayload } from '../../lib/watch/ready.ts';
import { Prime } from './Prime.tsx';

export function Ready({ onDone }: { onDone: () => void }) {
  const t = useT();
  const [video, setVideo] = useState<ReadyPayload | null>();
  useEffect(() => {
    void ready.lines().then(setVideo, () => setVideo(null));
  }, []);
  const back = useCallback(() => {
    if (video?.tabId == null) return onDone();
    // The tab was closed meanwhile: the library stays instead.
    void ready.back(video.tabId).then((there) => there || onDone(), onDone);
  }, [video, onDone]);
  if (video === undefined) return <main className="library-page prime-page"><p className="muted" role="status">{t('library.words.loading')}</p></main>;
  return <Prime lang={video?.lang ?? ''} video={video ?? undefined} onDone={back} />;
}
