/**
 * W63: the learner's own OpenSubtitles account and the downloads left today (ACQ-25), and the credits some
 * sources ask for (LEGAL-05).
 */
import { Button } from '@ui-sdk/react/button';
import { Field, FieldDescription, FieldLabel } from '@ui-sdk/react/field';
import { Input } from '@ui-sdk/react/input';
import { useEffect, useState } from 'react';
import { browser } from 'wxt/browser';
import { useT } from '../../lib/i18n/react.tsx';
import { callModule } from '../../lib/modules/types.ts';
import { ACCOUNT_KEY, LEFT_KEY, leftNow, signedIn, type Account, type DownloadsLeft } from '../../lib/sources/account.ts';
import { PROVIDERS } from '../../lib/sources/providers.ts';
import { clockTime } from '../../lib/sources/reset-time.ts';
import { originsFor } from '../../lib/sources/search.ts';

/** The account and the count, followed live: a download or a sign-in elsewhere changes them. */
function useAccount(): { account?: Account; left?: DownloadsLeft } {
  const [state, setState] = useState<{ account?: Account; left?: DownloadsLeft }>({});
  useEffect(() => {
    const read = () => void browser.storage.local.get([ACCOUNT_KEY, LEFT_KEY]).then((r) => setState({ account: r[ACCOUNT_KEY] as Account | undefined, left: r[LEFT_KEY] as DownloadsLeft | undefined }));
    read();
    const onChange = (changes: Record<string, unknown>, area: string) => {
      if (area === 'local' && (ACCOUNT_KEY in changes || LEFT_KEY in changes)) read();
    };
    browser.storage.onChanged.addListener(onChange);
    return () => browser.storage.onChanged.removeListener(onChange);
  }, []);
  return state;
}

/** "3 OpenSubtitles downloads left; new ones: 02:00." Nothing before the first download of the day. */
export function DownloadsLeftNote() {
  const t = useT();
  const { account, left } = useAccount();
  const now = leftNow(left, account);
  if (!now) return null;
  const time = now.resetAt && clockTime(now.resetAt);
  const text = now.left > 0 ? (time ? t('watchMorePages.os.leftUntil', { count: now.left, time }) : t('watchMorePages.os.left', { count: now.left })) : time ? t('watchMorePages.os.usedUpUntil', { time }) : t('watchMorePages.os.usedUp');
  return (
    <p className="muted downloads-left" role="status">
      {text}
      {now.left <= 0 && !now.account ? ` ${t('watchMorePages.os.moreWithAccount')}` : ''}
    </p>
  );
}

/** The credits of the sources whose results are listed, in the words they ask for. */
export function SourceCredits({ providers }: { providers: string[] }) {
  const credits = PROVIDERS.filter((p) => p.credit && providers.includes(p.id)).map((p) => p.credit!);
  if (!credits.length) return null;
  return (
    <p className="muted source-credit">
      {credits.map((c) => (
        <a key={c.url} href={c.url} target="_blank" rel="noreferrer" lang={c.lang}>
          {c.text}
        </a>
      ))}
    </p>
  );
}

export function OpenSubtitlesAccount() {
  const t = useT();
  const { account } = useAccount();
  const [name, setName] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const here = signedIn(account);
  useEffect(() => {
    if (account && !here) setName((n) => n || account.name);
  }, [account, here]);

  const signIn = async (allowed: Promise<boolean>) => {
    setError('');
    setBusy(true);
    try {
      if (!(await allowed)) return setError(t('watchMorePages.os.notAllowed'));
      await callModule({ type: 'sources:signIn', name, password });
      setPassword('');
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  if (here) {
    return (
      <div className="os-account" role="group" aria-label={t('watchMorePages.os.heading')}>
        <p className="os-account-title">{t('watchMorePages.os.heading')}</p>
        <p>{t('watchMorePages.os.signedIn', { name: account.name, count: account.allowed })}</p>
        <Button onClick={() => void callModule({ type: 'sources:signOut' }).catch(() => {})}>{t('watchMorePages.os.signOut')}</Button>
      </div>
    );
  }
  return (
    <form
      className="os-account"
      aria-label={t('watchMorePages.os.heading')}
      onSubmit={(e) => {
        e.preventDefault();
        // Asked for straight from the click: Firefox shows the prompt only then.
        void signIn(browser.permissions.request({ origins: originsFor(PROVIDERS.filter((p) => p.id === 'opensubtitles')) }));
      }}
    >
      <p className="os-account-title">{t('watchMorePages.os.heading')}</p>
      <p className="muted">{account ? t('watchMorePages.os.expired') : t('watchMorePages.os.why')}</p>
      <Field>
        <FieldLabel>{t('watchMorePages.os.name')}</FieldLabel>
        <Input autoComplete="username" value={name} onChange={(e) => setName(e.currentTarget.value)} />
      </Field>
      <Field>
        <FieldLabel>{t('watchMorePages.os.passwordLabel')}</FieldLabel>
        <Input type="password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.currentTarget.value)} />
        <FieldDescription>{t('watchMorePages.os.password')}</FieldDescription>
      </Field>
      <div className="row-buttons">
        <Button type="submit" disabled={busy || !name.trim() || !password}>
          {busy ? t('watchMorePages.os.signingIn') : t('watchMorePages.os.signIn')}
        </Button>
        {!account && (
          <a href="https://www.opensubtitles.com/en/users/sign_up" target="_blank" rel="noreferrer">
            {t('watchMorePages.os.create')}
          </a>
        )}
      </div>
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
    </form>
  );
}
