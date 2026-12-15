/**
 * Parts of a voice's row in Settings → Computer voices (lib/tts/VoicesSettings.tsx): the use terms a
 * voice asks the learner to accept before it downloads (lib/tts/terms.ts), and "About this voice"
 * with where it comes from and its full credit (a licence requirement: catalog `credit`, `creditLinks`).
 */
import { Checkbox, CheckboxIndicator } from '@ui-sdk/react/checkbox';
import { Collapsible, CollapsiblePanel, CollapsibleTrigger } from '@ui-sdk/react/collapsible';
import { useT } from '../i18n/react.tsx';
import type { VoiceEngine } from './catalog.ts';
import type { VoiceStatus } from './handler.ts';
import { termsText } from './terms.ts';
import './voices.css';

type HintKey = 'voiceRow.hint.piperEspeak' | 'voiceRow.hint.piperPinyin' | 'voiceRow.hint.kokoro' | 'voiceRow.hint.piperJapanese' | 'voiceRow.hint.supertonic';

/** One line on what each kind of voice is like, to choose between them. */
export const VOICE_HINTS: Record<VoiceEngine, HintKey> = {
  'piper-espeak': 'voiceRow.hint.piperEspeak',
  'piper-pinyin': 'voiceRow.hint.piperPinyin',
  kokoro: 'voiceRow.hint.kokoro',
  'piper-japanese': 'voiceRow.hint.piperJapanese',
  supertonic: 'voiceRow.hint.supertonic',
};

/** The terms of a voice, in plain words, with the "I accept" the download waits for. */
export function VoiceTermsBox({ voice, language, accepted, onAccept }: { voice: VoiceStatus; language: string; accepted: boolean; onAccept: (accepted: boolean) => void }) {
  const t = useT();
  if (!voice.terms) return null;
  const text = termsText(voice.terms);
  return (
    <div className="voice-terms" role="group" aria-label={t('voiceTerms.title', { name: voice.name })}>
      <p>{text.summary}</p>
      {text.points.length > 0 && (
        <Collapsible className="voice-more">
          <CollapsibleTrigger aria-label={t('voiceRow.termsPointsLabel', { count: String(text.points.length), name: voice.name, language })}>{t('voiceRow.termsPoints', { count: String(text.points.length) })}</CollapsibleTrigger>
          {/* Mounted while closed: the restrictions stay in the page for find-in-page and agents. */}
          <CollapsiblePanel keepMounted>
            <ul>
              {text.points.map((point) => (
                <li key={point}>{point}</li>
              ))}
            </ul>
          </CollapsiblePanel>
        </Collapsible>
      )}
      <p>
        <a href={voice.licence.url} target="_blank" rel="noreferrer">
          {t('voiceTerms.full', { licence: voice.licence.name })}
        </a>
      </p>
      <label data-slot="label" className="voice-accept">
        <Checkbox checked={accepted} onCheckedChange={(on) => onAccept(on === true)} aria-label={t('voiceTerms.acceptLabel', { name: voice.name })}>
          <CheckboxIndicator aria-hidden="true">✓</CheckboxIndicator>
        </Checkbox>
        {t('voiceTerms.accept')}
      </label>
    </div>
  );
}

/** "About this voice": where it comes from and, for a voice that asks for attribution, its full credit. */
export function VoiceAbout({ voice, language }: { voice: VoiceStatus; language: string }) {
  const t = useT();
  return (
    <Collapsible className="voice-more">
      <CollapsibleTrigger aria-label={t('voiceRow.aboutLabel', { name: voice.name, language })}>{t('voiceRow.about')}</CollapsibleTrigger>
      <CollapsiblePanel keepMounted>
        <p>
          <a href={voice.source.url} target="_blank" rel="noreferrer">
            {t('voiceRow.source', { source: voice.source.name })}
          </a>
        </p>
        {voice.credit && <p>{t('voiceChoice.credit', { credit: voice.credit })}</p>}
        {voice.creditLinks?.length ? (
          <ul aria-label={t('voiceRow.creditLinks')}>
            {voice.creditLinks.map((link) => (
              <li key={link.url}>
                <a href={link.url} target="_blank" rel="noreferrer">
                  {link.name}
                </a>
              </li>
            ))}
          </ul>
        ) : null}
      </CollapsiblePanel>
    </Collapsible>
  );
}
