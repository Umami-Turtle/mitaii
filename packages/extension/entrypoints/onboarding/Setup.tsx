/**
 * The Downloads step of the welcome page: the language's dictionary and a voice, each downloaded
 * only when the learner asks. It comes before the vocabulary check and the beginner path, which
 * need the dictionary (the check's words, the starter cards) and a voice (the primer's sounds).
 */
import { Button } from '@ui-sdk/react/button';
import { languageName } from '../../lib/i18n/format.ts';
import { t } from '../../lib/i18n/index.ts';
import { useT } from '../../lib/i18n/react.tsx';
import { VoicesSettings } from '../../lib/tts/VoicesSettings.tsx';
import { PackDownload } from './PackDownload.tsx';
import { useVoice } from './Primer.tsx';
import { StepTitle } from './StepTitle.tsx';

function VoiceSetup({ lang }: { lang: string }) {
  useT();
  const system = useVoice(lang);
  const language = languageName(lang);
  return (
    <>
      <p className="muted">{system ? t('onboarding.voiceSystem', { language }) : t('onboarding.voiceNone', { language })}</p>
      <VoicesSettings lang={lang} />
    </>
  );
}

export function Setup({ lang, onNext }: { lang: string; onNext: () => void }) {
  useT();
  return (
    <section className="panel setup" aria-labelledby="setup-title">
      <StepTitle id="setup-title">{t('onboarding.setupTitle')}</StepTitle>
      <p className="muted">{t('onboarding.setupIntro')}</p>
      <h3>{t('onboarding.setupDictionary')}</h3>
      <p className="muted">{t('onboarding.setupDictionaryNote')}</p>
      <PackDownload lang={lang} missing={t('onboarding.packMissing')} />
      <h3>{t('onboarding.setupVoice')}</h3>
      <VoiceSetup lang={lang} />
      <div className="actions">
        <Button data-variant="solid" onClick={onNext}>
          {t('onboarding.next')}
        </Button>
      </div>
    </section>
  );
}
