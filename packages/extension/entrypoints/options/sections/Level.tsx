/**
 * Settings → What you know: the ways to tell mitaii which words are known already, for any of the
 * learner's languages: the vocabulary check (on the welcome page), a level (ONB-11) and a pasted
 * text (ONB-08).
 */
import { Button } from '@ui-sdk/react/button';
import { Field, FieldDescription, FieldLabel } from '@ui-sdk/react/field';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@ui-sdk/react/select';
import { useEffect, useState } from 'react';
import { languageName } from '../../../lib/i18n/format.ts';
import { t } from '../../../lib/i18n/index.ts';
import { useT } from '../../../lib/i18n/react.tsx';
import { LevelPreset, PasteText } from '../../../lib/onboarding/KnownWords.tsx';
import { LANGUAGES, loadSettings } from '../../../lib/protocol.ts';

export function LevelSection() {
  useT();
  const [lang, setLang] = useState<string>();
  useEffect(() => void loadSettings().then((s) => setLang(s.targetLang)), []);
  if (!lang) return null;
  return (
    <div className="known-words">
      <p className="section-note">{t('setup.known.intro')}</p>
      <div className="setting-list">
        <Field className="setting-row">
          <div>
            <FieldLabel>{t('setup.known.language')}</FieldLabel>
            <FieldDescription>{t('setup.known.languageHint')}</FieldDescription>
          </div>
          <Select value={lang} onValueChange={(v) => v && setLang(String(v))}>
            <SelectTrigger aria-label={t('setup.known.language')}>
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {LANGUAGES.map((l) => (
                <SelectItem key={l.code} value={l.code}>
                  {languageName(l.code)}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </Field>
      </div>
      <section className="seed-panel" aria-labelledby="known-check-title">
        <h3 id="known-check-title">{t('setup.known.checkTitle')}</h3>
        <p className="section-note">{t('setup.known.checkHint')}</p>
        <div className="actions">
          <Button render={<a href={`/onboarding.html?step=check&lang=${encodeURIComponent(lang)}`} target="_blank" rel="noopener" />}>{t('setup.known.checkOpen')}</Button>
        </div>
      </section>
      <LevelPreset lang={lang} />
      <PasteText lang={lang} />
    </div>
  );
}
