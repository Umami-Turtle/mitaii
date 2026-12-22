/** ENG-09 (W74): Settings → About: keep a list of errors, read it, copy it. Nothing is sent from here. */
import { Button } from '@ui-sdk/react/button';
import { useEffect, useState } from 'react';
import { browser } from 'wxt/browser';
import { useT } from '../i18n/react.tsx';
import { SettingSwitch } from '../mining/MiningSettings.tsx';
import { deviceParts } from '../sync/messages.ts';
import { keepProblems, loadProblems, problemReport, type Problems } from './log.ts';

export function ProblemsPanel() {
  const t = useT();
  const [problems, setProblems] = useState<Problems>();
  const [copied, setCopied] = useState(false);
  const refresh = () => loadProblems().then(setProblems, () => {});
  useEffect(() => void refresh(), []);
  if (!problems) return null;
  const report = problemReport(problems.list, { version: browser.runtime.getManifest?.().version ?? '', ...deviceParts(navigator.userAgent) });
  const keep = (on: boolean) => {
    setCopied(false);
    void keepProblems(on).then(refresh);
  };
  return (
    <section aria-labelledby="problems-title">
      <h3 id="problems-title">{t('problems.title')}</h3>
      <SettingSwitch label={t('problems.keep')} description={t('problems.keepHint')} checked={problems.on} onChange={keep} />
      {problems.on && !problems.list.length && <p className="section-note">{t('problems.none')}</p>}
      {problems.on && problems.list.length > 0 && (
        <>
          <pre className="problem-report" role="region" aria-label={t('problems.report')} tabIndex={0} lang="en">
            {report}
          </pre>
          <div className="mining-actions">
            <Button onClick={() => void navigator.clipboard.writeText(report).then(() => setCopied(true), () => {})}>{t('problems.copy')}</Button>
            <Button data-variant="ghost" onClick={() => keep(true)}>
              {t('problems.clear')}
            </Button>
          </div>
        </>
      )}
      <p className="section-note" role="status">
        {copied ? t('problems.copied') : ''}
      </p>
    </section>
  );
}
