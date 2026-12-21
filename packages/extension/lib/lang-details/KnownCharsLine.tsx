/**
 * W57 (LANG-36): the progress page's line on known characters: how many kanji (or Chinese characters) the
 * learner knows from the words they know, a few of the most used, and the way to the character page.
 */
import { Button } from '@ui-sdk/react/button';
import { useEffect, useState } from 'react';
import { useT } from '../i18n/react.tsx';
import { callModule } from '../modules/types.ts';
import type { KnownCharsSummary } from './characters.ts';

export function KnownCharsLine({ lang }: { lang: string }) {
  const t = useT();
  const [summary, setSummary] = useState<KnownCharsSummary>();
  useEffect(() => {
    if (lang !== 'ja' && lang !== 'zh') return;
    let live = true;
    callModule<KnownCharsSummary>({ type: 'depth:knownChars', lang }).then((s) => live && setSummary(s), () => {});
    return () => {
      live = false;
    };
  }, [lang]);
  if (!summary) return null;
  const first = summary.chars[0];
  return (
    <p className="known-chars" data-count={summary.count}>
      {t(lang === 'ja' ? 'character.knownCount' : 'character.knownCountZh', { count: summary.count })}
      {summary.count > 0 && (
        <span className="known-chars-sample" lang={lang}>
          {' '}
          {summary.chars.slice(0, 12).join(' ')}
        </span>
      )}{' '}
      <Button data-variant="ghost" render={<a href={`character.html?${new URLSearchParams({ lang, ...(first ? { c: first } : {}) })}`} />}>
        {t('character.openPage')}
      </Button>
    </p>
  );
}
