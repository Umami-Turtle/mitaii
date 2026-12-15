/**
 * The toolbar popup's way to the progress page (W35): one button, and a line when the weekly
 * known-word sweep (KNOW-11) is due ("12 words look known: check them").
 */
import { Button } from '@ui-sdk/react/button';
import { useEffect, useState } from 'react';
import { browser } from 'wxt/browser';
import { t } from '../i18n/index.ts';
import { useT } from '../i18n/react.tsx';
import { sweepCount } from './messages.ts';

export function ProgressLink({ lang }: { lang: string }) {
  useT();
  const [sweep, setSweep] = useState<{ total: number; due: boolean }>();
  useEffect(() => {
    let current = true;
    sweepCount(lang).then(
      (s) => current && setSweep(s),
      () => current && setSweep(undefined),
    );
    return () => {
      current = false;
    };
  }, [lang]);
  const due = Boolean(sweep?.due);
  return (
    <section className="progress-link" aria-label={t('progress.popup.open')} style={{ display: 'flex', flexDirection: 'column', alignItems: 'flex-start', gap: 6 }}>
      {due && <span className="muted">{t('progress.popup.sweep', { count: sweep!.total })}</span>}
      <Button
        data-variant={due ? 'solid' : 'ghost'}
        onClick={() => void browser.tabs.create({ url: (browser.runtime.getURL as (path: string) => string)('/progress.html') }).then(() => window.close())}
      >
        {t('progress.popup.open')}
      </Button>
    </section>
  );
}
