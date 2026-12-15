/**
 * LANG-53 (storage key `overlayWords`): Mandarin tones in the subtitle line. Colouring each
 * character by its tone is off by default; showing pinyin as it is said (tone sandhi: 你好 ní hǎo,
 * 不是 bú shì, 一个 yí ge) is on. Neither changes the dictionary entry in the word panel.
 */
import { Field, FieldDescription, FieldLabel } from '@ui-sdk/react/field';
import { Switch, SwitchThumb } from '@ui-sdk/react/switch';
import { useEffect, useState } from 'react';
import { t } from '../../../lib/i18n/index.ts';
import { useT } from '../../../lib/i18n/react.tsx';
import { loadOverlayWords, saveOverlayWords, type OverlayWordSettings } from '../../../lib/overlay/settings.ts';

function ToneToggle({ label, description, checked, onChange }: { label: string; description: string; checked: boolean; onChange: (v: boolean) => void }) {
  return (
    <Field className="setting-row">
      <div>
        <FieldLabel>{label}</FieldLabel>
        <FieldDescription>{description}</FieldDescription>
      </div>
      <Switch checked={checked} onCheckedChange={onChange}>
        <SwitchThumb />
      </Switch>
    </Field>
  );
}

export function ChineseTonesSetting() {
  useT();
  const [s, setS] = useState<OverlayWordSettings>();
  useEffect(() => void loadOverlayWords().then(setS), []);
  if (!s) return null;
  const save = (patch: Partial<OverlayWordSettings>) => void saveOverlayWords(patch).then(setS);
  return (
    <>
      <ToneToggle label={t('langDetails.toneColours')} description={t('langDetails.toneColoursHint')} checked={s.toneColours} onChange={(toneColours) => save({ toneColours })} />
      <ToneToggle label={t('langDetails.toneChanges')} description={t('langDetails.toneChangesHint')} checked={s.toneChanges} onChange={(toneChanges) => save({ toneChanges })} />
    </>
  );
}
