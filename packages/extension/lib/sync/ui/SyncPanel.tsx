/**
 * DATA-04, DATA-05, DATA-08 (W74): sync in Settings → Your data. Until it is set up it is one button. Setting up
 * goes in two steps: reach the place (the browser asks for its address), then say how, once it is known whether
 * something is there. After that: when it last ran, "Sync now", the devices, and the space for pictures.
 */
import { Button } from '@ui-sdk/react/button';
import { Field, FieldDescription, FieldError, FieldLabel } from '@ui-sdk/react/field';
import { Input } from '@ui-sdk/react/input';
import { PasswordInput, PasswordInputControl, PasswordInputToggle } from '@ui-sdk/react/password-input';
import { useCallback, useEffect, useRef, useState } from 'react';
import { browser } from 'wxt/browser';
import { getLocale } from '../../i18n/core.ts';
import { useT } from '../../i18n/react.tsx';
import { SettingSwitch } from '../../mining/MiningSettings.tsx';
import { callModule } from '../../modules/types.ts';
import { formatWhen } from '../../portability/strings.ts';
import { Choice, Panel } from '../../portability/ui/common.tsx';
import { onDesktop } from '../../desktop.ts';
import { knownProfile, MAIN_PROFILE } from '../../profiles/names.ts';
import { APP_PERMISSION, canReachApp } from '../app.ts';
import { MIN_PASSPHRASE, type SyncErrorKind } from '../format.ts';
import { deviceParts, errorKind, type PlaceLook, type SyncView } from '../messages.ts';
import { cleanUrl, DATA_SYNC_STATUS_KEY, DEFAULT_MEDIA_LIMIT, GB, isOpenHttp, originOf, type PlaceKind, type SyncSettings } from '../settings.ts';
import { loadFolder, saveFolder } from '../state.ts';
import { formatBytes as smallBytes } from '../../mining/format.ts';
import { syncConsent } from './consent.ts';

type PickFolder = (options: { id: string; mode: 'readwrite' }) => Promise<FileSystemDirectoryHandle>;
type Permitted = FileSystemDirectoryHandle & { requestPermission?(o: { mode: 'readwrite' }): Promise<PermissionState> };

const picker = (): PickFolder | undefined => (globalThis as { showDirectoryPicker?: PickFolder }).showDirectoryPicker;

const formatBytes = (bytes: number): string => {
  const unit = bytes >= 1e9 ? 'gigabyte' : 'megabyte';
  return new Intl.NumberFormat(getLocale(), { style: 'unit', unit, maximumFractionDigits: bytes >= 1e8 && unit === 'megabyte' ? 0 : 1 }).format(bytes / (unit === 'gigabyte' ? 1e9 : 1e6));
};

const LIMITS = ['0', String(GB / 2), String(GB), String(5 * GB), 'all'] as const;

interface Problem {
  kind: SyncErrorKind | 'notAllowed';
  message: string;
}

export function SyncPanel({ onChanged }: { onChanged?: () => void }) {
  const t = useT();
  const [view, setView] = useState<SyncView>();
  const [open, setOpen] = useState(false);
  const [stopped, setStopped] = useState(false);
  const lastOk = useRef<number>(undefined);

  const refresh = useCallback(async () => {
    const next = await callModule<SyncView>({ type: 'datasync:view' }).catch(() => undefined);
    if (!next) return;
    setView(next);
    // Backups, notes and the rest of the section show what a round brought.
    if (lastOk.current !== undefined && next.status.okAt !== lastOk.current) onChanged?.();
    lastOk.current = next.status.okAt ?? 0;
  }, [onChanged]);

  useEffect(() => {
    void syncConsent.read();
    void refresh();
    const changed = (changes: Record<string, unknown>) => {
      if (DATA_SYNC_STATUS_KEY in changes) void refresh();
    };
    browser.storage.onChanged?.addListener(changed);
    return () => browser.storage.onChanged?.removeListener(changed);
  }, [refresh]);
  const running = view?.running;
  useEffect(() => {
    if (!running) return;
    const timer = setInterval(() => void refresh(), 700);
    return () => clearInterval(timer);
  }, [running, refresh]);

  if (!view) return null;
  return (
    <Panel title={t('sync.title')} hint={t('sync.hint')}>
      {view.place ? (
        <Synced
          view={view}
          refresh={refresh}
          onStop={() => {
            setStopped(true);
            void refresh();
          }}
        />
      ) : open ? (
        <SetUp
          onDone={() => {
            setOpen(false);
            setStopped(false);
            void refresh();
          }}
          onCancel={() => setOpen(false)}
        />
      ) : (
        <div className="data-row">
          <Button onClick={() => setOpen(true)}>{t('sync.setUp')}</Button>
          <span role="status" className="muted">
            {stopped ? t('sync.stopped') : ''}
          </span>
        </div>
      )}
    </Panel>
  );
}

function Secret({ label, hint, value, onChange, error }: { label: string; hint?: string; value: string; onChange: (v: string) => void; error?: string }) {
  const t = useT();
  return (
    <Field className="data-field" invalid={Boolean(error)}>
      <FieldLabel>{label}</FieldLabel>
      <PasswordInput value={value} onValueChange={onChange} autoComplete="off">
        <PasswordInputControl spellCheck={false} />
        <PasswordInputToggle aria-label={t('sync.showSecret')}>{(state) => (state.visible ? t('common.hide') : t('common.show'))}</PasswordInputToggle>
      </PasswordInput>
      {hint && <FieldDescription>{hint}</FieldDescription>}
      {error && <FieldError>{error}</FieldError>}
    </Field>
  );
}

function SetUp({ onDone, onCancel }: { onDone: () => void; onCancel: () => void }) {
  const t = useT();
  // W84 (PLAT-05): the app and the browser on one computer; only for the first profile, which is the same person in both.
  const app: PlaceKind[] = canReachApp() && knownProfile() === MAIN_PROFILE ? ['app'] : [];
  const kinds: PlaceKind[] = [...(onDesktop ? app : []), ...(picker() ? (['folder'] as const) : []), 'webdav', 'server', ...(onDesktop ? [] : app)];
  const [kind, setKind] = useState<PlaceKind>(kinds[0]!);
  const [url, setUrl] = useState('');
  const [user, setUser] = useState('');
  const [secret, setSecret] = useState('');
  const [name, setName] = useState(() => t('sync.deviceDefault', deviceParts(navigator.userAgent)));
  const [encrypt, setEncrypt] = useState(false);
  const [phrase, setPhrase] = useState('');
  const [again, setAgain] = useState('');
  const [found, setFound] = useState<{ look: PlaceLook; settings: SyncSettings }>();
  const [busy, setBusy] = useState(false);
  const [tried, setTried] = useState(false);
  const [problem, setProblem] = useState<Problem>();
  const address = cleanUrl(url);

  const change = <T,>(set: (v: T) => void) => (v: T) => {
    set(v);
    setProblem(undefined);
    setTried(false);
  };
  const run = async (work: () => Promise<void>) => {
    setBusy(true);
    setProblem(undefined);
    try {
      await work();
    } catch (e) {
      setProblem({ kind: errorKind(e), message: (e instanceof Error ? e.message : String(e)).replace(/^\[\w+\] /, '') });
    } finally {
      setBusy(false);
    }
  };
  const look = async (settings: SyncSettings) => {
    setFound({ settings, look: await callModule<PlaceLook>({ type: 'datasync:look', settings }) });
  };

  const connect = () => {
    if (kind === 'folder') {
      void run(async () => {
        const handle = await picker()!({ id: 'mitaii-sync', mode: 'readwrite' }).catch((e: DOMException) => {
          if (e.name === 'AbortError') return undefined; // the learner closed the window
          throw e;
        });
        if (!handle) return;
        await saveFolder(handle);
        await look({ kind, url: handle.name, name: '', mediaLimit: DEFAULT_MEDIA_LIMIT });
      });
      return;
    }
    if (kind === 'app') {
      const allowed = browser.permissions.request({ ...APP_PERMISSION, ...syncConsent.missing() } as Parameters<typeof browser.permissions.request>[0]);
      void run(async () => {
        const granted = await allowed.catch(() => browser.permissions.contains(APP_PERMISSION as Parameters<typeof browser.permissions.contains>[0]).catch(() => false)); // as below
        if (!granted) return setProblem({ kind: 'notAllowed', message: '' });
        await look({ kind, url: 'app', name: '', mediaLimit: DEFAULT_MEDIA_LIMIT });
      });
      return;
    }
    setTried(true);
    if (!address) return;
    // The browser asks in the click itself, before anything else is awaited.
    const allowed = browser.permissions.request({ origins: [originOf(address)], ...syncConsent.missing() } as Parameters<typeof browser.permissions.request>[0]);
    void run(async () => {
      // Asked for before and given: a browser that wants to ask only in a click has nothing to ask.
      const granted = await allowed.catch(() => browser.permissions.contains({ origins: [originOf(address)] }).catch(() => false));
      if (!granted) return setProblem({ kind: 'notAllowed', message: '' });
      await look({ kind, url: address, name: '', mediaLimit: DEFAULT_MEDIA_LIMIT, ...(kind === 'webdav' ? { user, password: secret } : { token: secret.trim() }) });
    });
  };

  const isNew = found && !found.look.exists;
  const short = isNew && encrypt && phrase.length < MIN_PASSPHRASE;
  const differs = isNew && encrypt && !short && phrase !== again;
  const start = () => {
    setTried(true);
    if (!found || short || differs || (found.look.encrypted && !phrase)) return;
    void run(async () => {
      await callModule({ type: 'datasync:start', settings: { ...found.settings, name: name.trim() }, ...((found.look.encrypted || (isNew && encrypt)) && { passphrase: phrase }) });
      onDone();
    });
  };

  const status = (
    <div className="data-status" aria-live="polite">
      {busy && <p className="muted">{t('sync.connecting')}</p>}
      {problem && (
        <p className="data-error" role="alert">
          {problem.kind === 'notAllowed' ? t('sync.notAllowed') : t(`sync.error.${problem.kind}`, { message: problem.message })}
        </p>
      )}
    </div>
  );

  if (found)
    return (
      <div className="data-setup">
        <p className="data-rule" role="status">
          {t(isNew ? 'sync.foundNew' : found.look.encrypted ? 'sync.foundEncrypted' : 'sync.foundPlain')}
        </p>
        <Field className="data-field">
          <FieldLabel>{t('sync.deviceName')}</FieldLabel>
          <Input value={name} onValueChange={setName} maxLength={60} />
          <FieldDescription>{t('sync.deviceNameHint')}</FieldDescription>
        </Field>
        {isNew && kind !== 'app' && <SettingSwitch label={t('sync.encrypt')} description={t('sync.encryptHint')} checked={encrypt} onChange={setEncrypt} />}
        {((isNew && encrypt) || found.look.encrypted) && (
          <Secret label={t('sync.passphrase')} value={phrase} onChange={change(setPhrase)} hint={isNew ? t('sync.passphraseLost') : undefined} error={tried && short ? t('sync.passphraseShort', { count: MIN_PASSPHRASE }) : undefined} />
        )}
        {isNew && encrypt && <Secret label={t('sync.passphraseAgain')} value={again} onChange={change(setAgain)} error={tried && differs ? t('sync.passphraseDiffers') : undefined} />}
        {status}
        <div className="data-row">
          <Button data-variant="solid" disabled={busy} onClick={start}>
            {t('sync.start')}
          </Button>
          <Button data-variant="ghost" disabled={busy} onClick={onCancel}>
            {t('sync.cancel')}
          </Button>
        </div>
      </div>
    );

  return (
    <div className="data-setup">
      <Choice label={t('sync.kind')} value={kind} options={kinds.map((k) => ({ value: k, label: t(`sync.kind.${k}`) }))} onChange={change(setKind)} disabled={busy} />
      <p className="section-note">{t(`sync.kindHint.${kind}`)}</p>
      {!picker() && kind !== 'app' && <p className="section-note">{t('sync.noFolder')}</p>}
      {kind !== 'folder' && kind !== 'app' && (
        <>
          <Field className="data-field" invalid={tried && !address}>
            <FieldLabel>{t('sync.url')}</FieldLabel>
            <Input value={url} onValueChange={change(setUrl)} inputMode="url" spellCheck={false} autoComplete="off" placeholder={kind === 'server' ? 'http://127.0.0.1:8484' : 'https://cloud.example.org/remote.php/dav/files/me'} />
            {tried && !address && <FieldError>{t('sync.badUrl')}</FieldError>}
          </Field>
          {address && isOpenHttp(address) && <p className="section-note">{t('sync.openHttp')}</p>}
          {kind === 'webdav' && (
            <Field className="data-field">
              <FieldLabel>{t('sync.user')}</FieldLabel>
              <Input value={user} onValueChange={change(setUser)} spellCheck={false} autoComplete="off" />
            </Field>
          )}
          <Secret label={t(kind === 'webdav' ? 'sync.password' : 'sync.token')} hint={t(kind === 'webdav' ? 'sync.passwordHint' : 'sync.tokenHint')} value={secret} onChange={change(setSecret)} />
        </>
      )}
      {status}
      <div className="data-row">
        <Button data-variant="solid" disabled={busy} onClick={connect}>
          {t(kind === 'folder' ? 'sync.chooseFolder' : 'sync.connect')}
        </Button>
        <Button data-variant="ghost" disabled={busy} onClick={onCancel}>
          {t('sync.cancel')}
        </Button>
      </div>
    </div>
  );
}

function Synced({ view, refresh, onStop }: { view: SyncView; refresh: () => Promise<void>; onStop: () => void }) {
  const t = useT();
  const [phrase, setPhrase] = useState('');
  const place = view.place!;
  const { status, step } = view;
  const act = (message: Parameters<typeof callModule>[0]) => {
    const work = callModule(message);
    // Drawn as running at once; the round itself answers when it is over.
    setTimeout(() => void refresh(), 60);
    return work.catch(() => undefined).then(refresh);
  };
  const allowFolder = () =>
    void loadFolder()
      .then((handle) => (handle as Permitted | undefined)?.requestPermission?.({ mode: 'readwrite' }))
      .then((state) => (state === 'granted' ? act({ type: 'datasync:now' }) : undefined));
  const others = (status.devices ?? []).filter((d) => d.id);
  const mediaValue = place.mediaLimit === null ? 'all' : String(place.mediaLimit);

  return (
    <>
      <p className="data-rule">
        {t(`sync.with.${place.kind}`, { place: place.url.replace(/^https?:\/\//, '') })}
        {status.encrypted && ` ${t('sync.encrypted')}`}. {status.okAt ? t('sync.last', { when: formatWhen(status.okAt) }) : t('sync.never')}
      </p>
      <div className="data-status" aria-live="polite">
        {view.running && <p className="muted">{step ? t(`sync.step.${step.step}`, { done: step.done ?? 0, of: step.of ?? 0 }) : t('sync.step.looking')}</p>}
        {!view.running && status.error && (
          <p className="data-error" role="alert">
            {t(`sync.error.${status.error.kind}`, { message: status.error.message })}
          </p>
        )}
        {!view.running && status.waiting !== undefined && <p>{t('sync.waiting', { name: status.waiting })}</p>}
        {!view.running && Boolean(status.unreadable) && <p>{t('sync.unreadable')}</p>}
      </div>
      {status.hold ? (
        <div className="data-setup" role="group" aria-label={t('sync.title')}>
          <p className="data-rule" role="alert">
            {t(`sync.hold.${status.hold.why}`)}
          </p>
          {(['merge', 'replace'] as const).map((mode) => (
            <div key={mode} className="data-field">
              <Button aria-describedby={`sync-hold-${mode}`} disabled={view.running} onClick={() => void act({ type: 'datasync:choose', mode })}>
                {t(`sync.hold.${mode}`)}
              </Button>
              <span id={`sync-hold-${mode}`} className="section-note">
                {t(`sync.hold.${mode}Hint`)}
              </span>
            </div>
          ))}
        </div>
      ) : (
        <>
          {status.error?.kind === 'passphrase' && <Secret label={t('sync.passphrase')} value={phrase} onChange={setPhrase} />}
          <div className="data-row">
            {status.error?.kind === 'permission' && place.kind === 'folder' ? (
              <Button onClick={allowFolder}>{t('sync.allowFolder')}</Button>
            ) : (
              <Button disabled={view.running} onClick={() => void act({ type: 'datasync:now', ...(phrase && { passphrase: phrase }) })}>
                {t('sync.now')}
              </Button>
            )}
          </div>
          <Choice
            label={t('sync.media')}
            value={LIMITS.includes(mediaValue as (typeof LIMITS)[number]) ? mediaValue : LIMITS[2]}
            options={LIMITS.map((v) => ({ value: v as string, label: v === '0' ? t('sync.media.none') : v === 'all' ? t('sync.media.all') : t('sync.media.upTo', { size: formatBytes(Number(v)) }) }))}
            onChange={(v) => void act({ type: 'datasync:media', limit: v === 'all' ? null : Number(v) })}
          />
          <p className="section-note">
            {t('sync.mediaHint')} {Boolean(status.files?.bytes) && t('sync.mediaUsed', { size: (status.files!.bytes < 1e6 ? smallBytes : formatBytes)(status.files!.bytes) })} {Boolean(status.files?.wanted) && t('sync.mediaWanted', { count: status.files!.wanted })}
          </p>
          {status.files?.full && <p className="data-rule">{t('sync.mediaFull')}</p>}
          {others.length > 1 && (
            <section aria-label={t('sync.devices')}>
              <h4>{t('sync.devices')}</h4>
              <ul className="data-list">
                {others.map((d) => (
                  <li key={d.id}>
                    <span>
                      {t('sync.device', { name: d.name || '…', when: formatWhen(d.at) })}
                      {d.id === status.device && <span className="muted"> ({t('sync.thisDevice')})</span>}
                    </span>
                  </li>
                ))}
              </ul>
            </section>
          )}
        </>
      )}
      <div className="data-row">
        <Button data-variant="ghost" disabled={view.running} onClick={() => void act({ type: 'datasync:leave' }).then(() => (place.kind === 'app' ? browser.permissions.remove(APP_PERMISSION as Parameters<typeof browser.permissions.remove>[0]).catch(() => false) : undefined)).then(onStop)}>
          {t('sync.stop')}
        </Button>
      </div>
    </>
  );
}
