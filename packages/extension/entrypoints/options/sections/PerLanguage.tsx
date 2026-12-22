/**
 * UX-11: the settings that can differ between languages, with a switcher that picks which language
 * they are set for ("All languages" edits the value every language without its own uses). Values
 * live in `watching.languages` (lib/per-language.ts); the overlay applies them for its line's language.
 */
import { Button } from '@ui-sdk/react/button';
import { Field, FieldDescription, FieldLabel } from '@ui-sdk/react/field';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@ui-sdk/react/select';
import { Switch, SwitchThumb } from '@ui-sdk/react/switch';
import { useState, type ReactNode } from 'react';
import { formatList, languageName } from '../../../lib/i18n/format.ts';
import { t } from '../../../lib/i18n/index.ts';
import { useT } from '../../../lib/i18n/react.tsx';
import { ChineseTonesSetting, WordMarksSetting } from './ChineseTones.tsx'; // W62
import { appliesTo, clearLanguage, languagesWithOwnValues, languageValues, setLanguageValue, valueFor, type PerLanguageKey } from '../../../lib/per-language.ts';
import { LearnThroughSetting } from '../../../lib/gloss-language-setting.tsx'; // W75 (LANG-13)
import { LanguageLook } from './LanguageLook.tsx'; // W70 (UX-13)
import { LANGUAGES } from '../../../lib/protocol.ts';
import type { ModeSettings, WatchSettings } from '../../../lib/watching.ts';
import { writesWithoutSpaces } from '../../../lib/lang-details/spacing.ts'; // W57 (LANG-54)
import { WordSpacingSetting } from './WordSpacing.tsx'; // W57 (LANG-54)

const ALL = 'all';

function Toggle({ label, description, checked, onChange }: { label: string; description: string; checked: boolean; onChange: (v: boolean) => void }) {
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

export interface PerLanguageProps {
  w: WatchSettings;
  change: (c: (w: WatchSettings) => WatchSettings) => void;
  /** Changes a mode setting for all languages (kept as the learner's override of the mode). */
  setMode: <K extends keyof ModeSettings>(key: K, value: ModeSettings[K]) => void;
  /** The Chinese reading choice, shown under the readings switch (Chinese only). */
  chineseReading: ReactNode;
  /** Chinese tone settings (Chinese only). */
  chineseTones: ReactNode;
}

export function PerLanguageSettings({ w, change, setMode, chineseReading, chineseTones }: PerLanguageProps) {
  useT();
  const [scope, setScope] = useState<string>(ALL);
  const lang = scope === ALL ? undefined : scope;
  const own = lang ? languageValues(w)[lang] : undefined;
  const others = languagesWithOwnValues(w);
  const set = (key: PerLanguageKey, value: boolean) => {
    if (lang) return change((cur) => setLanguageValue(cur, lang, key, value));
    if (key === 'gender') return change((cur) => ({ ...cur, colours: { ...cur.colours, gender: value } }));
    setMode(key, value);
  };
  const row = (key: PerLanguageKey, label: string, description: string) =>
    appliesTo(key, lang) && <Toggle key={key} label={label} description={description} checked={valueFor(w, key, lang)} onChange={(v) => set(key, v)} />;
  const chinese = !lang || lang === 'zh';

  return (
    <div className="setting-list per-language">
      <Field className="setting-row">
        <div>
          <FieldLabel>{t('setup.perLang.scope')}</FieldLabel>
          <FieldDescription>{t('setup.perLang.scopeHint')}</FieldDescription>
        </div>
        <Select value={scope} onValueChange={(v) => v && setScope(String(v))}>
          <SelectTrigger aria-label={t('setup.perLang.scope')}>
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value={ALL}>{t('setup.perLang.all')}</SelectItem>
            {LANGUAGES.map((l) => (
              <SelectItem key={l.code} value={l.code}>
                {languageName(l.code)}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </Field>
      {lang && (
        <p className="section-note" role="status">
          {own ? t('setup.perLang.own', { language: languageName(lang) }) : t('setup.perLang.same', { language: languageName(lang) })}
        </p>
      )}
      {!lang && others.length > 0 && <p className="section-note">{t('setup.perLang.others', { languages: formatList(others.map((l) => languageName(l))) })}</p>}
      {row('readings', t('watching.readings'), t('watching.readingsHint'))}
      {chinese && valueFor(w, 'readings', lang) && chineseReading}
      {row('blurTranslation', t('watching.blurTranslation'), t('setup.hint.blurTranslation'))}
      {row('gender', t('watching.gender'), t('watching.genderHint'))}
      {chinese && chineseTones}
      {lang === 'th' && <ChineseTonesSetting thai />}
      {(!lang || ['ru', 'ar', 'uk', 'he'].includes(lang)) && <WordMarksSetting />}
      {(!lang || writesWithoutSpaces(lang)) && <WordSpacingSetting />}
      {lang && <LearnThroughSetting lang={lang} />}
      {lang && <LanguageLook w={w} lang={lang} change={change} />}
      {lang && own && (
        <div>
          <Button data-variant="ghost" onClick={() => change((cur) => clearLanguage(cur, lang))}>
            {t('setup.perLang.reset', { language: languageName(lang) })}
          </Button>
        </div>
      )}
    </div>
  );
}
