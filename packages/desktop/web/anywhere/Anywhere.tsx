/** DICT-15: mitaii from inside other programs: the desktop's global keys, or a command for each. */
import { invoke } from '@tauri-apps/api/core';
import { Button } from '@ui-sdk/react/button';
import { Field, FieldDescription, FieldLabel } from '@ui-sdk/react/field';
import { Switch, SwitchThumb } from '@ui-sdk/react/switch';
import { useEffect, useState } from 'react';
import { useT } from '../../../extension/lib/i18n/react.tsx';

export interface About {
  portal: boolean;
  pictures: boolean;
  on: boolean;
  lookupKey: string;
  screenKey: string;
  lookup: string;
  screen: string;
}

export function Anywhere() {
  const t = useT();
  const [about, setAbout] = useState<About>();
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string>();
  const [copied, setCopied] = useState<string>();
  const load = () => invoke<About>('anywhere_state').then(setAbout);
  useEffect(() => void load(), []);

  const change = (on: boolean) => {
    setBusy(true);
    setProblem(undefined);
    void invoke('anywhere_set', { on, texts: { lookup: t('desktop.anywhere.lookupName'), screen: t('desktop.anywhere.screenName') } })
      .catch((error: unknown) => {
        // Saying no to the desktop is an answer, not a problem.
        if (error !== 'cancelled') setProblem(t('desktop.anywhere.failed'));
      })
      .then(load)
      .finally(() => setBusy(false));
  };

  const keys = about && [
    { name: t('desktop.anywhere.lookupName'), key: about.lookupKey, command: about.lookup },
    ...(about.pictures ? [{ name: t('desktop.anywhere.screenName'), key: about.screenKey, command: about.screen }] : []),
  ];
  if (!about || !keys) return <main className="anywhere" aria-busy="true" />;
  return (
    <main className="anywhere">
      <h1>{t('desktop.anywhere.title')}</h1>
      <p className="muted">{t('desktop.anywhere.about')}</p>
      {about.pictures && <p className="muted">{t('desktop.anywhere.aboutScreen')}</p>}
      <Field className="anywhere-row">
        <div>
          <FieldLabel>{t('desktop.anywhere.key')}</FieldLabel>
          <FieldDescription>{about.portal ? t('desktop.anywhere.keyHint') : t('desktop.anywhere.noPortal')}</FieldDescription>
        </div>
        <Switch checked={about.on} disabled={busy || !about.portal} onCheckedChange={(on) => change(Boolean(on))}>
          <SwitchThumb />
        </Switch>
      </Field>
      {about.on && (
        <div role="status">
          {keys.map(({ name, key }) => (
            <p key={name}>{key ? t('desktop.anywhere.keyIs', { name, key }) : t('desktop.anywhere.keyUnset', { name })}</p>
          ))}
        </div>
      )}
      {problem && <p role="alert">{problem}</p>}
      <section aria-labelledby="command">
        <h2 id="command">{t('desktop.anywhere.command')}</h2>
        <p className="muted">{t('desktop.anywhere.commandHint')}</p>
        {keys.map(({ name, command }) => (
          <div key={name} className="command">
            <span>{name}</span>
            <code>{command}</code>
            <Button aria-label={t('desktop.anywhere.copyName', { name })} onClick={() => void navigator.clipboard.writeText(command).then(() => setCopied(name))}>
              {copied === name ? t('desktop.anywhere.copied') : t('desktop.anywhere.copy')}
            </Button>
          </div>
        ))}
      </section>
    </main>
  );
}
