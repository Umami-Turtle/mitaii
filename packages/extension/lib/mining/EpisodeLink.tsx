/**
 * MINE-13 (W51): on the progress page, a session's link to its after-watching page, shown only while the
 * episode's lines are kept (the last 60 videos).
 */
import { useEffect, useState } from 'react';
import { useT } from '../i18n/react.tsx';
import { callModule } from '../modules/types.ts';

let kept: Promise<Set<string>> | undefined;
const keptIds = () => (kept ??= callModule<string[]>({ type: 'mining:episodeIds' }).then((ids) => new Set(ids), () => new Set<string>()));

export function EpisodeLink({ id }: { id: string }) {
  const t = useT();
  const [shown, setShown] = useState(false);
  useEffect(() => void keptIds().then((ids) => setShown(ids.has(id))), [id]);
  if (!shown) return null;
  return (
    <p>
      <a href={`/episode.html#${encodeURIComponent(id)}`}>{t('mining.episode.link')}</a>
    </p>
  );
}
