/** DATA-12 (W74): the people on this computer, at the end of Settings → Your data. With one person it is one button. */
import { Button } from '@ui-sdk/react/button';
import { Field, FieldDescription, FieldLabel } from '@ui-sdk/react/field';
import { Input } from '@ui-sdk/react/input';
import { useEffect, useState } from 'react';
import { useT } from '../../i18n/react.tsx';
import { callModule } from '../../modules/types.ts';
import { ConfirmButton, Panel, TaskStatus, useTask } from '../../portability/ui/common.tsx';
import type { ProfileList } from '../names.ts';

export function ProfilesPanel() {
  const t = useT();
  const task = useTask();
  const [people, setPeople] = useState<ProfileList>();
  const [adding, setAdding] = useState(false);
  const [name, setName] = useState('');
  const [own, setOwn] = useState('');
  const ask = (message: Parameters<typeof callModule>[0]) => void task.run(async () => callModule<ProfileList | null>(message)).then((next) => next?.list && setPeople(next));
  useEffect(() => {
    void callModule<ProfileList>({ type: 'profiles:list' }).then((next) => next?.list && setPeople(next), () => {});
  }, []);
  if (!people) return null;

  const nameOf = (p: ProfileList['list'][number]) => p.name || t('profiles.first');
  const mine = people.list.find((p) => p.id === people.active);
  return (
    <Panel title={t('profiles.title')} hint={t('profiles.hint')}>
      {people.list.length > 1 && (
        <ul className="data-list" aria-label={t('profiles.title')}>
          {people.list.map((p) => (
            <li key={p.id || 'first'}>
              <span>
                {nameOf(p)}
                {p.id === people.active && <span className="muted"> ({t('profiles.now')})</span>}
              </span>
              {p.id !== people.active && (
                <span className="data-actions">
                  <Button disabled={task.busy} aria-label={t('profiles.switchTo', { name: nameOf(p) })} onClick={() => ask({ type: 'profiles:switch', id: p.id })}>
                    {t('profiles.switch')}
                  </Button>
                  {p.id && (
                    <ConfirmButton
                      label={t('profiles.delete')}
                      name={t('profiles.deleteName', { name: nameOf(p) })}
                      disabled={task.busy}
                      title={t('profiles.deleteTitle', { name: nameOf(p) })}
                      body={t('profiles.deleteBody')}
                      confirmLabel={t('profiles.delete')}
                      onConfirm={() => ask({ type: 'profiles:remove', id: p.id })}
                    />
                  )}
                </span>
              )}
            </li>
          ))}
        </ul>
      )}
      {adding ? (
        <div className="data-setup">
          {!mine?.name && (
            <Field className="data-field">
              <FieldLabel>{t('profiles.own')}</FieldLabel>
              <Input value={own} onValueChange={setOwn} maxLength={40} />
            </Field>
          )}
          <Field className="data-field">
            <FieldLabel>{t('profiles.name')}</FieldLabel>
            <Input value={name} onValueChange={setName} maxLength={40} />
            <FieldDescription>{t('profiles.addHint')}</FieldDescription>
          </Field>
          <div className="data-row">
            <Button data-variant="solid" disabled={task.busy || !name.trim()} onClick={() => ask({ type: 'profiles:add', name, own })}>
              {t('profiles.addNow')}
            </Button>
            <Button data-variant="ghost" onClick={() => setAdding(false)}>
              {t('sync.cancel')}
            </Button>
          </div>
        </div>
      ) : (
        <div className="data-row">
          <Button onClick={() => setAdding(true)}>{t('profiles.add')}</Button>
        </div>
      )}
      <TaskStatus task={task} />
    </Panel>
  );
}
