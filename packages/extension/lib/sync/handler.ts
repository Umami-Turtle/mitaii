/**
 * The background's part of the sync (W74): rounds on a schedule and when asked, never two at once, and the
 * messages of Settings → Your data (`datasync:…`; client in ui/SyncPanel.tsx).
 *
 * - `datasync:view`: the place, the last round, whether one runs and how far it is;
 * - `datasync:look` {settings, passphrase?}: what is at an address before anything is written there;
 * - `datasync:start` {settings, passphrase?}: joins it; the first round goes on in the background;
 * - `datasync:now`: a round now;
 * - `datasync:choose` {mode}: which data counts, when sync waits for that (`Hold`);
 * - `datasync:media` {limit}, `datasync:leave`.
 */
import { browser } from 'wxt/browser';
import type { ModuleHandler, ModuleMessage } from '../modules/types.ts';
import { takeBackup } from '../portability/backups.ts';
import { cardsChanged } from '../review/changes.ts';
import { appRemote } from './app.ts';
import { enter, rejoin, SyncRound, type SyncStep } from './engine.ts';
import { parseVault, SyncError, VAULT_FILE } from './format.ts';
import type { PlaceLook, SyncView } from './messages.ts';
import { folder, syncServer, webdav, type Remote } from './remote.ts';
import { DATA_SYNC_STATUS_KEY, DATA_SYNC_KEY, loadStatus, loadSync, placeOf, saveStatus, saveSync, type SyncSettings, type SyncStatus } from './settings.ts';
import { forgetState, loadFolder, loadHold, loadMeta, saveMeta } from './state.ts';

export const SYNC_ALARM = 'mitaii-data-sync';
/** How often a round runs by itself, in minutes. */
export const SYNC_EVERY = 10;
const LOCK = 'mitaii-data-sync';

async function remoteOf(s: SyncSettings): Promise<Remote> {
  if (s.kind === 'webdav') return webdav({ url: s.url, user: s.user, password: s.password });
  if (s.kind === 'server') return syncServer({ url: s.url, token: s.token ?? '' });
  if (s.kind === 'app') return appRemote(); // W84 (PLAT-05)
  const handle = await loadFolder();
  if (!handle) throw new SyncError('permission', 'no folder was chosen');
  return folder(handle);
}

let step: SyncStep | undefined;
let running: Promise<void> | undefined;

/** One round, alone in the whole browser. Its outcome is kept for the page; it does not throw. */
export function syncNow(options: { passphrase?: string; thorough?: boolean } = {}): Promise<void> {
  running ??= alone(async () => {
    const settings = await loadSync();
    if (!settings) return;
    const before = await loadStatus();
    let next: SyncStatus = { ...before, at: Date.now() };
    try {
      const remote = await remoteOf(settings);
      const report = await new SyncRound({
        remote,
        name: settings.name,
        mediaLimit: settings.mediaLimit ?? Infinity,
        ...options,
        backup: () => takeBackup('before-sync'),
        progress: (s) => (step = s),
      }).run();
      next = {
        at: Date.now(),
        okAt: report.hold || report.waiting ? before.okAt : Date.now(),
        ...(report.hold && { hold: report.hold }),
        ...(report.waiting !== undefined && { waiting: report.waiting }),
        encrypted: report.encrypted || Boolean(report.hold && before.encrypted), // on hold, the place was not looked at
        devices: report.devices.length ? report.devices : before.devices,
        device: report.device ?? before.device,
        files: report.hold ? before.files : report.files,
        ...(report.unreadable.length && { unreadable: report.unreadable.length }),
      };
      if (report.received) cardsChanged();
    } catch (error) {
      const known = error instanceof SyncError ? error : new SyncError('server', error instanceof Error ? error.message : String(error));
      // The kind and nothing else in the log: a message may hold an address.
      console.warn('[mitaii] the data was not synced:', known.kind);
      const { hold: _hold, waiting: _waiting, ...rest } = before;
      next = { ...rest, at: Date.now(), error: { kind: known.kind, message: known.message } };
    }
    // Left meanwhile: nothing to remember.
    if (await loadSync()) await saveStatus(next);
  }).finally(() => {
    running = undefined;
    step = undefined;
  });
  return running;
}

/** Across the background and any other page of this extension, where the browser has locks. */
async function alone<T>(work: () => Promise<T>): Promise<T> {
  const locks = (globalThis.navigator as Navigator | undefined)?.locks;
  return locks ? (locks.request(LOCK, work) as Promise<T>) : work();
}

async function schedule(): Promise<void> {
  const alarms = (browser as { alarms?: typeof browser.alarms }).alarms;
  if (!alarms) return;
  if (!(await loadSync())) return void (await alarms.clear(SYNC_ALARM));
  if (!(await alarms.get(SYNC_ALARM))) await alarms.create(SYNC_ALARM, { delayInMinutes: SYNC_EVERY, periodInMinutes: SYNC_EVERY });
}

/** Call once from the background's top level. */
export function startDataSync(): void {
  const alarms = (browser as { alarms?: typeof browser.alarms }).alarms;
  alarms?.onAlarm.addListener((alarm) => {
    if (alarm.name === SYNC_ALARM) void syncNow();
  });
  browser.runtime.onStartup?.addListener(() => void syncNow());
  void schedule().catch(() => {});
}

function settingsIn(m: ModuleMessage): SyncSettings {
  const s = m.settings as Partial<SyncSettings> | undefined;
  if (!s || !['folder', 'webdav', 'server', 'app'].includes(String(s.kind)) || typeof s.url !== 'string') throw new Error(`${m.type} needs "settings"`);
  const text = (v: unknown, max: number) => (typeof v === 'string' && v ? v.slice(0, max) : undefined);
  return {
    kind: s.kind!,
    url: s.url,
    name: text(s.name, 60) ?? '',
    mediaLimit: s.mediaLimit === null ? null : Math.max(0, Number(s.mediaLimit) || 0),
    ...(s.kind === 'webdav' && { user: text(s.user, 500), password: text(s.password, 1000) }),
    ...(s.kind === 'server' && { token: text(s.token, 1000) }),
  };
}

const passphraseIn = (m: ModuleMessage) => (typeof m.passphrase === 'string' && m.passphrase ? m.passphrase : undefined);

/** A failure as `[kind] message`, as the page reads it. */
const said = <T>(work: Promise<T>): Promise<T> =>
  work.catch((error) => {
    throw error instanceof SyncError ? new Error(`[${error.kind}] ${error.message}`) : error;
  });
async function look(m: ModuleMessage): Promise<PlaceLook> {
  const remote = await remoteOf(settingsIn(m));
  const bytes = await remote.get(VAULT_FILE);
  // Also an address that answers "not found" to everything: a listing tells a server from a mistyped page.
  if (!bytes) {
    await remote.list('ops');
    return { exists: false, encrypted: false };
  }
  const info = parseVault(bytes);
  return { exists: true, encrypted: Boolean(info.encryption), created: info.created };
}

async function handle(m: ModuleMessage): Promise<unknown> {
  switch (m.type) {
    case 'datasync:view': {
      const [settings, status, hold] = await Promise.all([loadSync(), loadStatus(), loadHold().catch(() => undefined)]);
      return { ...(settings && { place: placeOf(settings) }), status: { ...status, ...(settings && hold && { hold }) }, running: Boolean(running), step } satisfies SyncView;
    }
    case 'datasync:look':
      return said(look(m));
    case 'datasync:start': {
      const settings = settingsIn(m);
      const passphrase = passphraseIn(m);
      await running;
      const before = await loadSync();
      const again = before && before.kind === settings.kind && before.url === settings.url;
      // The page has just stored the folder: it is kept.
      if (!again) await alone(() => forgetState(settings.kind === 'folder'));
      await said(alone(async () => enter({ remote: await remoteOf(settings), passphrase })));
      await saveSync(settings);
      const { error: _error, ...status } = again ? await loadStatus() : {};
      await saveStatus(status);
      await schedule();
      void syncNow({ thorough: true });
      return null;
    }
    case 'datasync:now':
      await syncNow({ passphrase: passphraseIn(m), thorough: true });
      return null;
    case 'datasync:choose': {
      const mode = m.mode === 'replace' ? 'replace' : 'merge';
      await running;
      await alone(() => rejoin(mode));
      const { hold: _hold, ...status } = await loadStatus();
      await saveStatus(status);
      void syncNow({ thorough: true });
      return null;
    }
    case 'datasync:media': {
      const settings = await loadSync();
      if (!settings) return null;
      const limit = m.limit === null ? null : Math.max(0, Number(m.limit) || 0);
      await saveSync({ ...settings, mediaLimit: limit });
      if (settings.mediaLimit === 0 && limit !== 0)
        await alone(async () => {
          const meta = await loadMeta();
          if (meta) await saveMeta({ ...meta, fetchAll: true });
        });
      void syncNow();
      return null;
    }
    case 'datasync:leave':
      // The place keeps its copy, and this browser its data; what is forgotten is the way there.
      await browser.storage.local.remove([DATA_SYNC_KEY, DATA_SYNC_STATUS_KEY]);
      await alone(() => forgetState());
      await schedule();
      return null;
    default:
      throw new Error(`unknown message ${m.type}`);
  }
}

export const dataSyncHandler: ModuleHandler = (message) => (message.type.startsWith('datasync:') ? handle(message) : undefined);
