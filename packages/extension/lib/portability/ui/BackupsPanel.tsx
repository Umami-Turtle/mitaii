/** Local backups and restore (DATA-06). */
import { Button } from '@ui-sdk/react/button';
import { Field, FieldLabel } from '@ui-sdk/react/field';
import { FileInput, FileInputTrigger } from '@ui-sdk/react/file-input';
import { NumberInput, NumberInputControl, NumberInputDecrement, NumberInputGroup, NumberInputIncrement } from '@ui-sdk/react/number-input';
import { Switch, SwitchThumb } from '@ui-sdk/react/switch';
import { useCallback, useEffect, useId, useState } from 'react';
import { loadBackupSettings, saveBackupSettings } from '../backup-schedule.ts';
import { backupSnapshot, deleteBackup, listBackups, prune, restoreBackup, restoreFromSnapshot, takeBackup, type BackupInfo, type BackupSettings } from '../backups.ts';
import { readBackupFile } from '../export.ts';
import type { Snapshot } from '../snapshot.ts';
import { t } from '../../i18n/index.ts';
import { useLocale } from '../../i18n/react.tsx';
import { formatWhen, T } from '../strings.ts';
import { callReviews } from '../../review/messages.ts';
import { ConfirmButton, ConfirmDialog, download, fileBytes, Panel, TaskStatus, useTask } from './common.tsx';

/** `version` changes when another panel took a backup (before an import), to list it. */
export function BackupsPanel({ version = 0, onRestored }: { version?: number; onRestored?: () => void }) {
  const locale = useLocale();
  const task = useTask();
  const keepId = useId();
  const [settings, setSettings] = useState<BackupSettings>();
  const [backups, setBackups] = useState<BackupInfo[]>([]);
  const [fromFile, setFromFile] = useState<{ name: string; snapshot: Snapshot }>();

  const refresh = useCallback(async () => setBackups(await listBackups()), []);
  useEffect(() => {
    void loadBackupSettings().then(setSettings);
    void refresh();
  }, [refresh, version]);

  const change = (patch: Partial<BackupSettings>) =>
    void task.run(async () => {
      const next = await saveBackupSettings(patch);
      setSettings(next);
      await prune(next);
      await refresh();
    });

  const act = (work: () => Promise<string | undefined>) =>
    void task.run(async () => {
      task.setStatus(undefined);
      const message = await work();
      await refresh();
      task.setStatus(message);
    });

  const restored = (message: string) => {
    onRestored?.();
    void callReviews({ type: 'reviews:changed' }).catch(() => {}); // the toolbar's due count
    return message;
  };

  return (
    <Panel title={T.backupTitle} hint={T.backupHint}>
      {settings && (
        <div className="data-row">
          <Field className="data-field data-inline">
            <FieldLabel>{T.backupAuto}</FieldLabel>
            <Switch checked={settings.auto} disabled={task.busy} onCheckedChange={(auto) => change({ auto })}>
              <SwitchThumb />
            </Switch>
          </Field>
          <div className="data-field data-inline">
            <span id={keepId}>{T.backupKeep}</span>
            <NumberInput locale={locale} value={settings.keep} min={1} max={60} step={1} disabled={task.busy || !settings.auto} onValueChange={(v) => v != null && change({ keep: v })}>
              <NumberInputGroup>
                <NumberInputDecrement aria-label={t('data.backup.fewer', { label: T.backupKeep })} />
                <NumberInputControl aria-labelledby={keepId} />
                <NumberInputIncrement aria-label={t('data.backup.more', { label: T.backupKeep })} />
              </NumberInputGroup>
            </NumberInput>
          </div>
        </div>
      )}
      <div className="data-row">
        <Button disabled={task.busy} onClick={() => act(async () => (await takeBackup('manual'), undefined))}>
          {T.backupNow}
        </Button>
        <FileInput
          accept={['.json', '.zip']}
          disabled={task.busy}
          onValueChange={(files) =>
            files[0] &&
            void task.run(async () => {
              setFromFile({ name: files[0]!.name, snapshot: readBackupFile(await fileBytes(files[0]!)) });
            })
          }
        >
          <FileInputTrigger>{T.backupFromFile}</FileInputTrigger>
        </FileInput>
        <span className="section-note">{T.backupFileHint}</span>
      </div>
      {/* W48: what of the manga library a backup holds. */}
      <p className="muted">{t('manga.backupNote')}</p>
      <ConfirmDialog
        open={Boolean(fromFile)}
        onOpenChange={(open) => !open && setFromFile(undefined)}
        title={T.restoreTitle}
        body={T.restoreBody(fromFile ? `${fromFile.name} (${formatWhen(fromFile.snapshot.created)})` : '')}
        confirmLabel={T.restoreConfirm}
        onConfirm={() => {
          const file = fromFile;
          if (file) act(async () => (await restoreFromSnapshot(file.snapshot), restored(T.restoreDone)));
        }}
      />
      <TaskStatus task={task} />

      {backups.length === 0 ? (
        <p className="muted">{T.backupNone}</p>
      ) : (
        <ul className="data-list" aria-label={T.backupTitle}>
          {backups.map((b) => (
            <li key={b.id}>
              <div>
                <strong>{formatWhen(Math.max(b.created, b.checked ?? 0))}</strong> <span className="muted">· {T.reason(b.reason)}</span>
                <div className="muted">{T.backupCounts(b.counts)}</div>
              </div>
              <div className="data-actions">
                <ConfirmButton
                  label={T.restore}
                  disabled={task.busy}
                  title={T.restoreTitle}
                  body={T.restoreBody(formatWhen(b.created))}
                  confirmLabel={T.restoreConfirm}
                  onConfirm={() => act(async () => (await restoreBackup(b.id), restored(T.restoreDone)))}
                />
                <Button
                  data-variant="ghost"
                  disabled={task.busy}
                  onClick={() =>
                    act(async () => {
                      const snapshot = await backupSnapshot(b.id);
                      download(JSON.stringify(snapshot), `mitaii-backup-${new Date(b.created).toISOString().slice(0, 10)}.json`, 'application/json');
                      return undefined;
                    })
                  }
                >
                  {T.download}
                </Button>
                <ConfirmButton label={T.delete} disabled={task.busy} title={T.deleteTitle} body={T.deleteBody} confirmLabel={T.delete} onConfirm={() => act(async () => (await deleteBackup(b.id), undefined))} />
              </div>
            </li>
          ))}
        </ul>
      )}
    </Panel>
  );
}
