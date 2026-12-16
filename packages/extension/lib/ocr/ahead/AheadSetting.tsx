/**
 * Settings → Reading from the picture → "Read ahead of playback" (W39): on or off, and whether to
 * read ahead on battery power (shown only where the browser tells about the battery: Chromium).
 */
import { Field, FieldDescription, FieldLabel } from '@ui-sdk/react/field';
import { Switch, SwitchThumb } from '@ui-sdk/react/switch';
import { useEffect, useState } from 'react';
import { useT } from '../../i18n/react.tsx';
import { loadAheadSettings, updateAheadSettings, type AheadSettings } from './settings.ts';

export interface AheadSettingDeps {
  load: () => Promise<AheadSettings>;
  update: (change: Partial<AheadSettings>) => Promise<AheadSettings>;
  /** Whether this browser says when it runs on battery. */
  hasBattery: () => boolean;
}

const DEFAULT_DEPS: AheadSettingDeps = {
  load: loadAheadSettings,
  update: updateAheadSettings,
  hasBattery: () => typeof (navigator as Navigator & { getBattery?: unknown }).getBattery === 'function',
};

export function AheadSetting({ deps: given }: { deps?: Partial<AheadSettingDeps> }) {
  const t = useT();
  const [deps] = useState(() => ({ ...DEFAULT_DEPS, ...given }));
  const [settings, setSettings] = useState<AheadSettings | undefined>();

  useEffect(() => {
    void deps.load().then(setSettings);
  }, [deps]);

  if (!settings) return null;
  const change = async (c: Partial<AheadSettings>) => setSettings(await deps.update(c));
  return (
    <>
      <Field>
        <div className="setting-row">
          <FieldLabel>{t('ocrAhead.switch')}</FieldLabel>
          <Switch checked={settings.enabled} onCheckedChange={(v) => void change({ enabled: Boolean(v) })}>
            <SwitchThumb />
          </Switch>
        </div>
        <FieldDescription className="section-note">{t('ocrAhead.hint')}</FieldDescription>
      </Field>
      {settings.enabled && deps.hasBattery() && (
        <Field>
          <div className="setting-row">
            <FieldLabel>{t('ocrAhead.battery')}</FieldLabel>
            <Switch checked={settings.onBattery} onCheckedChange={(v) => void change({ onBattery: Boolean(v) })}>
              <SwitchThumb />
            </Switch>
          </div>
          <FieldDescription className="section-note">{t('ocrAhead.batteryHint')}</FieldDescription>
        </Field>
      )}
    </>
  );
}
