/**
 * W71 (SUB-65): once the learner has pointed at a site's own subtitles and no site profile knows them yet, a quiet
 * offer to pass that on, so the site works for everyone (lib/adapters/profiles/learned.ts).
 */
import { Button } from '@ui-sdk/react/button';
import { FieldDescription } from '@ui-sdk/react/field';
import { useEffect, useId, useState } from 'react';
import { learnedEntry, shareUrl } from '../../lib/adapters/profiles/learned.ts';
import { loadProfiles } from '../../lib/adapters/profiles/use.ts';
import { useT } from '../../lib/i18n/react.tsx';
import { loadWatching, siteMemory } from '../../lib/watching.ts';

export function ShareSite({ host }: { host: string }) {
  const t = useT();
  const hint = useId();
  const [url, setUrl] = useState<string>();
  useEffect(() => {
    let gone = false;
    void Promise.all([loadWatching(), loadProfiles()]).then(([watching, profiles]) => {
      const entry = learnedEntry(host, siteMemory(watching, host).hideSelector, { profiles });
      if (!gone) setUrl(entry && shareUrl(entry));
    });
    return () => void (gone = true);
  }, [host]);
  if (!url) return null;
  return (
    <>
      <Button data-variant="ghost" aria-describedby={hint} render={<a href={url} target="_blank" rel="noopener noreferrer" />}>
        {t('sitesPages.share')}
      </Button>
      <FieldDescription className="muted" id={hint}>
        {t('sitesPages.shareHint')}
      </FieldDescription>
    </>
  );
}
