/**
 * About and licences (LEGAL-02, DICT-04): the dictionaries on this device, where their data comes
 * from and the terms it is shared under, and downloading or removing language packs (PLAT-17).
 *
 * Credits are read from each pack's manifest, which `mitaii-pack` writes from
 * `crates/mitaii-pack/src/licenses.rs`, so this screen always matches the data installed.
 */
import type { PackSource as DataSource } from '@mitaii/engine/view';
import { Button } from '@ui-sdk/react/button';
import { Progress, ProgressIndicator, ProgressLabel, ProgressTrack, ProgressValue } from '@ui-sdk/react/progress';
import { useCallback, useEffect, useState } from 'react';
import { browser } from 'wxt/browser';
import { formatList, languageName } from '../../../lib/i18n/format.ts';
import { t } from '../../../lib/i18n/index.ts';
import { useT } from '../../../lib/i18n/react.tsx';
import { callModule } from '../../../lib/modules/types.ts';
import { TierNote } from '../../../lib/onboarding/tier-note.tsx';
import { requestPackAccess } from '../../../lib/packs/download.ts';
import type { PackCredits } from '../../../lib/packs/handler.ts';
import type { PackInfo } from '../../../lib/packs/types.ts';


function megabytes(bytes: number | undefined): string {
  return bytes ? t('settings.about.megabytes', { n: Math.round(bytes / 1e6) }) : '';
}

function PackRow({ pack, onChange }: { pack: PackInfo; onChange: () => void }) {
  useT();
  const name = languageName(pack.lang);
  const busy = pack.install.state === 'downloading' || pack.install.state === 'verifying';
  const canUpdate = pack.source === 'installed' && pack.latest && pack.latest !== pack.version;
  const status = pack.source === 'bundled' ? t('settings.about.bundled') : pack.source === 'installed' ? t('settings.about.installed') : t('settings.about.notInstalled');
  const sep = t('common.separator');

  const install = () => {
    // The permission prompt only shows from a click, so ask before anything else is awaited.
    void requestPackAccess()
      .then((granted) => granted && callModule({ type: 'packs:install', lang: pack.lang }))
      .finally(onChange);
  };
  const remove = () => void callModule({ type: 'packs:remove', lang: pack.lang }).finally(onChange);

  return (
    <li className="pack-row">
      <div className="setting-row">
        <div>
          <strong>{name}</strong>
          <div className="section-note">
            {status}
            {pack.version ? `${sep}${t('settings.about.version', { version: pack.version })}` : ''}
            {pack.source === 'none' && pack.downloadSize ? `${sep}${megabytes(pack.downloadSize)}` : ''}
            {pack.glossLangs.length ? `${sep}${t('settings.about.glossesFrom', { languages: formatList(pack.glossLangs.map(languageName), 'unit') })}` : ''}
          </div>
          <TierNote lang={pack.lang} version={`${pack.source}:${pack.version ?? ''}`} className="section-note tier-note" />
          {pack.install.error && <div className="section-note" role="alert">{pack.install.error}</div>}
        </div>
        <div style={{ display: 'flex', gap: 8 }}>
          {pack.source !== 'bundled' && (busy || pack.source === 'none' || canUpdate || pack.install.state === 'failed' || pack.install.state === 'needs-permission') && (
            // Stays (disabled) while the download runs, so keyboard focus is not lost.
            <Button onClick={install} disabled={busy} focusableWhenDisabled>
              {pack.install.state === 'needs-permission' ? t('settings.about.allowAccess') : pack.install.state === 'failed' ? t('common.tryAgain') : canUpdate ? t('settings.about.update') : t('common.download')}
            </Button>
          )}
          {pack.source === 'installed' && !busy && (
            <Button onClick={remove} aria-label={t('settings.about.removeName', { name })}>
              {t('settings.about.remove')}
            </Button>
          )}
        </div>
      </div>
      {busy && (
        <Progress value={pack.install.total ? Math.round((pack.install.received / pack.install.total) * 100) : null}>
          <ProgressLabel>{t('settings.about.downloading', { name })}</ProgressLabel>
          <ProgressValue />
          <ProgressTrack>
            <ProgressIndicator />
          </ProgressTrack>
        </Progress>
      )}
    </li>
  );
}

function SourceItem({ source }: { source: DataSource }) {
  useT();
  const sep = t('common.separator');
  return (
    <li className="source">
      <a href={source.url} target="_blank" rel="noreferrer">
        {source.name}
      </a>
      {source.version && <span className="section-note">{sep}{t('settings.about.version', { version: source.version })}</span>}
      <div className="section-note">
        {t('settings.about.license')}{' '}
        {source.licenseUrl ? (
          <a href={source.licenseUrl} target="_blank" rel="noreferrer">
            {source.license}
          </a>
        ) : (
          source.license
        )}
        {source.usedFor && (
          <>
            {sep}
            {t('settings.about.usedFor', { what: source.usedFor })}
          </>
        )}
      </div>
      {source.attribution && (
        <p className="section-note">
          {t('settings.about.credit', { who: source.attribution })}
        </p>
      )}
    </li>
  );
}

/** Every distinct dataset in a pack: its own sources and those of its gloss files. */
function packSources(credits: PackCredits): DataSource[] {
  const all = [...credits.sources, ...credits.glosses.flatMap((g) => g.sources)];
  const seen = new Set<string>();
  return all.filter((s) => {
    const key = `${s.name}|${s.version ?? ''}|${s.usedFor ?? ''}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

export function AboutSection() {
  useT();
  const [packs, setPacks] = useState<PackInfo[]>();
  const [credits, setCredits] = useState<PackCredits[]>();
  const [error, setError] = useState('');

  const refresh = useCallback(() => {
    callModule<PackInfo[]>({ type: 'packs:list' }).then(setPacks, (e: Error) => setError(e.message));
    callModule<PackCredits[]>({ type: 'packs:sources' }).then(setCredits, (e: Error) => setError(e.message));
  }, []);
  useEffect(refresh, [refresh]);

  // Follow a download while one runs.
  const downloading = packs?.some((p) => p.install.state === 'downloading' || p.install.state === 'verifying');
  useEffect(() => {
    if (!downloading) return;
    const timer = setInterval(() => {
      callModule<PackInfo[]>({ type: 'packs:list' }).then((next) => {
        setPacks(next);
        if (!next.some((p) => p.install.state === 'downloading' || p.install.state === 'verifying')) refresh();
      }, () => {});
    }, 700);
    return () => clearInterval(timer);
  }, [downloading, refresh]);

  return (
    <div className="setting-list about">
      {error && (
        <p className="section-note" role="alert">
          {t('settings.about.loadFailed', { error })}
        </p>
      )}
      <h3>{t('settings.about.packsTitle')}</h3>
      <p className="section-note">{t('settings.about.packsNote')}</p>
      <ul className="pack-list" style={{ listStyle: 'none', margin: 0, padding: 0, display: 'flex', flexDirection: 'column', gap: 10 }}>
        {packs?.map((p) => <PackRow key={p.lang} pack={p} onChange={refresh} />)}
      </ul>

      <h3>{t('settings.about.sourcesTitle')}</h3>
      <p className="section-note">{t('settings.about.sourcesNote')}</p>
      {credits && !credits.length && <p className="section-note">{t('settings.about.noneYet')}</p>}
      {credits?.map((c) => (
        <section key={c.lang} aria-label={languageName(c.lang)}>
          <h4 style={{ margin: '8px 0 4px' }}>
            {languageName(c.lang)}
            <span className="section-note">{t('common.separator')}{t('settings.about.version', { version: c.version })}</span>
          </h4>
          <ul style={{ margin: 0, paddingLeft: 18, display: 'flex', flexDirection: 'column', gap: 6 }}>
            {packSources(c).map((s) => (
              <SourceItem key={`${s.name}|${s.usedFor ?? ''}|${s.version ?? ''}`} source={s} />
            ))}
          </ul>
        </section>
      ))}

      <h3>{t('settings.about.softwareTitle')}</h3>
      <p className="section-note">
        {t('settings.about.software')}{' '}
        <a href="https://www.gnu.org/licenses/agpl-3.0.html" target="_blank" rel="noreferrer">
          AGPL-3.0
        </a>
        {`${t('common.separator')}${browser.runtime.getManifest?.().version ?? ''}`}
      </p>
    </div>
  );
}
