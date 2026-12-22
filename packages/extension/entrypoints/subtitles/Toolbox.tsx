/**
 * W53: the subtitle toolbox in the subtitle manager.
 *
 * - SUB-70, SUB-71: how many lines the learner fixed for this video, undo and remove, and the lines
 *   saved as an SRT or WebVTT file (fixes in, timed to this video).
 * - SUB-24: skipping quiet parts (when and how); SUB-15: the difficulty map; ACQ-08: shading doubtful
 *   words; SUB-72: the transcript's notes; SUB-26: lines top to bottom for Japanese and Chinese.
 * - ACQ-08: `MachineBadge` marks machine-made tracks in the track lists.
 */
import { Button } from '@ui-sdk/react/button';
import { Field, FieldDescription, FieldLabel, FieldLegend, FieldSet } from '@ui-sdk/react/field';
import { NumberInput, NumberInputControl, NumberInputDecrement, NumberInputGroup, NumberInputIncrement } from '@ui-sdk/react/number-input';
import { Radio, RadioGroup, RadioIndicator } from '@ui-sdk/react/radio';
import { Switch, SwitchThumb } from '@ui-sdk/react/switch';
import { useEffect, useId, useState } from 'react';
import { browser } from 'wxt/browser';
import { languageName } from '../../lib/i18n/format.ts';
import { useLocale, useT } from '../../lib/i18n/react.tsx';
import { machineKind } from '../../lib/overlay/machine.ts';
import { DEFAULT_TOOLBOX, loadToolbox, offerReadyFor, readyOffered, saveToolbox, TOOLBOX_KEY, TOOLBOX_MEMORY_KEY, type SilenceHow, type SilenceWhen, type ToolboxSettings } from '../../lib/overlay/toolbox.ts';
import { mayBeVertical, toggleVertical, verticalFor } from '../../lib/overlay/vertical.ts';
import type { SessionCommand, SessionState, SourceInfo } from '../../lib/protocol.ts';
import { displayKey, resolveKeys, SHORTCUT_INFO, type ShortcutAction } from '../../lib/shortcuts.ts';
import { DEFAULT_WATCHING, loadWatching, type WatchSettings } from '../../lib/watching.ts';
import { ListenFirstKinds } from '../options/sections/ListenFirstKinds.tsx'; // W63 (SUB-79)

/** ACQ-08: a track made by speech recognition or read from the picture says so in the list. */
export function MachineBadge({ source }: { source: SourceInfo }) {
  const t = useT();
  return machineKind(source) ? <span className="badge machine">{t('subToolsPages.machine')}</span> : null;
}

function useStoredValue<V>(key: string, load: () => Promise<V>, initial: V, of?: string): V {
  const [value, setValue] = useState<V>(initial);
  useEffect(() => {
    let alive = true;
    const read = () => void load().then((v) => alive && setValue(v), () => {});
    read();
    const onChange = (changes: Record<string, unknown>, area: string) => {
      if (area === 'local' && key in changes) read();
    };
    browser.storage.onChanged.addListener(onChange);
    return () => {
      alive = false;
      browser.storage.onChanged.removeListener(onChange);
    };
  }, [key, of]);
  return value;
}

/** Saves text as a file the learner downloads. */
function download(text: string, name: string, type: string): void {
  const url = URL.createObjectURL(new Blob([text], { type }));
  const link = document.createElement('a');
  link.href = url;
  link.download = name;
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

export function Toolbox({ state, lang, run, onError }: { state: SessionState; lang: string; run: (cmd: SessionCommand) => Promise<SessionState>; onError: (e: string) => void }) {
  const t = useT();
  const locale = useLocale();
  const gapId = useId();
  const whenId = useId();
  const howId = useId();
  const settings = useStoredValue<ToolboxSettings>(TOOLBOX_KEY, loadToolbox, DEFAULT_TOOLBOX);
  const watching = useStoredValue<WatchSettings>('watching', loadWatching, DEFAULT_WATCHING);
  const [saved, setSaved] = useState('');
  // W63 (DISC-03): getting ready turned off for this series, to turn it on again.
  const series = state.memory?.episode != null ? state.memory.titleId : undefined;
  const readyHere = useStoredValue<boolean>(TOOLBOX_MEMORY_KEY, () => (series ? readyOffered(series) : Promise.resolve(true)), true, series);
  const keys = resolveKeys(watching.shortcuts);
  const key = (action: ShortcutAction) => displayKey(keys.get(action) ?? SHORTCUT_INFO[action].key);
  const save = (patch: Partial<ToolboxSettings>) => void saveToolbox(patch).catch((e: unknown) => onError(String(e)));
  const fail = (e: unknown) => onError(e instanceof Error ? e.message : String(e));
  const fixes = state.fixes;

  const exportAs = (format: 'srt' | 'vtt') =>
    run({ type: 'session:export', format })
      .then((reply) => {
        if (!reply.exported) return;
        download(reply.exported.text, reply.exported.name, format === 'vtt' ? 'text/vtt' : 'application/x-subrip');
        setSaved(t('subToolsPages.saved', { name: reply.exported.name }));
      })
      .catch(fail);

  return (
    <>
      <div className="toolbox-fixes">
        <p className="muted" aria-live="polite">
          {fixes?.count ? t('subToolsPages.fixes', { count: fixes.count }) : t('subToolsPages.noFixes', { key: key('fixLine') })}
          {fixes?.missing ? ` ${t('subToolsPages.missing', { count: fixes.missing })}` : ''}
        </p>
        {fixes?.count ? (
          <div className="row-buttons">
            <Button data-variant="ghost" onClick={() => void run({ type: 'session:fixes', action: 'undo' }).catch(fail)}>
              {t('subToolsPages.undo')}
            </Button>
            <Button data-variant="ghost" onClick={() => void run({ type: 'session:fixes', action: 'clear' }).catch(fail)}>
              {t('subToolsPages.clear')}
            </Button>
          </div>
        ) : null}
      </div>

      <div className="toolbox-export" role="group" aria-label={t('subToolsPages.save')}>
        <p className="cleanup-role">{t('subToolsPages.save')}</p>
        <div className="row-buttons">
          <Button disabled={!state.subtitles} onClick={() => void exportAs('srt')} aria-label={`${t('subToolsPages.save')}: ${t('subToolsPages.srt')}`}>
            {t('subToolsPages.srt')}
          </Button>
          <Button disabled={!state.subtitles} onClick={() => void exportAs('vtt')} aria-label={`${t('subToolsPages.save')}: ${t('subToolsPages.vtt')}`}>
            {t('subToolsPages.vtt')}
          </Button>
        </div>
        <FieldDescription className="muted">{t('subToolsPages.saveNote')}</FieldDescription>
        {saved && (
          <p className="muted" role="status">
            {saved}
          </p>
        )}
      </div>

      <FieldSet className="toolbox-silences">
        <FieldLegend id={whenId}>{t('subToolsPages.silences')}</FieldLegend>
        <RadioGroup className="choice-row" aria-labelledby={whenId} value={settings.silences.when} onValueChange={(when) => when && save({ silences: { ...settings.silences, when: when as SilenceWhen } })}>
          {(['off', 'rewatch', 'always'] as const).map((when) => (
            <label key={when} className="choice">
              <Radio value={when}>
                <RadioIndicator />
              </Radio>
              {t(`subToolsPages.silences.${when}`)}
            </label>
          ))}
        </RadioGroup>
        <p className="cleanup-role" id={howId}>
          {t('subToolsPages.silences.how')}
        </p>
        <RadioGroup className="choice-row" aria-labelledby={howId} value={settings.silences.how} onValueChange={(how) => how && save({ silences: { ...settings.silences, how: how as SilenceHow } })}>
          {(['skip', 'fast'] as const).map((how) => (
            <label key={how} className="choice">
              <Radio value={how}>
                <RadioIndicator />
              </Radio>
              {t(`subToolsPages.silences.${how}`)}
            </label>
          ))}
        </RadioGroup>
        <div className="offset">
          <span id={gapId}>{t('subToolsPages.silences.gap')}</span>
          <NumberInput locale={locale} value={settings.silences.minGapS} min={2} max={30} step={1} onValueChange={(v) => v != null && save({ silences: { ...settings.silences, minGapS: v } })}>
            <NumberInputGroup>
              <NumberInputDecrement aria-label={t('subToolsPages.silences.shorter')} />
              <NumberInputControl aria-labelledby={gapId} />
              <NumberInputIncrement aria-label={t('subToolsPages.silences.longer')} />
            </NumberInputGroup>
          </NumberInput>
          <span className="muted">{t('subToolsPages.seconds')}</span>
        </div>
        <FieldDescription className="muted">{t('subToolsPages.silences.note', { key: key('skipSilences') })}</FieldDescription>
      </FieldSet>

      <div className="setting-list">
        <Field className="setting-row">
          <FieldLabel>{t('subToolsPages.map')}</FieldLabel>
          <Switch checked={settings.difficultyMap} onCheckedChange={(difficultyMap) => save({ difficultyMap })}>
            <SwitchThumb />
          </Switch>
        </Field>
        <Field className="setting-row">
          <FieldLabel>{t('subToolsPages.doubtful')}</FieldLabel>
          <Switch checked={settings.shadeDoubtful} onCheckedChange={(shadeDoubtful) => save({ shadeDoubtful })}>
            <SwitchThumb />
          </Switch>
        </Field>
        <Field className="setting-row">
          <FieldLabel>{t('subToolsPages.notes')}</FieldLabel>
          <Switch checked={settings.transcriptNotes} onCheckedChange={(transcriptNotes) => save({ transcriptNotes })}>
            <SwitchThumb />
          </Switch>
        </Field>
        {/* W63: SUB-23, DISC-03, ACQ-09 */}
        <Field className="setting-row">
          <div>
            <FieldLabel>{t('watchMorePages.signs')}</FieldLabel>
            <FieldDescription className="muted">{t('watchMorePages.signsNote')}</FieldDescription>
          </div>
          <Switch checked={settings.signs} onCheckedChange={(signs) => save({ signs })}>
            <SwitchThumb />
          </Switch>
        </Field>
        <Field className="setting-row">
          <div>
            <FieldLabel>{t('watchMorePages.ready')}</FieldLabel>
            <FieldDescription className="muted">{t('watchMorePages.readyNote')}</FieldDescription>
          </div>
          <Switch checked={settings.offerReady} onCheckedChange={(offerReady) => save({ offerReady })}>
            <SwitchThumb />
          </Switch>
        </Field>
        {settings.offerReady && series && !readyHere && (
          <Field className="setting-row">
            <FieldLabel>{t('watchMorePages.readyHere')}</FieldLabel>
            <Switch checked={false} onCheckedChange={() => void offerReadyFor(series, true).catch(fail)}>
              <SwitchThumb />
            </Switch>
          </Field>
        )}
        <Field className="setting-row">
          <div>
            <FieldLabel>{t('watchMorePages.saying')}</FieldLabel>
            <FieldDescription className="muted">{t('watchMorePages.sayingNote')}</FieldDescription>
          </div>
          <Switch checked={settings.markSaying} onCheckedChange={(markSaying) => save({ markSaying })}>
            <SwitchThumb />
          </Switch>
        </Field>
        {/* W63 (SUB-79): only where listen-first is on, they change nothing otherwise */}
        {watching.listenFirst && <ListenFirstKinds />}
        {mayBeVertical(lang) && (
          <Field className="setting-row">
            <FieldLabel>
              {t('subToolsPages.vertical')} ({languageName(lang)})
            </FieldLabel>
            <Switch checked={verticalFor(lang, settings.vertical)} onCheckedChange={() => save({ vertical: toggleVertical(settings.vertical, lang) })}>
              <SwitchThumb />
            </Switch>
          </Field>
        )}
      </div>
      {mayBeVertical(lang) && <FieldDescription className="muted">{t('subToolsPages.verticalNote', { key: key('verticalLine') })}</FieldDescription>}
    </>
  );
}
