/**
 * W70: two switches of the watching list, kept with the subtitle tools' settings: hard or fast lines a little
 * slower (SUB-19), and lines the learner knows hidden (SUB-09, an experiment). Both are off until chosen.
 */
import { Field, FieldDescription, FieldLabel } from '@ui-sdk/react/field';
import { Switch, SwitchThumb } from '@ui-sdk/react/switch';
import { useEffect, useState } from 'react';
import { browser } from 'wxt/browser';
import { KBD, Rich, useT } from '../../../lib/i18n/react.tsx';
import { DEFAULT_TOOLBOX, loadToolbox, saveToolbox, TOOLBOX_KEY, type ToolboxSettings } from '../../../lib/overlay/toolbox.ts';

export function ComfortWatching({ revealKey }: { revealKey: string }) {
  const t = useT();
  const [settings, setSettings] = useState<ToolboxSettings>(DEFAULT_TOOLBOX);
  useEffect(() => {
    let alive = true;
    const read = () => void loadToolbox().then((s) => alive && setSettings(s));
    read();
    const onChange = (changes: Record<string, unknown>, area: string) => {
      if (area === 'local' && TOOLBOX_KEY in changes) read();
    };
    browser.storage.onChanged.addListener(onChange);
    return () => {
      alive = false;
      browser.storage.onChanged.removeListener(onChange);
    };
  }, []);
  const row = (key: 'slowDense' | 'hideKnown') => (
    <Field className="setting-row">
      <div>
        <FieldLabel>{t(`comfortPages.${key}`)}</FieldLabel>
        <FieldDescription>{key === 'hideKnown' ? <Rich text={t('comfortPages.hideKnownHint', { key: revealKey })} tags={KBD} /> : t('comfortPages.slowDenseHint')}</FieldDescription>
      </div>
      <Switch checked={settings[key]} onCheckedChange={(on) => void saveToolbox({ [key]: on })}>
        <SwitchThumb />
      </Switch>
    </Field>
  );
  return (
    <>
      {row('slowDense')}
      {row('hideKnown')}
    </>
  );
}
