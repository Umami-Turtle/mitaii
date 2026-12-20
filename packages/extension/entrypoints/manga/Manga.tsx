/**
 * The manga page (wave 10, W48): the learner's own manga and comics, read with mitaii's word popup,
 * cards and word lists (MANGA-01, -03 to -07, -09, -10, -13, -14, MINE-17).
 *
 * - The library (this file): import files, folders, CBZ, EPUB and PDF volumes and Mokuro output; the
 *   series and volumes kept, with the space they use; edit names; remove volumes.
 * - The reading screen (Reading.tsx): pages, the text layer, reading pictures, corrections.
 * - The word lists (Words.tsx): per volume and per series.
 *
 * `?v=<volume>&p=<page>&b=<bubble>` opens a volume at a bubble (a card's "where it was read");
 * `?words=<volume>` its word lists.
 */
import { Button } from '@ui-sdk/react/button';
import { Field, FieldLabel } from '@ui-sdk/react/field';
import { FileInput, FileInputDropzone, FileInputTrigger, relativePath } from '@ui-sdk/react/file-input';
import { Input } from '@ui-sdk/react/input';
import { Progress, ProgressIndicator, ProgressLabel, ProgressTrack, ProgressValue } from '@ui-sdk/react/progress';
import { useCallback, useEffect, useRef, useState } from 'react';
import { formatPercent, languageName } from '../../lib/i18n/format.ts';
import { getLocale } from '../../lib/i18n/index.ts';
import { useT } from '../../lib/i18n/react.tsx';
import { importManga, MANGA_ACCEPT, type ImportFile, type ImportProblem, type ImportProgress, type ImportResult } from '../../lib/manga/import.ts';
import type { MangaReading, MangaSeries, MangaVolume } from '../../lib/manga/library.ts';
import { volumeProgress } from '../../lib/manga/progress.ts';
import { allReading, dropOrphans, listJobs, listSeries, listVolumes, removeVolume, renameSeriesOf, updateVolume } from '../../lib/manga/store.ts';
import { DEFAULT_SETTINGS, loadSettings, type Settings } from '../../lib/protocol.ts';
import { Reading } from './Reading.tsx';
import { formatBytes, parsePlace, useStored, type Place } from './shared.tsx';
import { Words } from './Words.tsx';

export function Manga({ search = location.search }: { search?: string }) {
  const [place, setPlace] = useState<Place>(() => parsePlace(search));

  useEffect(() => {
    const onPop = () => setPlace(parsePlace(location.search));
    window.addEventListener('popstate', onPop);
    return () => window.removeEventListener('popstate', onPop);
  }, []);

  const go = useCallback((query: string) => {
    history.pushState(null, '', query ? `?${query}` : location.pathname);
    setPlace(parsePlace(query ? `?${query}` : ''));
    window.scrollTo(0, 0);
  }, []);

  if (place.words) return <Words key={place.words} volumeId={place.words} onBack={() => go('')} onRead={(v, p, b) => go(`v=${encodeURIComponent(v)}&p=${p}${b !== undefined ? `&b=${b}` : ''}`)} />;
  if (place.volume) return <Reading key={place.volume} volumeId={place.volume} start={place.page} highlight={place.block} onBack={() => go('')} onWords={(v) => go(`words=${encodeURIComponent(v)}`)} />;
  return <Library onRead={(v) => go(`v=${encodeURIComponent(v)}`)} onWords={(v) => go(`words=${encodeURIComponent(v)}`)} />;
}

// ------------------------------------------------------------------ the library

interface Shelf {
  series: MangaSeries[];
  volumes: MangaVolume[];
  reading: Map<string, MangaReading>;
  reads: Set<string>;
}

function problemText(p: ImportProblem, t: ReturnType<typeof useT>): string {
  return t(`manga.problem.${p.reason}`, { name: p.name, detail: p.detail ?? '' });
}

function Library({ onRead, onWords }: { onRead: (id: string) => void; onWords: (id: string) => void }) {
  const t = useT();
  const settings = useStored<Settings>('settings', loadSettings, DEFAULT_SETTINGS);
  const [shelf, setShelf] = useState<Shelf>();
  const [progress, setProgress] = useState<ImportProgress>();
  const [busy, setBusy] = useState(false);
  const [outcome, setOutcome] = useState<ImportResult>();
  const [failure, setFailure] = useState('');
  const [storage, setStorage] = useState<{ usage?: number; quota?: number; persisted?: boolean }>({});
  const [confirming, setConfirming] = useState<string>();
  const [editing, setEditing] = useState<string>();
  const controller = useRef<AbortController | undefined>(undefined);

  const refresh = useCallback(async () => {
    const [series, volumes, reading, jobs] = await Promise.all([listSeries(), listVolumes(), allReading(), listJobs()]);
    setShelf({ series, volumes, reading: new Map(reading.map((r) => [r.id, r])), reads: new Set(jobs.filter((j) => j.state === 'running' || j.state === 'paused').map((j) => j.volume)) });
    try {
      const estimate = await navigator.storage?.estimate?.();
      const persisted = await navigator.storage?.persisted?.();
      setStorage({ usage: estimate?.usage, quota: estimate?.quota, persisted });
    } catch {
      // The browser does not say.
    }
  }, []);

  useEffect(() => {
    document.title = t('manga.documentTitle');
    void dropOrphans()
      .catch(() => 0)
      .then(refresh)
      .catch(() => setShelf({ series: [], volumes: [], reading: new Map(), reads: new Set() }));
  }, [refresh, t]);

  const importFiles = async (files: ImportFile[]) => {
    if (!files.length || busy) return;
    setBusy(true);
    setOutcome(undefined);
    setFailure('');
    controller.current = new AbortController();
    // Ask the browser to keep the library when space runs low (it may ask the learner, or decide itself).
    void navigator.storage?.persist?.().catch(() => false);
    try {
      const result = await importManga(files, { lang: settings.targetLang, signal: controller.current.signal, onProgress: setProgress });
      setOutcome(result);
    } catch (error) {
      setFailure(t('manga.import.failed', { error: error instanceof Error ? error.message : String(error) }));
    } finally {
      setBusy(false);
      setProgress(undefined);
      controller.current = undefined;
      await refresh();
    }
  };

  const onFiles = (files: File[]) => void importFiles(files.map((file) => ({ file, path: relativePath(file) || file.name })));

  const locale = getLocale();
  const bySeries = new Map<string, MangaVolume[]>();
  for (const v of shelf?.volumes ?? []) bySeries.set(v.series, [...(bySeries.get(v.series) ?? []), v]);
  const seriesList = [...(shelf?.series ?? [])].filter((s) => bySeries.has(s.id)).sort((a, b) => Math.max(...bySeries.get(b.id)!.map((v) => v.opened)) - Math.max(...bySeries.get(a.id)!.map((v) => v.opened)));
  const used = (shelf?.volumes ?? []).reduce((n, v) => n + v.bytes, 0);

  return (
    <main className="manga-start">
      <header>
        <h1>{t('manga.heading')}</h1>
        <p className="muted">{t('manga.intro')}</p>
      </header>

      <section className="import" aria-labelledby="import-heading">
        <h2 id="import-heading">{t('manga.import.heading')}</h2>
        <div className="row-buttons">
          <FileInput multiple accept={MANGA_ACCEPT} value={[]} disabled={busy} onValueChange={(_, details) => onFiles(details.added as File[])}>
            <FileInputTrigger data-variant="solid">{t('manga.import.files')}</FileInputTrigger>
            <FileInputDropzone target="document" data-variant="overlay">
              <p>{t('manga.import.drop')}</p>
            </FileInputDropzone>
          </FileInput>
          <FileInput directory value={[]} disabled={busy} onValueChange={(_, details) => onFiles(details.added as File[])}>
            <FileInputTrigger>{t('manga.import.folder')}</FileInputTrigger>
          </FileInput>
        </div>
        <p className="muted">{t('manga.import.hint')}</p>
        <p className="muted">{t('manga.import.mokuro')}</p>
        {busy && (
          <div className="import-progress" role="group" aria-label={t('manga.import.progressLabel')}>
            <Progress value={progress?.pages ? Math.round((progress.page / progress.pages) * 100) : null} max={100} format={() => (progress ? t('manga.import.progress', { page: progress.page, pages: progress.pages, volume: progress.volume, volumes: progress.volumes }) : t('manga.import.starting'))}>
              <ProgressLabel>{progress ? t('manga.import.title', { title: progress.title }) : t('manga.import.starting')}</ProgressLabel>
              <ProgressTrack>
                <ProgressIndicator />
              </ProgressTrack>
              <ProgressValue className="muted" />
            </Progress>
            <Button onClick={() => controller.current?.abort()}>{t('manga.import.cancel')}</Button>
          </div>
        )}
        {outcome && (
          <div className="import-outcome" role="status">
            {outcome.volumes.length > 0 && <p>{t('manga.import.done', { count: outcome.volumes.length })}</p>}
            {outcome.textAdded.map((v) => (
              <p key={v.id}>{t('manga.import.textAdded', { title: v.title })}</p>
            ))}
            {outcome.cancelled && <p>{t('manga.import.cancelled')}</p>}
            {outcome.problems.map((p, i) => (
              <p key={i} className="error">
                {problemText(p, t)}
              </p>
            ))}
            {!outcome.volumes.length && !outcome.textAdded.length && !outcome.problems.length && !outcome.cancelled && <p>{t('manga.import.nothing')}</p>}
          </div>
        )}
        {failure && (
          <p role="alert" className="error">
            {failure}
          </p>
        )}
      </section>

      <section className="library" aria-labelledby="library-heading">
        <h2 id="library-heading">{t('manga.library.heading')}</h2>
        <p className="muted storage">
          {t('manga.storage.used', { size: formatBytes(used, locale) })}
          {storage.quota ? `${t('common.separator')}${t('manga.storage.free', { size: formatBytes(Math.max(0, storage.quota - (storage.usage ?? 0)), locale) })}` : ''}
          {storage.persisted !== undefined && `${t('common.separator')}${storage.persisted ? t('manga.storage.kept') : t('manga.storage.notKept')}`}
        </p>
        {shelf && !seriesList.length && <p className="muted">{t('manga.library.empty')}</p>}
        {seriesList.map((series) => {
          const volumes = bySeries.get(series.id)!.sort((a, b) => (a.number ?? 1e9) - (b.number ?? 1e9) || a.title.localeCompare(b.title, undefined, { numeric: true }));
          return (
            <section key={series.id} className="series" aria-label={series.title}>
              <h3 lang={volumes[0]?.lang}>{series.title}</h3>
              <ul>
                {volumes.map((v) => {
                  const reading = shelf!.reading.get(v.id);
                  const done = reading ? volumeProgress(reading, v.pages) : 0;
                  const name = v.number !== undefined ? t('manga.library.volumeName', { series: series.title, n: v.number }) : v.title;
                  const facts = [
                    v.number !== undefined && v.title !== name ? v.title : undefined,
                    t('manga.library.pages', { count: v.pages }),
                    formatBytes(v.bytes, locale),
                    v.textPages >= v.pages ? t('manga.library.textAll') : v.textPages > 0 ? t('manga.library.textSome', { count: v.textPages }) : t('manga.library.textNone'),
                    languageName(v.lang),
                    done > 0 && t('manga.library.progress', { percent: formatPercent(done) }),
                    reading && reading.readChars > 0 && t('manga.progress.chars', { count: reading.readChars }),
                    shelf!.reads.has(v.id) && t('manga.library.reading'),
                  ].filter(Boolean);
                  const missing = v.missing === true;
                  return (
                    <li key={v.id} className="volume">
                      <div className="volume-text">
                        <span className="volume-title" lang={v.lang}>
                          {name}
                        </span>
                        <span className="muted">{facts.join(t('common.separator'))}</span>
                        {missing && <span className="error">{t('manga.library.missing')}</span>}
                      </div>
                      {confirming === v.id ? (
                        <div className="confirm" role="group" aria-label={t('manga.library.removeName', { title: name })}>
                          <span>{t('manga.library.confirm', { title: name })}</span>
                          <Button data-variant="solid" onClick={() => void removeVolume(v.id).then(() => setConfirming(undefined)).then(refresh)}>
                            {t('manga.library.confirmRemove')}
                          </Button>
                          <Button onClick={() => setConfirming(undefined)}>{t('manga.library.keep')}</Button>
                        </div>
                      ) : (
                        <div className="row-buttons">
                          <Button data-variant="solid" aria-label={t('manga.library.readName', { title: name })} disabled={missing} focusableWhenDisabled onClick={() => onRead(v.id)}>
                            {t('manga.library.read')}
                          </Button>
                          <Button aria-label={t('manga.library.wordsName', { title: name })} onClick={() => onWords(v.id)}>
                            {t('manga.library.words')}
                          </Button>
                          <Button data-variant="ghost" aria-label={t('manga.library.editName', { title: name })} aria-expanded={editing === v.id} onClick={() => setEditing(editing === v.id ? undefined : v.id)}>
                            {t('manga.library.edit')}
                          </Button>
                          <Button data-variant="ghost" aria-label={t('manga.library.removeName', { title: name })} onClick={() => setConfirming(v.id)}>
                            {t('manga.library.remove')}
                          </Button>
                        </div>
                      )}
                      {editing === v.id && <EditVolume volume={v} series={series} onDone={() => void refresh().then(() => setEditing(undefined))} />}
                    </li>
                  );
                })}
              </ul>
            </section>
          );
        })}
      </section>
    </main>
  );
}

/** Changing a volume's series title, its own title and its number. */
function EditVolume({ volume, series, onDone }: { volume: MangaVolume; series: MangaSeries; onDone: () => void }) {
  const t = useT();
  const [seriesTitle, setSeriesTitle] = useState(series.title);
  const [title, setTitle] = useState(volume.title);
  const [number, setNumber] = useState(volume.number !== undefined ? String(volume.number) : '');
  const save = async () => {
    const n = number.trim() === '' ? undefined : Number(number.replace(',', '.'));
    await updateVolume(volume.id, (v) => {
      const next: MangaVolume = { ...v, title: title.trim() || v.title };
      if (n !== undefined && Number.isFinite(n)) next.number = n;
      else delete next.number;
      return next;
    });
    if (seriesTitle.trim() && seriesTitle.trim() !== series.title) await renameSeriesOf(volume.id, seriesTitle);
    onDone();
  };
  return (
    <form
      className="edit-volume"
      onSubmit={(event) => {
        event.preventDefault();
        void save();
      }}
    >
      <Field>
        <FieldLabel>{t('manga.edit.series')}</FieldLabel>
        <Input value={seriesTitle} onValueChange={(v: string) => setSeriesTitle(v)} lang={volume.lang} autoComplete="off" />
      </Field>
      <Field>
        <FieldLabel>{t('manga.edit.title')}</FieldLabel>
        <Input value={title} onValueChange={(v: string) => setTitle(v)} lang={volume.lang} autoComplete="off" />
      </Field>
      <Field>
        <FieldLabel>{t('manga.edit.number')}</FieldLabel>
        <Input value={number} onValueChange={(v: string) => setNumber(v)} inputMode="decimal" autoComplete="off" />
      </Field>
      <div className="row-buttons">
        <Button type="submit" data-variant="solid">
          {t('manga.edit.save')}
        </Button>
        <Button onClick={onDone}>{t('manga.edit.cancel')}</Button>
      </div>
    </form>
  );
}

