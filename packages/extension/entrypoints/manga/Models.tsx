/**
 * W59 (MANGA-18): the page readers' downloads, on the library page: the page reader itself (the
 * subtitle reader's PaddleOCR set) and manga-ocr, the optional download that reads Japanese text
 * far better. Each shows its size and licence before the download, the progress with Cancel, and
 * manga-ocr can be removed again. A download stopped half-way goes on where it stopped.
 */
import { Button } from '@ui-sdk/react/button';
import { Collapsible, CollapsiblePanel, CollapsibleTrigger } from '@ui-sdk/react/collapsible';
import { Progress, ProgressIndicator, ProgressLabel, ProgressTrack, ProgressValue } from '@ui-sdk/react/progress';
import { useCallback, useEffect, useRef, useState } from 'react';
import { getLocale } from '../../lib/i18n/index.ts';
import { useT } from '../../lib/i18n/react.tsx';
import { mangaOcr, type MangaOcrStatus } from '../../lib/ocr/manga/index.ts';
import { requestVoiceAccess } from '../../lib/tts/download.ts';
import { formatBytes } from './shared.tsx';

type Which = 'reader' | 'better';

/** Downloads a page reader's models after asking for the download site (from a click). */
export async function downloadModels(which: Which, lang: string, onProgress: (done: number, total: number) => void, signal?: AbortSignal): Promise<void> {
  const granted = await requestVoiceAccess().catch(() => false);
  if (!granted) throw new Error('noAccess');
  if (which === 'reader') await mangaOcr().prepare(lang, onProgress, signal);
  else await mangaOcr().prepareBetter(lang, onProgress, signal);
}

/** The status of the page reader for Japanese (which also says manga-ocr's). */
export function useReaderStatus(lang = 'ja'): [MangaOcrStatus | undefined, () => Promise<void>] {
  const [status, setStatus] = useState<MangaOcrStatus>();
  const refresh = useCallback(async () => {
    try {
      setStatus(await mangaOcr().status(lang));
    } catch {
      setStatus(undefined);
    }
  }, [lang]);
  useEffect(() => {
    void refresh();
  }, [refresh]);
  return [status, refresh];
}

function ModelRow({ which, status, onChanged, onMessage }: { which: Which; status: MangaOcrStatus; onChanged: () => void; onMessage: (text: string, detail?: string) => void }) {
  const t = useT();
  const locale = getLocale();
  const [download, setDownload] = useState<{ done: number; total: number }>();
  const abort = useRef<AbortController | undefined>(undefined);
  const info = which === 'reader' ? { ready: status.ready, size: status.downloadBytes, licence: status.licence } : status.better && { ready: status.better.ready, size: status.better.downloadBytes, licence: status.better.licence, whole: status.better.size };
  useEffect(() => () => abort.current?.abort(), []);
  if (!info) return null;
  const name = which === 'reader' ? t('mangaMore.models.reader') : t('mangaMore.models.better');
  const start = async () => {
    const controller = new AbortController();
    abort.current = controller;
    setDownload({ done: 0, total: info.size });
    try {
      await downloadModels(which, 'ja', (done, total) => setDownload({ done, total }), controller.signal);
      onMessage(t('mangaMore.models.done', { name }));
    } catch (error) {
      if (controller.signal.aborted) onMessage(t('mangaMore.models.cancelled'));
      else if (error instanceof Error && error.message === 'noAccess') onMessage(t('manga.ocr.noAccess'));
      else onMessage(t('manga.ocr.downloadFailed'), error instanceof Error ? error.message : String(error));
    } finally {
      abort.current = undefined;
      setDownload(undefined);
      onChanged();
    }
  };
  const remove = async () => {
    try {
      await mangaOcr().removeBetter('ja');
      onMessage(t('mangaMore.models.removed', { name }));
    } catch (error) {
      onMessage(t('mangaMore.models.removeFailed'), error instanceof Error ? error.message : String(error));
    }
    onChanged();
  };
  return (
    <div className="model-row" role="group" aria-label={name}>
      <div className="model-text">
        <strong>{name}</strong>
        <span className="muted">{which === 'reader' ? t('mangaMore.models.readerWhat') : t('mangaMore.models.betterWhat')}</span>
        <span className="muted">
          {info.ready
            ? t('mangaMore.models.ready', { licence: info.licence })
            : t('mangaMore.models.notReady', { size: formatBytes(info.size, locale), licence: info.licence })}
        </span>
      </div>
      {download ? (
        <>
          <Progress value={download.total ? Math.round((download.done / download.total) * 100) : null} max={100} format={() => t('manga.ocr.downloading', { done: formatBytes(download.done, locale), total: formatBytes(download.total, locale) })}>
            <ProgressLabel className="visually-hidden">{t('mangaMore.models.progress', { name })}</ProgressLabel>
            <ProgressTrack>
              <ProgressIndicator />
            </ProgressTrack>
            <ProgressValue className="muted" />
          </Progress>
          <Button onClick={() => abort.current?.abort()}>{t('mangaMore.models.cancel')}</Button>
        </>
      ) : info.ready ? (
        which === 'better' && (
          <Button data-variant="ghost" aria-label={t('mangaMore.models.removeName', { name })} onClick={() => void remove()}>
            {t('mangaMore.models.remove')}
          </Button>
        )
      ) : (
        <Button aria-label={t('mangaMore.models.downloadName', { name })} onClick={() => void start()}>
          {t('mangaMore.models.download', { size: formatBytes(info.size, locale) })}
        </Button>
      )}
    </div>
  );
}

/** The library's section: both downloads, for Japanese (manga-ocr reads Japanese only). */
export function ReaderModels({ onMessage }: { onMessage: (text: string, detail?: string) => void }) {
  const t = useT();
  const [status, refresh] = useReaderStatus('ja');
  return (
    <section className="models" aria-labelledby={status && 'models-heading'}>
      {/* W65: open while there is something to get, one level down once the page reader is there. */}
      {status && (
        <Collapsible defaultOpen={!status.ready}>
          <h2 id="models-heading">
            <CollapsibleTrigger>{t('mangaMore.models.heading')}</CollapsibleTrigger>
          </h2>
          <CollapsiblePanel>
            <p className="muted">{t('mangaMore.models.intro')}</p>
            <ModelRow which="reader" status={status} onChanged={() => void refresh()} onMessage={onMessage} />
            <ModelRow which="better" status={status} onChanged={() => void refresh()} onMessage={onMessage} />
          </CollapsiblePanel>
        </Collapsible>
      )}
    </section>
  );
}
