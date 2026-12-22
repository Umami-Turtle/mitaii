/**
 * What the popup points out by itself, one thing at a time and only while it is true: the dictionary
 * is missing or on its way, the vocabulary check was never taken (ONB-01), the weekly check of words
 * that look known is due (KNOW-11). "Not now" keeps the last two away for a while.
 */
import { Button } from '@ui-sdk/react/button';
import { Progress, ProgressIndicator, ProgressLabel, ProgressTrack, ProgressValue } from '@ui-sdk/react/progress';
import { useEffect, useState } from 'react';
import { browser } from 'wxt/browser';
import { t } from '../../lib/i18n/index.ts';
import { useT } from '../../lib/i18n/react.tsx';
import { sweepCount } from '../../lib/knowledge/messages.ts';
import { callModule } from '../../lib/modules/types.ts';
import { openOnboarding } from '../../lib/onboarding/open.ts';
import { loadOnboarding } from '../../lib/onboarding/settings.ts';
import { send, type PackStatus } from '../../lib/protocol.ts';
import type { SyncView } from '../../lib/sync/messages.ts';
import { CloseIcon } from './icons.tsx';
import { extensionUrl, openPlace, openTab } from './open.ts';

const megabytes = (bytes: number) => t('settings.about.megabytes', { n: Math.max(1, Math.round(bytes / 1e6)) });

/** PLAT-17: the language's dictionary when it is not here yet: offered, on its way, or failed. Nothing once it is ready. */
export function PackNotice({ lang, pack, onChange }: { lang: string; pack: PackStatus | undefined; onChange: (p: PackStatus) => void }) {
  useT();
  const install = pack?.pack?.install;
  const busy = install?.state === 'downloading' || install?.state === 'verifying';
  useEffect(() => {
    if (!busy) return;
    const timer = setInterval(() => void send({ type: 'packStatus', lang }).then(onChange, () => {}), 500);
    return () => clearInterval(timer);
  }, [busy, lang, onChange]);
  if (!pack || pack.state === 'ready') return null;
  if (busy) {
    const percent = install.total ? Math.round((100 * install.received) / install.total) : null;
    return (
      <Progress className="notice pack-status" value={percent}>
        <div className="progress-head">
          <ProgressLabel className="status">{t('popup.pack.downloading')}</ProgressLabel>
          <ProgressValue className="muted" />
        </div>
        <ProgressTrack>
          <ProgressIndicator />
        </ProgressTrack>
      </Progress>
    );
  }
  const latest = pack.pack?.latest;
  const size = pack.pack?.downloadSize;
  const text = install?.state === 'failed' ? (install.error ?? t('popup.pack.failed')) : latest ? t('popup.pack.notDownloaded') : t('popup.pack.none');
  return (
    <section className="notice pack-status" aria-live="polite">
      <p className="status">{text}</p>
      {latest && (
        <div className="actions">
          <Button
            data-variant="solid"
            onClick={() =>
              void (async () => {
                await callModule({ type: 'packs:install', lang }).catch(() => {});
                onChange(await send({ type: 'packStatus', lang }));
              })()
            }
          >
            {size ? t('popup.pack.downloadSize', { size: megabytes(size) }) : t('popup.pack.download')}
          </Button>
        </div>
      )}
    </section>
  );
}

/** Failures that stay until the learner does something; the others are tried again by themselves. */
const NEEDS_YOU: ReadonlySet<string> = new Set(['auth', 'permission', 'passphrase', 'full', 'newer', 'other']);
/** Whether the sync (W74) has stopped and waits for the learner. */
export const syncNeedsYou = (view: SyncView | undefined): boolean => Boolean(view?.place && (view.status.hold || NEEDS_YOU.has(view.status.error?.kind ?? '')));

/** Someone who does not open the settings would not learn that their devices drift apart. */
export function SyncNotice() {
  const t = useT();
  return (
    <section className="notice suggestion" data-kind="sync">
      <p>{t('popup.sync.stopped')}</p>
      <Button data-variant="outline" onClick={() => void openTab(extensionUrl('/options.html#data'))}>
        {t('popup.sync.look')}
      </Button>
    </section>
  );
}

const LATER_KEY = 'popup:later';
const LATER_MS = 14 * 86_400_000;

/** Notices put off, by id, and until when. */
async function putOff(): Promise<Record<string, number>> {
  try {
    return ((await browser.storage.local.get(LATER_KEY))[LATER_KEY] as Record<string, number> | undefined) ?? {};
  } catch {
    return {};
  }
}

type Tip = { kind: 'check' } | { kind: 'sweep'; count: number };

/** One suggestion at most. */
export function Suggestion({ lang }: { lang: string }) {
  useT();
  const [tip, setTip] = useState<Tip>();
  useEffect(() => {
    let live = true;
    setTip(undefined);
    void (async () => {
      const [later, onboarding, sweep] = await Promise.all([putOff(), loadOnboarding(), sweepCount(lang).catch(() => undefined)]);
      if (!live) return;
      const now = Date.now();
      if (!onboarding.results[lang] && !((later[`check:${lang}`] ?? 0) > now)) setTip({ kind: 'check' });
      else if (sweep?.due && !((later[`sweep:${lang}`] ?? 0) > now)) setTip({ kind: 'sweep', count: sweep.total });
    })().catch(() => {});
    return () => {
      live = false;
    };
  }, [lang]);
  if (!tip) return null;
  const notNow = async () => {
    setTip(undefined);
    await browser.storage.local.set({ [LATER_KEY]: { ...(await putOff()), [`${tip.kind}:${lang}`]: Date.now() + LATER_MS } }).catch(() => {});
  };
  return (
    <section className="notice suggestion" data-kind={tip.kind} aria-label={tip.kind === 'check' ? t('popup.vocabCheck') : undefined}>
      <p>{tip.kind === 'check' ? t('popup.vocabCheckHint') : t('progress.popup.sweep', { count: tip.count })}</p>
      <Button data-variant="outline" onClick={() => void (tip.kind === 'check' ? openOnboarding('check').then(() => window.close(), () => {}) : openPlace('progress', lang))}>
        {tip.kind === 'check' ? t('popup.checkStart') : t('popup.sweepOpen')}
      </Button>
      <Button className="icon-button" data-variant="ghost" aria-label={t('langSwitch.notNow')} title={t('langSwitch.notNow')} onClick={() => void notNow()}>
        <CloseIcon />
      </Button>
    </section>
  );
}
