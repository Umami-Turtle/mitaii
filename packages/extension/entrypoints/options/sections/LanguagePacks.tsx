/**
 * Settings → Dictionaries, first: the language dictionaries (packs, PLAT-17) on this device, with
 * downloading, updating and removing them. mitaii downloads a language's dictionary by itself the
 * first time it is needed (lib/languages.ts); this is where the learner sees and manages them.
 */
import { Button } from '@ui-sdk/react/button';
import { Progress, ProgressIndicator, ProgressLabel, ProgressTrack, ProgressValue } from '@ui-sdk/react/progress';
import { useCallback, useEffect, useRef, useState } from 'react';
import { formatList, languageName } from '../../../lib/i18n/format.ts';
import { t } from '../../../lib/i18n/index.ts';
import { useT } from '../../../lib/i18n/react.tsx';
import { callModule } from '../../../lib/modules/types.ts';
import { TierNote } from '../../../lib/onboarding/tier-note.tsx';
import type { PackInfo } from '../../../lib/packs/types.ts';

function megabytes(bytes: number | undefined): string {
  return bytes ? t('settings.about.megabytes', { n: Math.round(bytes / 1e6) }) : '';
}

function PackRow({ pack, onChange, onRemoved }: { pack: PackInfo; onChange: () => void; onRemoved: (row: HTMLElement | null, message: string) => void }) {
  useT();
  const rowRef = useRef<HTMLLIElement>(null);
  const name = languageName(pack.lang);
  const busy = pack.install.state === 'downloading' || pack.install.state === 'verifying';
  const canUpdate = pack.source === 'installed' && pack.latest && pack.latest !== pack.version;
  const status = pack.source === 'bundled' ? t('settings.about.bundled') : pack.source === 'installed' ? t('settings.about.installed') : t('settings.about.notInstalled');
  const sep = t('common.separator');

  const install = () => void callModule({ type: 'packs:install', lang: pack.lang }).catch(() => {}).finally(onChange);
  // The Remove button goes away with the pack: the section says so and moves the focus on (UX-03).
  const remove = () =>
    void callModule<PackInfo>({ type: 'packs:remove', lang: pack.lang })
      .then(
        (after) => onRemoved(rowRef.current, t(after?.source === 'bundled' ? 'removals.packBundled' : 'removals.pack', { name })),
        (e: unknown) => onRemoved(rowRef.current, t('removals.failed', { error: e instanceof Error ? e.message : String(e) })),
      )
      .finally(onChange);

  return (
    <li className="pack-row" ref={rowRef}>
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
          {pack.source !== 'bundled' && (busy || pack.source === 'none' || canUpdate || pack.install.state === 'failed') && (
            // Stays (disabled) while the download runs, so keyboard focus is not lost.
            <Button onClick={install} disabled={busy} focusableWhenDisabled>
              {pack.install.state === 'failed' ? t('common.tryAgain') : canUpdate ? t('settings.about.update') : t('common.download')}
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

export function LanguagePacks() {
  useT();
  const [packs, setPacks] = useState<PackInfo[]>();
  const [error, setError] = useState('');
  /** What was just removed, said in a status line that takes the focus when nothing nearer can. */
  const [removed, setRemoved] = useState('');
  const removedNote = useRef<HTMLParagraphElement>(null);
  const focusAfter = useRef<HTMLElement | null | undefined>(undefined);

  const refresh = useCallback(() => {
    callModule<PackInfo[]>({ type: 'packs:list' }).then(setPacks, (e: Error) => setError(e.message));
  }, []);
  useEffect(refresh, [refresh]);

  // Once the list is drawn again after a removal: the row's own button (Download, in a build without
  // bundled packs), else the status line.
  useEffect(() => {
    if (focusAfter.current === undefined) return;
    const row = focusAfter.current;
    focusAfter.current = undefined;
    const button = row?.isConnected ? row.querySelector<HTMLElement>('[data-slot="button"]') : null;
    (button ?? removedNote.current)?.focus();
  }, [packs]);
  const onRemoved = useCallback((row: HTMLElement | null, message: string) => {
    focusAfter.current = row;
    setRemoved(message);
  }, []);

  // Follow a download while one runs.
  const downloading = packs?.some((p) => p.install.state === 'downloading' || p.install.state === 'verifying');
  useEffect(() => {
    if (!downloading) return;
    const timer = setInterval(() => {
      callModule<PackInfo[]>({ type: 'packs:list' }).then(setPacks, () => {});
    }, 700);
    return () => clearInterval(timer);
  }, [downloading]);

  return (
    <section className="language-packs" aria-labelledby="packs-title">
      <h3 id="packs-title">{t('settings.about.packsTitle')}</h3>
      <p className="section-note">{t('settings.about.packsNote')}</p>
      {error && (
        <p className="section-note" role="alert">
          {t('settings.about.loadFailed', { error })}
        </p>
      )}
      <p className="section-note removed-note" role="status" tabIndex={-1} ref={removedNote}>
        {removed}
      </p>
      <ul className="pack-list" style={{ listStyle: 'none', margin: 0, padding: 0, display: 'flex', flexDirection: 'column', gap: 10 }}>
        {packs?.map((p) => <PackRow key={p.lang} pack={p} onChange={refresh} onRemoved={onRemoved} />)}
      </ul>
    </section>
  );
}
