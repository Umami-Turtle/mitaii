/**
 * The language's dictionary on the welcome page: says it is ready, or offers it with its size and
 * follows the download. Used by the Downloads step, the vocabulary check (which needs it) and the
 * starter deck (whose cards come from it). A missing dictionary starts downloading by itself (no
 * permission is needed: lib/packs/config.ts); the button is there to try again after a failure.
 */
import { Button } from '@ui-sdk/react/button';
import { formatFileSize } from '@ui-sdk/react/file-input';
import { useEffect, useRef, useState } from 'react';
import { getLocale } from '../../lib/i18n/core.ts';
import { formatPercent } from '../../lib/i18n/format.ts';
import { t } from '../../lib/i18n/index.ts';
import { useT } from '../../lib/i18n/react.tsx';
import { callModule } from '../../lib/modules/types.ts';
import type { PackInfo } from '../../lib/packs/types.ts';

export function PackDownload({ lang, missing, onReady }: { lang: string; missing: string; onReady?: () => void }) {
  useT();
  const [info, setInfo] = useState<PackInfo>();
  const [failed, setFailed] = useState(false);
  const ready = info ? info.source !== 'none' : false;
  const state = info?.install.state;
  const busy = state === 'downloading' || state === 'verifying';
  const readyRef = useRef(onReady);
  readyRef.current = onReady;
  const install = () => {
    setFailed(false);
    void callModule<PackInfo>({ type: 'packs:install', lang }).then((next) => next && setInfo(next), () => setFailed(true));
  };

  useEffect(() => {
    let live = true;
    setInfo(undefined);
    setFailed(false);
    void callModule<PackInfo>({ type: 'packs:info', lang }).then(
      (next) => {
        if (!live || !next) return;
        setInfo(next);
        if (next.install.state === 'failed') setFailed(true);
        // Not on this device and published: download it now.
        else if (next.source === 'none' && next.latest && next.install.state === 'idle') install();
      },
      () => {},
    );
    return () => {
      live = false;
    };
  }, [lang]);

  useEffect(() => {
    if (ready) readyRef.current?.();
  }, [ready]);

  useEffect(() => {
    if (!busy) return;
    const timer = setInterval(() => {
      void callModule<PackInfo>({ type: 'packs:info', lang }).then((next) => {
        if (!next) return;
        setInfo(next);
        if (next.install.state === 'failed') setFailed(true);
      }, () => {});
    }, 700);
    return () => clearInterval(timer);
  }, [busy, lang]);

  if (ready)
    return (
      <p className="pack-ready" role="status">
        {t('onboarding.packReady')}
      </p>
    );
  const percent = info?.install.total ? Math.round((100 * info.install.received) / info.install.total) : undefined;
  const size = info?.downloadSize;
  return (
    <div className="pack-needed">
      <p role="status">
        {busy
          ? percent === undefined
            ? t('onboarding.downloading')
            : t('onboarding.downloadingPercent', { percent: formatPercent(percent / 100) })
          : failed
            ? t('onboarding.downloadFailed')
            : missing}
      </p>
      {/* Stays (disabled) while the download runs, so keyboard focus is not lost. */}
      <Button
        data-variant="solid"
        disabled={busy || !info}
        focusableWhenDisabled
        onClick={install}
      >
        {size ? t('onboarding.downloadPackSize', { size: formatFileSize(size, getLocale()) }) : t('onboarding.downloadPack')}
      </Button>
    </div>
  );
}
