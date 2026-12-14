/**
 * "Interface language" (UX-01): a settings row the settings page places (General section). It
 * reads and writes the `interfaceLanguage` storage key itself; every open mitaii page switches
 * language when it changes.
 */
import { Field, FieldDescription, FieldLabel } from '@ui-sdk/react/field';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@ui-sdk/react/select';
import { useEffect, useState } from 'react';
import { browserLanguages, LOCALES, resolveLocale, setLocale } from './index.ts';
import { useT } from './react.tsx';
import { readInterfaceLanguage, saveInterfaceLanguage, watchInterfaceLanguage } from './setting.ts';

/** The select's value for "same as the browser": Select values cannot be empty. */
const BROWSER = 'browser';

export function LanguageSetting() {
  const t = useT();
  const [choice, setChoice] = useState<string>();
  useEffect(() => {
    let live = true;
    void readInterfaceLanguage().then(
      (code) => live && setChoice(code),
      () => live && setChoice(''),
    );
    const stop = watchInterfaceLanguage((code) => setChoice(code));
    return () => {
      live = false;
      stop();
    };
  }, []);
  if (choice === undefined) return null;

  const browserLocale = resolveLocale(undefined, browserLanguages());
  const browserName = LOCALES.find((l) => l.code === browserLocale)?.name ?? browserLocale;
  const change = (code: string) => {
    setChoice(code);
    // Switch this page at once; other pages follow the storage change.
    void setLocale(resolveLocale(code, browserLanguages()));
    void saveInterfaceLanguage(code);
  };

  return (
    <Field className="setting-row">
      <div>
        <FieldLabel>{t('i18n.setting.label')}</FieldLabel>
        <FieldDescription>{t('i18n.setting.description')}</FieldDescription>
      </div>
      <Select value={choice || BROWSER} onValueChange={(v) => v && change(v === BROWSER ? '' : String(v))}>
        <SelectTrigger aria-label={t('i18n.setting.label')}>
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          <SelectItem value={BROWSER}>{t('i18n.setting.browser', { language: browserName })}</SelectItem>
          {LOCALES.map((l) => (
            <SelectItem key={l.code} value={l.code} lang={l.code}>
              {l.name}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </Field>
  );
}
