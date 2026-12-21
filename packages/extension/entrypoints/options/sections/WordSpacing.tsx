/**
 * W57 (LANG-54, storage key `overlayWords`): thin spaces between Japanese and Chinese words in the
 * subtitle line, the reader and the manga text layer. "Fade as you learn" (the default) narrows them
 * as more of a line's words are known; the text itself never changes.
 */
import { Field, FieldDescription, FieldLabel } from '@ui-sdk/react/field';
import { Radio, RadioGroup, RadioIndicator } from '@ui-sdk/react/radio';
import { useEffect, useState } from 'react';
import { t } from '../../../lib/i18n/index.ts';
import { useT } from '../../../lib/i18n/react.tsx';
import { normalizeSpacing, SPACING_MODES } from '../../../lib/lang-details/spacing.ts';
import { loadOverlayWords, saveOverlayWords, type OverlayWordSettings } from '../../../lib/overlay/settings.ts';

export function WordSpacingSetting() {
  useT();
  const [s, setS] = useState<OverlayWordSettings>();
  useEffect(() => void loadOverlayWords().then(setS), []);
  if (!s) return null;
  return (
    <Field className="setting-row" data-setting="word-spacing">
      <div>
        <FieldLabel>{t('depth.spacing')}</FieldLabel>
        <FieldDescription>{t('depth.spacingHint')}</FieldDescription>
      </div>
      <RadioGroup value={s.wordSpacing} onValueChange={(v) => void saveOverlayWords({ wordSpacing: normalizeSpacing(v) }).then(setS)} aria-label={t('depth.spacing')} className="radio-row">
        {SPACING_MODES.map((mode) => (
          <label key={mode} data-slot="label">
            <Radio value={mode}>
              <RadioIndicator />
            </Radio>
            {t(`depth.spacing.${mode}`)}
          </label>
        ))}
      </RadioGroup>
    </Field>
  );
}
