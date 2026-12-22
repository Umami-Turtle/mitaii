/**
 * W50: Settings → Reviews, the review day and the kinds of question: when a new review day starts
 * (SRS-29), listening questions (SRS-05), gaps by ear (SRS-06), production (SRS-07) and typed
 * answers per language (SRS-18), with the way to the memory curve, retiring and the starter deck.
 */
import { Button } from '@ui-sdk/react/button';
import { Checkbox, CheckboxGroup, CheckboxIndicator } from '@ui-sdk/react/checkbox';
import { Field, FieldDescription, FieldLabel } from '@ui-sdk/react/field';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@ui-sdk/react/select';
import { Switch, SwitchThumb } from '@ui-sdk/react/switch';
import { languageName } from '../../../lib/i18n/format.ts';
import { useT } from '../../../lib/i18n/react.tsx';
import { LANGUAGES } from '../../../lib/protocol.ts';
import type { ReviewSettings } from '../../../lib/review/settings.ts';

const HOURS = Array.from({ length: 24 }, (_, h) => h);

function Toggle({ label, hint, checked, onChange }: { label: string; hint: string; checked: boolean; onChange: (on: boolean) => void }) {
  return (
    <Field className="setting-row">
      <div className="setting-text">
        <FieldLabel>{label}</FieldLabel>
        <FieldDescription>{hint}</FieldDescription>
      </div>
      <Switch checked={checked} onCheckedChange={onChange}>
        <SwitchThumb />
      </Switch>
    </Field>
  );
}

export function ReviewKinds({ settings, save }: { settings: ReviewSettings; save: (patch: Partial<ReviewSettings>) => void }) {
  const t = useT();
  return (
    <>
      <Field className="setting-row">
        <div className="setting-text">
          <FieldLabel>{t('scheduling.settings.dayStartsAt')}</FieldLabel>
          <FieldDescription>{t('scheduling.settings.dayStartsAtHint')}</FieldDescription>
        </div>
        <Select value={String(settings.dayStartsAt)} onValueChange={(v) => v != null && save({ dayStartsAt: Number(v) })}>
          <SelectTrigger aria-label={t('scheduling.settings.dayStartsAt')}>
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {HOURS.map((h) => (
              <SelectItem key={h} value={String(h)}>
                {t('scheduling.settings.hour', { hour: h })}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </Field>
      <Toggle label={t('scheduling.settings.listening')} hint={t('scheduling.settings.listeningHint')} checked={settings.listening} onChange={(listening) => save({ listening })} />
      <Toggle label={t('scheduling.settings.audioCloze')} hint={t('scheduling.settings.audioClozeHint')} checked={settings.audioCloze} onChange={(audioCloze) => save({ audioCloze })} />
      <Toggle label={t('scheduling.settings.production')} hint={t('scheduling.settings.productionHint')} checked={settings.production} onChange={(production) => save({ production })} />
      <Toggle label={t('practice.settings.dictation')} hint={t('practice.settings.dictationHint')} checked={settings.dictation} onChange={(dictation) => save({ dictation })} />
      <Toggle label={t('practice.settings.guess')} hint={t('practice.settings.guessHint')} checked={settings.guessFirst} onChange={(guessFirst) => save({ guessFirst })} />
      <Field className="setting-row typed-langs">
        <div className="setting-text">
          <FieldLabel>{t('scheduling.settings.typed')}</FieldLabel>
          <FieldDescription>{t('scheduling.settings.typedHint')}</FieldDescription>
        </div>
        <CheckboxGroup value={settings.typedLangs} onValueChange={(typedLangs) => save({ typedLangs: [...typedLangs] })}>
          {LANGUAGES.map((l) => (
            <label data-slot="label" key={l.code} className="typed-lang">
              <Checkbox value={l.code} aria-label={t('scheduling.settings.typedLang', { language: languageName(l.code) })}>
                <CheckboxIndicator aria-hidden="true">✓</CheckboxIndicator>
              </Checkbox>
              <span aria-hidden="true">{languageName(l.code)}</span>
            </label>
          ))}
        </CheckboxGroup>
      </Field>
      <div className="setting-row">
        <Button data-variant="ghost" render={<a href="cards.html#memory" />}>
          {t('scheduling.settings.memoryLink')}
        </Button>
      </div>
    </>
  );
}
