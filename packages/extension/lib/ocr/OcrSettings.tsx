/**
 * Settings → Reading from the picture (SUB-44, W31): the switch that downloads the text reader (the
 * voices' download, checksum and storage code, the same Hugging Face permission), Remove, "start by
 * itself", where the subtitles are, and forgetting what was read.
 */
import { Button } from '@ui-sdk/react/button';
import { Field, FieldDescription, FieldLabel } from '@ui-sdk/react/field';
import { formatFileSize } from '@ui-sdk/react/file-input';
import { Progress, ProgressIndicator, ProgressTrack } from '@ui-sdk/react/progress';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@ui-sdk/react/select';
import { Switch, SwitchThumb } from '@ui-sdk/react/switch';
import { useCallback, useEffect, useState } from 'react';
import { getLocale } from '../i18n/core.ts';
import { formatPercent, languageName } from '../i18n/format.ts';
import { useT } from '../i18n/react.tsx';
import { callModule, type ModuleMessage } from '../modules/types.ts';
import { loadSettings } from '../protocol.ts';
import { requestVoiceAccess } from '../tts/download.ts';
import type { OcrStatus } from './handler.ts';
import { updateOcrSettings, type OcrBandChoice, type OcrSettings as Choices } from './settings.ts';
import { AheadSetting } from './ahead/AheadSetting.tsx'; // W39

export interface OcrSettingsDeps {
  call: (message: ModuleMessage) => Promise<unknown>;
  /** Asks for the Hugging Face host (the voices' permission): must run inside the click. */
  requestAccess: () => Promise<boolean>;
  update: (change: Partial<Choices>) => Promise<unknown>;
  targetLang: () => Promise<string>;
}

const DEFAULT_DEPS: OcrSettingsDeps = {
  call: (message) => callModule(message),
  requestAccess: requestVoiceAccess,
  update: updateOcrSettings,
  targetLang: async () => (await loadSettings()).targetLang,
};

const BANDS: OcrBandChoice[] = ['auto', 'bottom', 'top'];

export function OcrSettings({ deps: given }: { deps?: Partial<OcrSettingsDeps> }) {
  const t = useT();
  const [deps] = useState(() => ({ ...DEFAULT_DEPS, ...given }));
  const [lang, setLang] = useState<string | undefined>();
  const [status, setStatus] = useState<OcrStatus | undefined>();
  const [note, setNote] = useState<{ text: string; error?: boolean } | undefined>();
  const [working, setWorking] = useState(false);

  const refresh = useCallback(async () => {
    const target = lang ?? (await deps.targetLang());
    setLang(target);
    setStatus((await deps.call({ type: 'ocr:status', lang: target })) as OcrStatus);
  }, [deps, lang]);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  // While downloading, follow the progress.
  const downloading = status?.progress.state === 'downloading';
  useEffect(() => {
    if (!downloading) return;
    const timer = setInterval(() => void refresh(), 400);
    return () => clearInterval(timer);
  }, [downloading, refresh]);

  if (!status) return <p className="section-note">{t('common.loading')}</p>;

  const size = formatFileSize(status.size, getLocale());
  const on = status.settings.enabled && status.installed;

  const change = async (c: Partial<Choices>) => {
    await deps.update(c);
    await refresh();
  };

  const switchOn = (want: boolean) => {
    setNote(undefined);
    if (!want) {
      void change({ enabled: false });
      return;
    }
    if (status.installed) {
      void change({ enabled: true });
      return;
    }
    // The permission prompt only shows from the click itself: ask before anything is awaited.
    const access = deps.requestAccess().catch(() => false);
    setWorking(true);
    void (async () => {
      try {
        if (!(await access)) throw new Error(t('ocr.error.noAccess'));
        const done = deps.call({ type: 'ocr:install' });
        await refresh();
        await done;
        await deps.update({ enabled: true });
      } catch (error) {
        setNote({ text: error instanceof Error ? error.message : String(error), error: true });
      } finally {
        setWorking(false);
        await refresh();
      }
    })();
  };

  const remove = async () => {
    setWorking(true);
    try {
      await deps.call({ type: 'ocr:remove' });
      await deps.update({ enabled: false });
      setNote({ text: t('ocrSettings.removed') });
    } finally {
      setWorking(false);
      await refresh();
    }
  };

  const forget = async () => {
    await deps.call({ type: 'ocr:clearReadings' });
    setNote({ text: t('ocrSettings.forgotten') });
  };

  const progress = status.progress;
  const failed = !note && progress.state === 'error' ? progress.error : undefined;

  return (
    <section className="ocr-settings setting-list" aria-labelledby="ocr-title">
      <p className="section-note" id="ocr-title">
        {t('ocrSettings.intro')}
      </p>
      <Field>
        <div className="setting-row">
          <FieldLabel>{t('ocrSettings.switch')}</FieldLabel>
          <Switch checked={on || downloading || working} disabled={working && !downloading} onCheckedChange={(want) => switchOn(Boolean(want))}>
            <SwitchThumb />
          </Switch>
        </div>
        <FieldDescription className="section-note">{status.installed ? t('ocrSettings.downloaded', { size }) : t('ocrSettings.switchHint', { size })}</FieldDescription>
      </Field>
      {downloading && (
        <Progress value={progress.received} max={Math.max(1, progress.total)} aria-label={t('ocrSettings.switch')} getValueLabel={() => t('ocrSettings.downloading', { percent: formatPercent(progress.received / Math.max(1, progress.total)) })}>
          <ProgressTrack>
            <ProgressIndicator />
          </ProgressTrack>
        </Progress>
      )}
      {lang && status.langSupported === false && <p className="section-note">{t('ocrSettings.languageMissing', { language: languageName(lang) })}</p>}
      {lang && status.langSupported && <p className="section-note">{t('ocrSettings.language', { language: languageName(lang) })}</p>}
      <Field>
        <div className="setting-row">
          <FieldLabel>{t('ocrSettings.auto')}</FieldLabel>
          <Switch checked={status.settings.auto} onCheckedChange={(v) => void change({ auto: Boolean(v) })}>
            <SwitchThumb />
          </Switch>
        </div>
        <FieldDescription className="section-note">{t('ocrSettings.autoHint')}</FieldDescription>
      </Field>
      <Field className="setting-row">
        <FieldLabel>{t('ocrSettings.band')}</FieldLabel>
        <Select value={status.settings.band} onValueChange={(v) => v && void change({ band: v as OcrBandChoice })}>
          <SelectTrigger aria-label={t('ocrSettings.band')}>
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {BANDS.map((b) => (
              <SelectItem key={b} value={b}>
                {t(`ocrSettings.band.${b}`)}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </Field>
      <p className="section-note">{t('ocrSettings.delay')}</p>
      <AheadSetting />
      <div className="setting-row">
        {status.installed && (
          <Button data-variant="outline" disabled={working} onClick={() => void remove()}>
            {t('ocrSettings.remove')}
          </Button>
        )}
        <Button data-variant="ghost" onClick={() => void forget()}>
          {t('ocrSettings.forget')}
        </Button>
      </div>
      {/* Always in the page, so screen readers announce what appears in it. */}
      <p className="section-note" role="status">
        {note && !note.error ? note.text : ''}
      </p>
      {(note?.error || failed) && (
        <p className="section-note error" role="alert">
          {note?.error ? note.text : failed}
        </p>
      )}
      <p className="section-note">{t('ocrSettings.licence')}</p>
    </section>
  );
}
