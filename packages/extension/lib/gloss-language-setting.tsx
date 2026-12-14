/**
 * Settings controls for the learner's own language (LANG-04) and monolingual definitions
 * (DICT-12). The settings page's General section places them; they read and write the
 * `glossLanguage` storage key themselves (see `gloss-language.ts`).
 */
import { Field, FieldDescription, FieldLabel } from '@ui-sdk/react/field';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@ui-sdk/react/select';
import { Switch, SwitchThumb } from '@ui-sdk/react/switch';
import { useEffect, useState } from 'react';
import { browser } from 'wxt/browser';
import { languageName } from './i18n/format.ts';
import { useT } from './i18n/react.tsx';
import {
  browserGlossLanguage,
  DEFAULT_GLOSS_SETTINGS,
  GLOSS_LANGUAGES,
  GLOSS_SETTINGS_KEY,
  loadGlossSettings,
  normalizeGlossSettings,
  updateGlossSettings,
  type GlossSettings,
} from './gloss-language.ts';

/** The select's value for "same as the browser": Select values cannot be empty. */
const BROWSER = 'browser';

function useGlossSettings(): [GlossSettings | undefined, (change: (s: GlossSettings) => GlossSettings) => void] {
  const [settings, setSettings] = useState<GlossSettings>();
  useEffect(() => {
    let live = true;
    void loadGlossSettings().then((s) => live && setSettings(s), () => live && setSettings(DEFAULT_GLOSS_SETTINGS));
    const onChange = (changes: Record<string, { newValue?: unknown }>, area: string) => {
      if (area === 'local' && changes[GLOSS_SETTINGS_KEY]) setSettings(normalizeGlossSettings(changes[GLOSS_SETTINGS_KEY].newValue as Partial<GlossSettings>));
    };
    browser.storage.onChanged?.addListener(onChange);
    return () => {
      live = false;
      browser.storage.onChanged?.removeListener(onChange);
    };
  }, []);
  return [
    settings,
    (change) => {
      setSettings((current) => (current ? change(current) : current));
      void updateGlossSettings(change);
    },
  ];
}

/** "Your language": the language meanings are shown in. */
export function GlossLanguageSetting() {
  const t = useT();
  const [settings, change] = useGlossSettings();
  if (!settings) return null;
  const browserName = languageName(browserGlossLanguage());
  return (
    <Field className="setting-row">
      <div>
        <FieldLabel>{t('gloss.label')}</FieldLabel>
        <FieldDescription>{t('gloss.description')}</FieldDescription>
      </div>
      <Select value={settings.lang || BROWSER} onValueChange={(v) => v && change((s) => ({ ...s, lang: v === BROWSER ? '' : String(v) }))}>
        <SelectTrigger aria-label={t('gloss.label')}>
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          <SelectItem value={BROWSER}>{t('gloss.browserDefault', { language: browserName })}</SelectItem>
          {GLOSS_LANGUAGES.map((l) => {
            const name = languageName(l.code);
            return (
              <SelectItem key={l.code} value={l.code}>
                {name === l.native ? (
                  name
                ) : (
                  <>
                    {name} (<span lang={l.code}>{l.native}</span>)
                  </>
                )}
              </SelectItem>
            );
          })}
        </SelectContent>
      </Select>
    </Field>
  );
}

/** "Definitions in the language you are learning": off by default, never forced. */
export function MonolingualSetting() {
  const t = useT();
  const [settings, change] = useGlossSettings();
  if (!settings) return null;
  return (
    <Field className="setting-row">
      <div>
        <FieldLabel>{t('gloss.monolingualLabel')}</FieldLabel>
        <FieldDescription>{t('gloss.monolingualDescription')}</FieldDescription>
      </div>
      <Switch checked={settings.monolingual} onCheckedChange={(monolingual) => change((s) => ({ ...s, monolingual }))}>
        <SwitchThumb />
      </Switch>
    </Field>
  );
}
