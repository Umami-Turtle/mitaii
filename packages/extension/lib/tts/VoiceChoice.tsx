/**
 * Parts of Settings → Computer voices for languages with more than one voice (W22): the choice of
 * voice, and the use terms a voice asks the learner to accept before it downloads (lib/tts/terms.ts).
 */
import { Checkbox, CheckboxIndicator } from '@ui-sdk/react/checkbox';
import { formatFileSize } from '@ui-sdk/react/file-input';
import { Field, FieldDescription, FieldLabel } from '@ui-sdk/react/field';
import { Radio, RadioGroup, RadioIndicator } from '@ui-sdk/react/radio';
import { getLocale } from '../i18n/core.ts';
import { useT } from '../i18n/react.tsx';
import type { VoiceEngine } from './catalog.ts';
import type { VoiceStatus } from './handler.ts';
import { termsText } from './terms.ts';
import './voices.css';

/** One line on what each kind of voice is like, to choose between them. */
const HINTS: Partial<Record<VoiceEngine, 'voiceChoice.hint.kokoro' | 'voiceChoice.hint.piperJapanese' | 'voiceChoice.hint.supertonic'>> = {
  kokoro: 'voiceChoice.hint.kokoro',
  'piper-japanese': 'voiceChoice.hint.piperJapanese',
  supertonic: 'voiceChoice.hint.supertonic',
};

export function VoiceChoice({ language, voices, value, onChange }: { language: string; voices: VoiceStatus[]; value: string; onChange: (id: string) => void }) {
  const t = useT();
  return (
    <Field className="voice-choice">
      <FieldLabel>{t('voiceChoice.choose', { language })}</FieldLabel>
      <RadioGroup value={value} onValueChange={(id) => id && onChange(String(id))}>
        {voices.map((voice) => {
          const hint = voice.engine && HINTS[voice.engine];
          return (
            <Field key={voice.id}>
              <label data-slot="label">
                <Radio value={voice.id}>
                  <RadioIndicator />
                </Radio>
                {voice.preferred ? t('voiceChoice.recommended', { name: voice.name }) : voice.name}
              </label>
              <FieldDescription className="section-note">
                {[hint ? t(hint) : '', t('voiceChoice.size', { size: formatFileSize(voice.size, getLocale()), licence: voice.licence.name })].filter(Boolean).join(' ')}
                {voice.installed ? ` ${t('voiceChoice.installedHere')}` : ''}
              </FieldDescription>
            </Field>
          );
        })}
      </RadioGroup>
    </Field>
  );
}

/** The terms of a voice, in plain words, with the "I accept" the download waits for. */
export function VoiceTermsBox({ voice, accepted, onAccept }: { voice: VoiceStatus; accepted: boolean; onAccept: (accepted: boolean) => void }) {
  const t = useT();
  if (!voice.terms) return null;
  const text = termsText(voice.terms);
  return (
    <div className="voice-terms" role="group" aria-label={t('voiceTerms.title', { name: voice.name })}>
      <p className="section-note">{text.summary}</p>
      {text.points.length > 0 && (
        <ul className="section-note">
          {text.points.map((point) => (
            <li key={point}>{point}</li>
          ))}
        </ul>
      )}
      <p className="section-note">
        <a href={voice.licence.url} target="_blank" rel="noreferrer">
          {t('voiceTerms.full', { licence: voice.licence.name })}
        </a>
      </p>
      <label data-slot="label">
        <Checkbox checked={accepted} onCheckedChange={(on) => onAccept(on === true)} aria-label={t('voiceTerms.acceptLabel', { name: voice.name })}>
          <CheckboxIndicator aria-hidden="true">✓</CheckboxIndicator>
        </Checkbox>
        {t('voiceTerms.accept')}
      </label>
    </div>
  );
}

/** "Credit: …", where a voice that asks for attribution is named. */
export function VoiceCredit({ voice }: { voice: VoiceStatus }) {
  const t = useT();
  if (!voice.credit) return null;
  return (
    <div className="section-note">
      {t('voiceChoice.credit', { credit: voice.credit })}
      {voice.creditLinks?.length ? (
        <ul>
          {voice.creditLinks.map((link) => (
            <li key={link.url}>
              <a href={link.url} target="_blank" rel="noreferrer">
                {link.name}
              </a>
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}
