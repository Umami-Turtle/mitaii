/** W65 (MANGA-20): the library, or one volume of it, saved as the learner's own files (lib/manga/save.ts). */
import { Button } from '@ui-sdk/react/button';
import { Collapsible, CollapsiblePanel, CollapsibleTrigger } from '@ui-sdk/react/collapsible';
import { Progress, ProgressIndicator, ProgressLabel, ProgressTrack, ProgressValue } from '@ui-sdk/react/progress';
import { useRef, useState } from 'react';
import { useT } from '../../lib/i18n/react.tsx';
import type { MangaVolume } from '../../lib/manga/library.ts';
import { planOf, planSave, saveAsDownloads, saveToFolder, TOO_BIG, type SavePlan, type SaveProgress, type SaveResult } from '../../lib/manga/save.ts';

type Picker = (options: { id: string; mode: 'readwrite'; startIn?: string }) => Promise<FileSystemDirectoryHandle>;
const folderPicker = (): Picker | undefined => (window as unknown as { showDirectoryPicker?: Picker }).showDirectoryPicker?.bind(window);

/** Hands a file to the browser's downloads. Its address is kept until the browser has surely read it. */
export async function download(blob: Blob, name: string): Promise<void> {
  const link = document.createElement('a');
  link.href = URL.createObjectURL(blob);
  link.download = name;
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 600_000);
  // (one after the other: a browser drops downloads that start in the same moment)
  await new Promise((resolve) => setTimeout(resolve, 400));
}

function useSaving() {
  const [progress, setProgress] = useState<SaveProgress>();
  const [result, setResult] = useState<SaveResult>();
  const [busy, setBusy] = useState(false);
  const stop = useRef<AbortController>(undefined);
  const run = async (save: (options: { signal: AbortSignal; onProgress: (p: SaveProgress) => void }) => Promise<SaveResult>) => {
    const controller = (stop.current = new AbortController());
    setBusy(true);
    setResult(undefined);
    setProgress(undefined);
    try {
      setResult(await save({ signal: controller.signal, onProgress: setProgress }));
    } catch (error) {
      setResult({ saved: 0, same: 0, cancelled: false, problems: [{ title: '', detail: error instanceof Error ? error.message : String(error) }] });
    } finally {
      setBusy(false);
      setProgress(undefined);
    }
  };
  return { busy, progress, result, run, cancel: () => stop.current?.abort() };
}

function SavingState({ saving }: { saving: ReturnType<typeof useSaving> }) {
  const t = useT();
  const { busy, progress, result, cancel } = saving;
  return (
    <>
      {busy && (
        <div className="import-progress" role="group" aria-label={t('readMore.save.progressLabel')}>
          <Progress value={progress?.pages ? Math.round((progress.page / progress.pages) * 100) : null} max={100} format={() => (progress ? t('manga.import.progress', { page: progress.page, pages: progress.pages, volume: progress.volume, volumes: progress.volumes }) : '')}>
            <ProgressLabel>{progress ? t('readMore.save.saving', { title: progress.title }) : t('readMore.save.starting')}</ProgressLabel>
            <ProgressTrack>
              <ProgressIndicator />
            </ProgressTrack>
            <ProgressValue className="muted" />
          </Progress>
          <Button onClick={cancel}>{t('manga.import.cancel')}</Button>
        </div>
      )}
      <div role="status" className="save-outcome">
        {result && (
          <>
            {result.saved > 0 && <p>{t('readMore.save.done', { count: result.saved })}</p>}
            {result.same > 0 && <p>{t('readMore.save.same', { count: result.same })}</p>}
            {result.cancelled && <p>{t('readMore.save.cancelled')}</p>}
            {result.problems.map((p) => (
              <p key={p.title} className="error">
                {t(p.title ? 'readMore.save.problem' : 'readMore.save.failed', { title: p.title, error: p.detail === TOO_BIG ? t('readMore.save.tooBig') : p.detail })}
              </p>
            ))}
          </>
        )}
      </div>
    </>
  );
}

/** Under the library's heading, one level down: every volume saved at once. */
export function SaveLibrary({ volumes }: { volumes: number }) {
  const t = useT();
  const saving = useSaving();
  const save = async () => {
    const picker = folderPicker();
    if (!picker) return saving.run(async (options) => saveAsDownloads(await planSave(), download, options));
    let folder: FileSystemDirectoryHandle;
    try {
      folder = await picker({ id: 'mitaii-manga', mode: 'readwrite' });
    } catch (error) {
      // (the learner closed the picker)
      if (error instanceof DOMException && error.name === 'AbortError') return;
      // (a browser that refuses to show one: said like any other problem)
      return saving.run(() => Promise.reject(error));
    }
    await saving.run((options) => saveToFolder(folder, options));
  };
  const toFolder = Boolean(folderPicker());
  return (
    <Collapsible className="save-library">
      <CollapsibleTrigger>{t('readMore.save.heading')}</CollapsibleTrigger>
      <CollapsiblePanel>
        <p className="muted">{t('readMore.save.intro')}</p>
        <p className="muted">{t(toFolder ? 'readMore.save.toFolder' : 'readMore.save.asDownloads', { count: volumes })}</p>
        <div className="row-buttons">
          <Button disabled={saving.busy} focusableWhenDisabled onClick={() => void save()}>
            {t(toFolder ? 'readMore.save.choose' : 'readMore.save.download', { count: volumes })}
          </Button>
        </div>
        <SavingState saving={saving} />
      </CollapsiblePanel>
    </Collapsible>
  );
}

/** In a volume's Edit form: this volume alone, as one CBZ with its text inside. */
export function SaveVolume({ volume }: { volume: MangaVolume }) {
  const t = useT();
  const saving = useSaving();
  return (
    <div className="save-volume">
      <Button
        data-variant="ghost"
        disabled={saving.busy || volume.missing}
        focusableWhenDisabled
        title={t('readMore.save.oneHint')}
        onClick={() => void saving.run(async (options) => saveAsDownloads([await planOf(volume)].filter((p): p is SavePlan => Boolean(p)), download, options))}
      >
        {t('readMore.save.one')}
      </Button>
      <SavingState saving={saving} />
    </div>
  );
}
