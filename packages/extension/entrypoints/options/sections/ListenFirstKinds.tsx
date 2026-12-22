/**
 * W63 (SUB-79): what listen-first holds back, by kind: songs may show at once, and the translation may show
 * while its line is still only heard. Under the listen-first switch, in the settings and in the subtitle
 * manager; they do nothing while it is off, so they show only while it is on.
 */
import { Field, FieldDescription, FieldLabel } from '@ui-sdk/react/field';
import { Switch, SwitchThumb } from '@ui-sdk/react/switch';
import { useEffect, useState } from 'react';
import { browser } from 'wxt/browser';
import { useT } from '../../../lib/i18n/react.tsx';
import { DEFAULT_TOOLBOX, loadToolbox, saveToolbox, TOOLBOX_KEY, type ToolboxSettings } from '../../../lib/overlay/toolbox.ts';

export function ListenFirstKinds() {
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
  const row = (key: 'songs' | 'holdTranslation', setting: 'songsAtOnce' | 'holdTranslation') => (
    <Field className="setting-row">
      <div>
        <FieldLabel>{t(`watchMorePages.listen.${key}`)}</FieldLabel>
        <FieldDescription className="muted">{t(`watchMorePages.listen.${key}Note`)}</FieldDescription>
      </div>
      <Switch checked={settings[setting]} onCheckedChange={(on) => void saveToolbox({ [setting]: on })}>
        <SwitchThumb />
      </Switch>
    </Field>
  );
  return (
    <>
      {row('songs', 'songsAtOnce')}
      {row('holdTranslation', 'holdTranslation')}
    </>
  );
}
