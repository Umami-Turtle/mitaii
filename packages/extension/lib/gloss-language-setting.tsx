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
import { callModule } from './modules/types.ts';
import type { PackInfo } from './packs/types.ts';
import {
  browserGlossLanguage,
  DEFAULT_GLOSS_SETTINGS,
  GLOSS_LANGUAGES,
  GLOSS_SETTINGS_KEY,
  learnThrough,
  loadGlossSettings,
  normalizeGlossSettings,
  ownLanguage,
  updateGlossSettings,
  type GlossSettings,
} from './gloss-language.ts';

/** The select's value for "same as the browser": Select values cannot be empty. */
const BROWSER = 'browser';
const OWN = 'own';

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

/**
 * W75 (LANG-13): "Learn Japanese through": meanings and the second subtitle line for one language in another one
 * than the learner's own. Drawn only for a language whose dictionary has meanings in other languages.
 */
export function LearnThroughSetting({ lang }: { lang: string }) {
  const t = useT();
  const [settings, change] = useGlossSettings();
  const [offered, setOffered] = useState<string[]>([]);
  useEffect(() => {
    let live = true;
    setOffered([]);
    void callModule<PackInfo>({ type: 'packs:info', lang }).then((info) => live && setOffered(info?.glossesOffered ?? []), () => {});
    return () => {
      live = false;
    };
  }, [lang]);
  if (!settings) return null;
  const own = ownLanguage(settings);
  const choices = ['en', ...offered].filter((code) => code !== own && code !== lang && GLOSS_LANGUAGES.some((l) => l.code === code));
  if (!offered.some((code) => code !== lang)) return null;
  const label = t('gloss.throughLabel', { language: languageName(lang) });
  return (
    <Field className="setting-row">
      <div>
        <FieldLabel>{label}</FieldLabel>
        <FieldDescription>{t('gloss.throughDescription')}</FieldDescription>
      </div>
      <Select value={settings.through?.[lang] ?? OWN} onValueChange={(v) => v && change((s) => learnThrough(s, lang, v === OWN ? undefined : String(v)))}>
        <SelectTrigger aria-label={label}>
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          <SelectItem value={OWN}>{t('gloss.throughOwn', { language: languageName(own) })}</SelectItem>
          {choices.map((code) => (
            <SelectItem key={code} value={code}>
              {languageName(code)}
            </SelectItem>
          ))}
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
