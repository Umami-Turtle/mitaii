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
import { Collapsible, CollapsiblePanel, CollapsibleTrigger } from '@ui-sdk/react/collapsible';
import { Field, FieldLabel } from '@ui-sdk/react/field';
import { FileInput, FileInputDropzone, FileInputTrigger, relativePath } from '@ui-sdk/react/file-input';
import { Input } from '@ui-sdk/react/input';
import { Progress, ProgressIndicator, ProgressLabel, ProgressTrack, ProgressValue } from '@ui-sdk/react/progress';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@ui-sdk/react/select';
import { useCallback, useEffect, useRef, useState } from 'react';
import { formatPercent, languageName } from '../../lib/i18n/format.ts';
import { getLocale } from '../../lib/i18n/index.ts';
import { KBD, Rich, useT } from '../../lib/i18n/react.tsx';
import { importManga, MANGA_ACCEPT, type ImportFile, type ImportProblem, type ImportProgress, type ImportResult } from '../../lib/manga/import.ts';
import { volumeJobs } from '../../lib/manga/jobs.ts';
import type { MangaReading, MangaSeries, MangaVolume, ReadJob } from '../../lib/manga/library.ts';
import { ocrAvailability, pagesFor } from '../../lib/manga/reading.ts';
import { volumeLanguages } from '../../lib/manga/languages.ts';
import { volumeProgress } from '../../lib/manga/progress.ts';
import { addScreenshots, picturesIn } from '../../lib/manga/screenshot.ts';
import { allReading, dropOrphans, listJobs, listSeries, listVolumes, removeVolume, renameSeriesOf, updateVolume } from '../../lib/manga/store.ts';
import { DEFAULT_SETTINGS, loadSettings, type Settings } from '../../lib/protocol.ts';
import { ReaderModels } from './Models.tsx';
import { Reading } from './Reading.tsx';
import { SaveLibrary, SaveVolume } from './SaveLibrary.tsx';
import { formatBytes, parsePlace, Toast, Toggle, useStored, useToast, type Place } from './shared.tsx';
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
  if (place.volume) return <Reading key={place.volume} volumeId={place.volume} start={place.page} highlight={place.block} onBack={() => go('')} onWords={(v) => go(`words=${encodeURIComponent(v)}`)} onMoved={(v, p) => go(`v=${encodeURIComponent(v)}&p=${p}`)} />;
  return <Library onRead={(v, p) => go(`v=${encodeURIComponent(v)}${p !== undefined ? `&p=${p}` : ''}`)} onWords={(v) => go(`words=${encodeURIComponent(v)}`)} />;
}

// ------------------------------------------------------------------ the library

interface Shelf {
  series: MangaSeries[];
  volumes: MangaVolume[];
  reading: Map<string, MangaReading>;
  /** W59: each volume's job of reading its pictures, when it has one not done. */
  jobs: Map<string, ReadJob>;
}

function problemText(p: ImportProblem, t: ReturnType<typeof useT>): string {
  return t(`manga.problem.${p.reason}`, { name: p.name, detail: p.detail ?? '' });
}

function Library({ onRead, onWords }: { onRead: (id: string, page?: number) => void; onWords: (id: string) => void }) {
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
  /** W59 (MANGA-16): the language chosen for what is imported ('' = as the files say). */
  const [importLang, setImportLang] = useState('');
  /** W59: read the pages as they are imported (when the page reader is downloaded for the language). */
  const [readOnImport, setReadOnImport] = useState(false);
  const [canRead, setCanRead] = useState(false);
  /** W65 (OCR-08): what is imported are pages of text, not a comic. */
  const [asText, setAsText] = useState(false);
  const [toast, showToast, hideToast] = useToast();
  const [, setTick] = useState(0);

  const refresh = useCallback(async () => {
    const [series, volumes, reading, jobs] = await Promise.all([listSeries(), listVolumes(), allReading(), listJobs()]);
    setShelf({ series, volumes, reading: new Map(reading.map((r) => [r.id, r])), jobs: new Map(jobs.filter((j) => j.state !== 'done').map((j) => [j.volume, j])) });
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
      .catch(() => setShelf({ series: [], volumes: [], reading: new Map(), jobs: new Map() }));
  }, [refresh, t]);

  // W59: volumes left reading go on; the list follows the queue.
  useEffect(() => {
    void volumeJobs.resumeStored().catch(() => {});
    return volumeJobs.subscribe((event) => {
      if (event.type !== 'job') return;
      setShelf((s) => {
        if (!s) return s;
        const jobs = new Map(s.jobs);
        if (event.job.state === 'done') jobs.delete(event.job.volume);
        else jobs.set(event.job.volume, event.job);
        return { ...s, jobs };
      });
      if (event.job.state === 'done') void refresh();
      setTick((n) => n + 1);
    });
  }, [refresh]);

  // W59: reading on import is offered when the page reader is downloaded for the language.
  const effectiveLang = importLang || settings.targetLang;
  useEffect(() => {
    let alive = true;
    void ocrAvailability(effectiveLang).then((a) => alive && setCanRead(a.kind === 'ready'));
    return () => {
      alive = false;
    };
  }, [effectiveLang]);

  const importFiles = async (files: ImportFile[]) => {
    if (!files.length || busy) return;
    setBusy(true);
    setOutcome(undefined);
    setFailure('');
    controller.current = new AbortController();
    // Ask the browser to keep the library when space runs low (it may ask the learner, or decide itself).
    void navigator.storage?.persist?.().catch(() => false);
    try {
      const readNow = readOnImport && canRead;
      const result = await importManga(files, {
        lang: settings.targetLang,
        ...(importLang && { chosenLang: importLang }),
        ...(asText && { document: true }),
        signal: controller.current.signal,
        onProgress: setProgress,
        // W59: each volume's pages are read as soon as it is stored, in the background
        onVolume: (volume) => {
          if (readNow) void volumeJobs.start(volume.id);
        },
      });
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

  // W65 (OCR-08): a copied picture is pasted, opened and read at once
  const pasteRef = useRef<(pictures: File[]) => Promise<void>>(async () => {});
  pasteRef.current = async (pictures) => {
    if (busy) return;
    setBusy(true);
    setFailure('');
    try {
      const { volume, page } = await addScreenshots(pictures, { lang: effectiveLang, series: t('readMore.paste.series') });
      void volumeJobs.start(volume.id);
      onRead(volume.id, page);
    } catch (error) {
      setFailure(t('readMore.paste.failed', { error: error instanceof Error ? error.message : String(error) }));
      setBusy(false);
    }
  };
  useEffect(() => {
    const onPaste = (event: ClipboardEvent) => {
      const pictures = picturesIn(event.clipboardData);
      if (!pictures.length) return;
      event.preventDefault();
      void pasteRef.current(pictures);
    };
    document.addEventListener('paste', onPaste);
    return () => document.removeEventListener('paste', onPaste);
  }, []);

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
        <p className="muted">
          <Rich text={t('readMore.paste.hint')} tags={KBD} />
        </p>
        {canRead && <Toggle label={t('mangaMore.import.read')} hint={t('mangaMore.import.readHint')} checked={readOnImport} onChange={setReadOnImport} />}
        {/* W65: what is seldom needed is one level down, so the page starts calm. */}
        <Collapsible className="import-options">
          <CollapsibleTrigger>{t('readMore.import.options')}</CollapsibleTrigger>
          <CollapsiblePanel>
            <Field>
              <FieldLabel>{t('mangaMore.import.language')}</FieldLabel>
              <Select value={importLang || 'auto'} onValueChange={(v) => setImportLang(!v || v === 'auto' ? '' : String(v))} disabled={busy}>
                <SelectTrigger>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="auto">{t('mangaMore.import.languageAuto', { language: languageName(settings.targetLang) })}</SelectItem>
                  {volumeLanguages(settings.targetLang).map((code) => (
                    <SelectItem key={code} value={code}>
                      {languageName(code)}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </Field>
            <Toggle label={t('readMore.text.label')} hint={t('readMore.text.hint')} checked={asText} onChange={setAsText} />
            <p className="muted">{t('manga.import.mokuro')}</p>
          </CollapsiblePanel>
        </Collapsible>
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
        {seriesList.length > 0 && <SaveLibrary volumes={shelf!.volumes.filter((v) => !v.missing).length} />}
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
                  ].filter(Boolean);
                  const job = shelf!.jobs.get(v.id);
                  const missing = v.missing === true;
                  return (
                    <li key={v.id} className="volume">
                      <div className="volume-text">
                        <span className="volume-title" lang={v.lang}>
                          {name}
                        </span>
                        <span className="muted">{facts.join(t('common.separator'))}</span>
                        {missing && <span className="error">{t('manga.library.missing')}</span>}
                        {job && job.total > 0 && <VolumeJob job={job} name={name} />}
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
                      {editing === v.id && <EditVolume volume={v} series={series} learning={settings.targetLang} onDone={() => void refresh().then(() => setEditing(undefined))} />}
                    </li>
                  );
                })}
              </ul>
            </section>
          );
        })}
      </section>

      <ReaderModels onMessage={(text, detail) => showToast({ text, detail })} />
      <Toast toast={toast} onClose={hideToast} />
    </main>
  );
}

/** W59: a volume's pages being read from their pictures, with Pause and Go on. */
function VolumeJob({ job, name }: { job: ReadJob; name: string }) {
  const t = useT();
  const running = job.state === 'running' && volumeJobs.has(job.volume);
  return (
    <span className="volume-job">
      <span className="muted" role="status">
        {running ? t('mangaMore.job.reading', { done: job.done, total: job.total }) : job.state === 'failed' ? t('manga.ocr.jobFailed', { error: job.error ?? '' }) : t('mangaMore.job.paused', { done: job.done, total: job.total })}
      </span>
      {running ? (
        <Button data-variant="ghost" aria-label={t('mangaMore.job.pauseName', { title: name })} onClick={() => void volumeJobs.pause(job.volume)}>
          {t('manga.ocr.pause')}
        </Button>
      ) : (
        <Button data-variant="ghost" aria-label={t('mangaMore.job.resumeName', { title: name })} onClick={() => void volumeJobs.start(job.volume)}>
          {t('mangaMore.job.resume')}
        </Button>
      )}
    </span>
  );
}

/** Changing a volume's series title, its own title and its number. */
function EditVolume({ volume, series, learning, onDone }: { volume: MangaVolume; series: MangaSeries; learning: string; onDone: () => void }) {
  const t = useT();
  const [seriesTitle, setSeriesTitle] = useState(series.title);
  // W59 (MANGA-16): the volume's language, and its pages read again in it
  const [lang, setLang] = useState(volume.lang);
  const [readAgain, setReadAgain] = useState(true);
  const [readPages, setReadPages] = useState(0);
  useEffect(() => {
    void pagesFor(volume, 'all').then(setReadPages);
  }, [volume]);
  // W65 (OCR-08): pages of text rather than a comic, and its pages read again so
  const [asText, setAsText] = useState(volume.document === true);
  const [title, setTitle] = useState(volume.title);
  const [number, setNumber] = useState(volume.number !== undefined ? String(volume.number) : '');
  const save = async () => {
    const n = number.trim() === '' ? undefined : Number(number.replace(',', '.'));
    const langChanged = lang !== volume.lang;
    const kindChanged = asText !== (volume.document === true);
    // the page order follows the new language unless the learner had changed it
    const usual = (code: string) => (/^ja(-|$)/i.test(code) ? 'rtl' : 'ltr');
    await updateVolume(volume.id, (v) => {
      const next: MangaVolume = { ...v, title: title.trim() || v.title, lang, ...(langChanged && v.direction === usual(v.lang) && { direction: usual(lang) }) };
      if (n !== undefined && Number.isFinite(n)) next.number = n;
      else delete next.number;
      if (asText) next.document = true;
      else delete next.document;
      return next;
    });
    if (seriesTitle.trim() && seriesTitle.trim() !== series.title) await renameSeriesOf(volume.id, seriesTitle);
    if ((langChanged || kindChanged) && readAgain && readPages > 0) {
      await volumeJobs.pause(volume.id);
      void volumeJobs.start(volume.id, 'all');
    }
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
      <Field>
        <FieldLabel>{t('mangaMore.edit.language')}</FieldLabel>
        <Select value={lang} onValueChange={(v) => v && setLang(String(v))}>
          <SelectTrigger>
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {volumeLanguages(volume.lang, learning).map((code) => (
              <SelectItem key={code} value={code}>
                {languageName(code)}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </Field>
      <Toggle label={t('readMore.text.label')} hint={t('readMore.text.hint')} checked={asText} onChange={setAsText} />
      {(lang !== volume.lang || asText !== (volume.document === true)) && readPages > 0 && (
        <Toggle label={t(lang !== volume.lang ? 'mangaMore.edit.readAgain' : 'readMore.text.readAgain', { count: readPages })} hint={t('mangaMore.edit.readAgainHint')} checked={readAgain} onChange={setReadAgain} />
      )}
      <div className="row-buttons">
        <Button type="submit" data-variant="solid">
          {t('manga.edit.save')}
        </Button>
        <Button onClick={onDone}>{t('manga.edit.cancel')}</Button>
      </div>
      <SaveVolume volume={volume} />
    </form>
  );
}

