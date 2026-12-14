/**
 * Backup settings (storage key `backups`) and the daily schedule, which runs in the background.
 *
 * The background calls `startBackupSchedule()` once at its top level. It checks every hour
 * (a `browser.alarms` alarm, which survives the service worker being stopped) and backs up once
 * the last daily backup is a day old. Without the `alarms` permission it checks once a minute
 * after each start of the background instead.
 */
import { browser } from 'wxt/browser';
import { backupIfDue, DEFAULT_BACKUP_SETTINGS, type BackupSettings } from './backups.ts';

export const BACKUP_SETTINGS_KEY = 'backups';
export const BACKUP_ALARM = 'mitaii-backup-check';

export async function loadBackupSettings(): Promise<BackupSettings> {
  const stored = (await browser.storage.local.get(BACKUP_SETTINGS_KEY))[BACKUP_SETTINGS_KEY] as Partial<BackupSettings> | undefined;
  const merged = { ...DEFAULT_BACKUP_SETTINGS, ...stored };
  return { auto: Boolean(merged.auto), keep: Math.min(60, Math.max(1, Math.round(Number(merged.keep) || DEFAULT_BACKUP_SETTINGS.keep))) };
}

export async function saveBackupSettings(patch: Partial<BackupSettings>): Promise<BackupSettings> {
  const next = { ...(await loadBackupSettings()), ...patch };
  await browser.storage.local.set({ [BACKUP_SETTINGS_KEY]: next });
  return loadBackupSettings();
}

let running: Promise<unknown> | undefined;

/** Back up if one is due; never two at once. */
export function runDueBackup(now = Date.now()): Promise<unknown> {
  running ??= loadBackupSettings()
    .then((settings) => backupIfDue(settings, now))
    .catch((error) => console.warn('[mitaii] the daily backup failed', error))
    .finally(() => (running = undefined));
  return running;
}

/** Call once from the background script's top level. */
export function startBackupSchedule(): void {
  const alarms = (browser as { alarms?: typeof browser.alarms }).alarms;
  if (!alarms) {
    setTimeout(() => void runDueBackup(), 60_000);
    return;
  }
  alarms.onAlarm.addListener((alarm) => {
    if (alarm.name === BACKUP_ALARM) void runDueBackup();
  });
  void alarms.get(BACKUP_ALARM).then((existing) => {
    if (!existing) void alarms.create(BACKUP_ALARM, { delayInMinutes: 1, periodInMinutes: 60 });
  });
}
